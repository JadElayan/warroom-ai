begin;
-- Sole room store. Reapply on upgrades, including projects previously mirrored to the relay.
create table if not exists public.warroom_projects (
  id text primary key check (id ~ '^[0-9a-f]{16}$'),
  revision bigint not null default 1,
  state jsonb not null,
  recovery_digests text[] not null default '{}'
);
alter table public.warroom_projects enable row level security;
revoke all on public.warroom_projects from public, anon, authenticated;
grant select, insert, update, delete on public.warroom_projects to service_role;
create index if not exists warroom_projects_recovery on public.warroom_projects using gin(recovery_digests);

drop trigger if exists warroom_project_activity on public.warroom_projects;
drop function if exists public.warroom_project_relay();
-- Retain legacy columns and relay tables, including their data.
update public.warroom_projects set recovery_digests=array_append(recovery_digests,encode(sha256(convert_to('invite:'||(state->>'invite'),'UTF8')),'hex'))
where not recovery_digests @> array[encode(sha256(convert_to('invite:'||(state->>'invite'),'UTF8')),'hex')];

-- Realtime carries invalidation only. Every reader reauthorizes at the API.
create or replace function public.warroom_notify() returns trigger
language plpgsql security definer set search_path='' as $notify$
begin
 perform realtime.send('{}'::jsonb,'changed','warroom:'||coalesce(new.id,old.id),false);
 return null;
end $notify$;
revoke all on function public.warroom_notify() from public,anon,authenticated;
drop trigger if exists warroom_changed on public.warroom_projects;
create trigger warroom_changed after insert or update or delete on public.warroom_projects
for each row execute function public.warroom_notify();

-- Hosted access without the service-role key. Next.js calls these RPCs with the public publishable key plus a
-- host secret that lives only in warroom_config and the host's env vars.
-- Without the secret, the anon role cannot read or write any project.
alter table public.warroom_projects add column if not exists updated_at timestamptz not null default now();
create table if not exists public.warroom_config (key text primary key, value text not null);
alter table public.warroom_config enable row level security;
revoke all on public.warroom_config from public, anon, authenticated;

create or replace function public.warroom_host_check(p_secret text) returns void
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  if p_secret is null or length(p_secret) < 32
     or not exists (select 1 from warroom_config where (key = 'host_secret' and value = p_secret) or (key='host_secret_sha256' and value=encode(sha256(convert_to(p_secret,'UTF8')),'hex'))) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

create or replace function public.warroom_project_get(p_secret text, p_id text) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  perform warroom_host_check(p_secret);
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'state',state,'revision',revision,'delta',true))
    from warroom_projects where id = p_id), '[]'::jsonb);
end $$;

create or replace function public.warroom_project_recover(p_secret text, p_digest text) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  perform warroom_host_check(p_secret);
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'state',state,'revision',revision))
    from warroom_projects where recovery_digests @> array[p_digest]), '[]'::jsonb);
end $$;

-- Compare-and-swap: p_revision is the revision the caller read (0 = new project).
create or replace function public.warroom_project_save(p_secret text, p_id text, p_state jsonb, p_revision bigint, p_digests text[])
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform warroom_host_check(p_secret);
  if octet_length(p_state::text) > 1000000 then raise exception 'project too large'; end if;
  if coalesce(p_revision,0) = 0 then
    insert into warroom_projects(id,state,revision,recovery_digests) values (p_id,p_state,1,coalesce(p_digests,'{}'))
      on conflict (id) do nothing;
  else
    update warroom_projects set state=p_state, revision=revision+1, recovery_digests=coalesce(p_digests,'{}'), updated_at=now()
      where id=p_id and revision=p_revision;
  end if;
  return found;
end $$;

-- Apply host-generated field or array-entry changes to one exact revision.
create or replace function public.warroom_project_patch(p_secret text,p_id text,p_patch jsonb,p_revision bigint,p_digests text[])
returns boolean language plpgsql security definer set search_path=public,pg_temp as $patch$
declare doc jsonb; step jsonb; keys text[];
begin
  perform warroom_host_check(p_secret);
  if jsonb_typeof(p_patch) is distinct from 'array' or jsonb_array_length(p_patch) not between 1 and 32 then
    raise exception 'invalid patch';
  end if;
  select state into doc from warroom_projects where id=p_id and revision=p_revision for update;
  if not found then return false; end if;
  for step in select value from jsonb_array_elements(p_patch) loop
    keys:=array(select jsonb_array_elements_text(step->'path'));
    if cardinality(keys) not between 1 and 2 or not (step ? 'value')
      or (cardinality(keys)=2 and (jsonb_typeof(doc->keys[1]) is distinct from 'array' or keys[2] !~ '^[0-9]{1,6}$' or keys[2]::int>jsonb_array_length(doc->keys[1]))) then
      raise exception 'invalid path';
    end if;
    doc:=jsonb_set(doc,keys,step->'value',true);
  end loop;
  return warroom_project_save(p_secret,p_id,doc,p_revision,p_digests);
end $patch$;
revoke all on function public.warroom_project_patch(text,text,jsonb,bigint,text[]) from public;
grant execute on function public.warroom_project_patch(text,text,jsonb,bigint,text[]) to anon,authenticated;

create or replace function public.warroom_project_delete(p_secret text, p_id text, p_revision bigint) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
begin
  perform warroom_host_check(p_secret);
  delete from warroom_projects where id=p_id and revision=p_revision;
  return found;
end $$;

revoke all on function public.warroom_host_check(text) from public, anon, authenticated;
revoke all on function public.warroom_project_get(text,text), public.warroom_project_recover(text,text),
  public.warroom_project_save(text,text,jsonb,bigint,text[]), public.warroom_project_delete(text,text,bigint) from public;
grant execute on function public.warroom_project_get(text,text), public.warroom_project_recover(text,text),
  public.warroom_project_save(text,text,jsonb,bigint,text[]), public.warroom_project_delete(text,text,bigint) to anon, authenticated;

notify pgrst,'reload schema';
commit;
