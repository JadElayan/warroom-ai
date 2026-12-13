-- Additive migration for the existing War Room Supabase project.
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
