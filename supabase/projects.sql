-- Hosted project boards (the web app behind /api/rooms). Apply after supabase/rooms.sql, which it mirrors activity into.
create table if not exists public.warroom_projects (
  id text primary key check (id ~ '^[0-9a-f]{16}$'),
  revision bigint not null default 1,
  state jsonb not null,
  recovery_digests text[] not null default '{}',
  relay_code text
);
alter table public.warroom_projects enable row level security;
revoke all on public.warroom_projects from public, anon, authenticated;
grant select, insert, update, delete on public.warroom_projects to service_role;
create index if not exists warroom_projects_recovery on public.warroom_projects using gin(recovery_digests);

-- Keep membership and credentials private. Mirror only activity summaries into
-- Claude's existing relay, using its existing room creation and push RPCs.
create or replace function public.warroom_project_relay() returns trigger
language plpgsql set search_path=public,pg_temp as $$
declare
  previous_count integer := 0;
  item jsonb;
begin
  if tg_op = 'UPDATE' then previous_count := jsonb_array_length(old.state->'events'); end if;
  if jsonb_array_length(new.state->'events') <= previous_count then return new; end if;
  if new.relay_code is null or not exists (select 1 from warroom_rooms where code=new.relay_code) then
    new.relay_code := warroom_create(new.state->>'name');
  end if;
  for item in select value from jsonb_array_elements(new.state->'events') with ordinality where ordinality > previous_count loop
    perform warroom_push(new.relay_code,jsonb_build_array(jsonb_build_object('type','activity','text',left(item->>'message',600),'ts',item->>'at','member',item->>'member')));
  end loop;
  return new;
end $$;
revoke all on function public.warroom_project_relay() from public, anon, authenticated;
drop trigger if exists warroom_project_activity on public.warroom_projects;
create trigger warroom_project_activity before insert or update on public.warroom_projects
for each row execute function public.warroom_project_relay();

-- Hosted access without the service-role key. The web host (Vercel or a
-- Cloudflare Worker) calls these RPCs with the public publishable key plus a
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
     or not exists (select 1 from warroom_config where key = 'host_secret' and value = p_secret) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

create or replace function public.warroom_project_get(p_secret text, p_id text) returns jsonb
language plpgsql stable security definer set search_path=public,pg_temp as $$
begin
  perform warroom_host_check(p_secret);
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'state',state,'revision',revision))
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

-- Seed the host secret once, out of band (never commit it):
--   insert into public.warroom_config(key,value) values ('host_secret','<64 hex chars>');
