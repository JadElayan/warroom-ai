-- Install after projects.sql. Six-character clients share the authenticated project row.
-- Only rooms explicitly created via this compatibility API allow code-only feed access.
begin;
alter table public.warroom_projects add column if not exists public_code text
  unique check (public_code ~ '^[A-HJKMNP-Z2-9]{6}$');
alter table public.warroom_projects add column if not exists created_at timestamptz not null default now();

create or replace function public.warroom_short_room(p_code text) returns public.warroom_projects
language plpgsql stable security definer set search_path='' as $fn$
declare r public.warroom_projects;
begin
  select * into r from public.warroom_projects where public_code=upper(p_code);
  if not found then raise exception 'room not found' using errcode='P0002'; end if;
  return r;
end $fn$;
revoke all on function public.warroom_short_room(text) from public,anon,authenticated;

create or replace function public.warroom_room_join(p_code text,p_person text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare
  r public.warroom_projects;
  token text := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
  m jsonb := jsonb_build_object('id',left(replace(gen_random_uuid()::text,'-',''),12),
    'name',left(coalesce(nullif(trim(p_person),''),'Teammate'),60),
    'credential',encode(sha256(convert_to(token,'UTF8')),'hex'),
    'agentKey',null,'synced',null,'joined_at',now());
begin
  select * into r from public.warroom_projects where public_code=upper(p_code) for update;
  if not found then raise exception 'room not found' using errcode='P0002'; end if;
  if jsonb_array_length(r.state->'members')>=40 then raise exception 'room is full'; end if;
  r.state := jsonb_set(r.state,'{members}',(r.state->'members')||m);
  if octet_length(r.state::text)>1000000 then raise exception 'project too large'; end if;
  update public.warroom_projects set state=r.state,revision=revision+1,updated_at=now() where id=r.id;
  return jsonb_build_object('code',r.public_code,'name',r.state->>'name','member',m->>'id','token',token);
end $fn$;

create or replace function public.warroom_room_create(p_name text,p_person text) returns jsonb
language plpgsql security definer set search_path='' as $fn$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c text;
  k text := left(replace(gen_random_uuid()::text,'-',''),16);
  entropy bytea;
begin
  loop
    c := '';
    entropy := uuid_send(gen_random_uuid());
    for i in 0..5 loop
      c := c || substr(alphabet,1+get_byte(entropy,i)%length(alphabet),1);
    end loop;
    insert into public.warroom_projects(id,public_code,recovery_digests,state)
      values(k,c,array[encode(sha256(convert_to('invite:'||c,'UTF8')),'hex')],
        jsonb_build_object('id',k,'invite',c,'name',left(coalesce(nullif(trim(p_name),''),'War Room'),80),
          'goal','','repo','','deadline','','members','[]'::jsonb,'orders','[]'::jsonb,'events','[]'::jsonb,'feed','[]'::jsonb))
      on conflict(public_code) do nothing;
    exit when found;
  end loop;
  return public.warroom_room_join(c,p_person);
end $fn$;

create or replace function public.warroom_room_get(p_code text) returns jsonb
language plpgsql stable security definer set search_path='' as $fn$
declare r public.warroom_projects := public.warroom_short_room(p_code);
begin
  return jsonb_build_object('code',r.public_code,'name',r.state->>'name',
    'created_at',r.created_at,'last_active',r.updated_at,'members',(
      select jsonb_agg(jsonb_build_object('id',m->>'id','name',m->>'name',
        'role',case when n=1 then 'host' else 'member' end,
        'joined_at',coalesce(m->>'joined_at',r.created_at::text)) order by n)
      from jsonb_array_elements(r.state->'members') with ordinality as members(m,n)));
end $fn$;

create or replace function public.warroom_events_pull(p_code text,p_after bigint default 0,p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path='' as $fn$
declare r public.warroom_projects := public.warroom_short_room(p_code);
begin
  return coalesce((select jsonb_agg(jsonb_build_object('seq',seq,'event',e-'seq') order by seq)
    from (select (e->>'seq')::bigint seq,e from jsonb_array_elements(r.state->'feed') e
          where (e->>'seq')::bigint>coalesce(p_after,0)
          order by seq limit least(500,greatest(1,coalesce(p_limit,200)))) page),'[]'::jsonb);
end $fn$;

create or replace function public.warroom_events_push(p_code text,p_token text,p_events jsonb) returns bigint
language plpgsql security definer set search_path='' as $fn$
declare
  r public.warroom_projects;
  m jsonb;
  e jsonb;
  feed jsonb;
  seq bigint;
  starting_seq bigint;
  idx int;
  item jsonb;
begin
  select * into r from public.warroom_projects where public_code=upper(p_code) for update;
  if not found then raise exception 'room not found' using errcode='P0002'; end if;
  select person into m from jsonb_array_elements(r.state->'members') person
    where person->>'credential'=encode(sha256(convert_to(p_token,'UTF8')),'hex');
  if not found then raise exception 'not a member of this room' using errcode='42501'; end if;
  if jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events)>50 then
    raise exception 'expected up to 50 events';
  end if;
  feed := r.state->'feed';
  seq := coalesce((feed->-1->>'seq')::bigint,0);
  starting_seq := seq;
  for e in select value from jsonb_array_elements(p_events) loop
    if octet_length(e::text)>4000 or jsonb_typeof(e->'id') is distinct from 'string'
      or (e->>'id') !~ '^[a-z]-[a-f0-9]{6,32}$'
      or coalesce(e->>'type','') not in ('activity','decision','goal','owner','blocker','unblock','check',
        'supersede','conflict','resolution','task','task_status','task_assign','message')
      or exists(select 1 from jsonb_each(e) f where f.key not in ('files','supersedes','against','result','confidence')
        and not (f.key='depth' and e->>'type'='message')
        and not (f.key='to_member' and f.value='null'::jsonb)
        and jsonb_typeof(f.value)<>'string')
      or (e->>'type'='owner' and not (e ?& array['area','person']))
      or (e->>'type' in ('goal','decision','blocker') and not (e ? 'text'))
      or (e->>'type'='decision' and not (e ? 'supersedes'))
      or (e->>'type'='check' and not (e ? 'against'))
      or (e->>'type'='activity' and coalesce(e->>'kind','') not in ('join','leave','status','prompt','edit','done','commit'))
      or (e->>'kind'='commit' and coalesce(e->>'commit','') !~ '^[0-9a-f]{7,64}$')
      or (e ? 'confidence' and jsonb_typeof(e->'confidence')<>'number')
      or exists(select 1 from jsonb_each(e) f where f.key in ('files','supersedes','against')
        and (jsonb_typeof(f.value)<>'array' or jsonb_path_exists(f.value,'$[*] ? (@.type() != "string")')))
    then raise exception 'invalid room event'; end if;
    if exists(select 1 from jsonb_array_elements(feed) old where old->>'id'=e->>'id') then continue; end if;
    if e->>'type'='message' then
      if not (e ?& array['text','depth','kind','to_member','to_name','priority'])
         or length(trim(e->>'text')) not between 1 and 1500
         or jsonb_typeof(e->'depth')<>'number' or e->>'depth' !~ '^[0-4]$'
         or e->>'priority' not in ('next','now')
         or e->>'kind' not in ('question','answer','heads_up','conflict','dependency','review_request','proposal')
         or (e->>'to_member' is not null and not exists (
             select 1 from jsonb_array_elements(r.state->'members') p where p->>'id'=e->>'to_member'))
      then raise exception 'invalid message'; end if;
      if (select count(*) from jsonb_array_elements(feed) x
          where x->>'type'='message' and x->>'member'=m->>'id'
          and (x->>'ts')::timestamptz > now()-interval '10 minutes')>=40 then
        raise exception 'too many messages';
      end if;
    elsif e->>'type'='goal' then
      r.state := jsonb_set(r.state,'{goal}',e->'text');
    elsif e->>'type'='task' then
      if coalesce(trim(e->>'title'),'')='' or jsonb_array_length(r.state->'orders')>=200 then
        raise exception 'invalid task or order limit reached';
      end if;
      if e ? 'after' and not exists (select 1 from jsonb_array_elements(r.state->'orders') dep
         where dep->>'id'=e->>'after') then raise exception 'missing prerequisite'; end if;
      item := jsonb_build_object('id',e->>'id','title',e->>'title','owner',null,'assignee',e->>'assignee',
        'acceptance',coalesce(e->>'acceptance',''),'after',coalesce(e->>'after',''),'done',false,'artifact','');
      r.state := jsonb_set(r.state,'{orders}',(r.state->'orders')||item);
    elsif e->>'type' in ('task_status','task_assign') then
      select n-1,o into idx,item from jsonb_array_elements(r.state->'orders') with ordinality as orders(o,n)
        where o->>'id'=e->>'task_id' and o->>'id' like 't-%';
      if not found or item->>'owner'<>m->>'id' or item ? 'preview' or (item->>'done')::boolean then
        raise exception 'invalid task transition';
      end if;
      if e->>'type'='task_assign' then
        if coalesce(trim(e->>'assignee'),'')='' then raise exception 'missing assignee'; end if;
        item := item || jsonb_build_object('assignee',e->>'assignee','owner',null);
      else
        if coalesce(e->>'status','') not in ('todo','active','done')
           or (e ? 'preview' and e->>'preview' !~ '^https://[^[:space:]/@]+(/[^[:space:]]*)?$')
           or (e->>'status'<>'todo' and item->>'after'<>'' and not exists(
              select 1 from jsonb_array_elements(r.state->'orders') dep
               where dep->>'id'=item->>'after' and (dep->>'done')::boolean))
        then raise exception 'invalid task transition'; end if;
        item := item || jsonb_build_object('done',e->>'status'='done',
          'artifact',coalesce(e->>'preview',''),
          'owner',case when e->>'status'<>'todo' then m->>'id' end);
      end if;
      r.state := jsonb_set(r.state,array['orders',idx::text],item);
    end if;
    seq := seq+1;
    feed := feed || (e || jsonb_build_object('member',m->>'id','author',m->>'name','seq',seq,
      'ts',to_char(clock_timestamp() at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')));
  end loop;
  if seq>starting_seq then
    r.state := jsonb_set(r.state,'{feed}',feed);
    if octet_length(r.state::text)>1000000 then raise exception 'project too large'; end if;
    update public.warroom_projects set state=r.state,revision=revision+1,updated_at=now() where id=r.id;
  end if;
  return seq;
end $fn$;

revoke all on function public.warroom_room_create(text,text), public.warroom_room_join(text,text),
  public.warroom_room_get(text), public.warroom_events_push(text,text,jsonb),
  public.warroom_events_pull(text,bigint,int) from public;
grant execute on function public.warroom_room_create(text,text), public.warroom_room_join(text,text),
  public.warroom_room_get(text), public.warroom_events_push(text,text,jsonb),
  public.warroom_events_pull(text,bigint,int) to anon,authenticated;
notify pgrst,'reload schema';
commit;
