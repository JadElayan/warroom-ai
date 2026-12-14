-- War Room: the shared state of every room. Supabase is the single source of truth; GitHub keeps the code.
--
-- A room has a 6-character code, members, and an append-only list of events (goal, decisions, conflict
-- checks, conflicts, resolutions, owners, blockers, tasks, live activity, messages between agents). The tables are locked by row
-- level security: the publishable key can only call the functions below. Anyone with a room's code can
-- read it and join it; writing needs the member token that joining returns.
--
-- Apply in the Supabase SQL editor (or as a migration). Safe to re-run: it replaces earlier War Room
-- tables and functions, including the old relay and project-board schema.

-- Earlier War Room schemas (live-room relay and hosted project boards).
drop function if exists public.warroom_project_relay() cascade;
drop function if exists public.warroom_host_check(text);
drop function if exists public.warroom_project_get(text, text);
drop function if exists public.warroom_project_recover(text, text);
drop function if exists public.warroom_project_save(text, text, jsonb, bigint, text[]);
drop function if exists public.warroom_project_delete(text, text, bigint);
drop function if exists public.warroom_create(text);
drop function if exists public.warroom_push(text, jsonb);
drop function if exists public.warroom_pull(text, bigint, int);
drop table if exists public.warroom_projects, public.warroom_config cascade;
do $$
begin
  -- The old relay keyed rooms by code with no id column; replace it.
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'warroom_rooms' and column_name = 'code')
     and not exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'warroom_rooms' and column_name = 'id') then
    drop table public.warroom_events, public.warroom_rooms cascade;
  end if;
end $$;

create table if not exists public.warroom_rooms (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-HJKMNP-Z2-9]{6}$'),
  name text not null check (length(name) between 1 and 80),
  created_at timestamptz not null default now(),
  last_active timestamptz not null default now()
);

create table if not exists public.warroom_members (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.warroom_rooms(id) on delete cascade,
  name text not null check (length(name) between 1 and 60),
  role text not null default 'member' check (role in ('host', 'member')),
  token_hash text not null unique,
  joined_at timestamptz not null default now()
);
create index if not exists warroom_members_room on public.warroom_members (room_id);

create table if not exists public.warroom_events (
  seq bigserial primary key,
  room_id uuid not null references public.warroom_rooms(id) on delete cascade,
  member_id uuid not null references public.warroom_members(id) on delete cascade,
  event jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists warroom_events_room_seq on public.warroom_events (room_id, seq);
-- A retried push must not duplicate events.
create unique index if not exists warroom_events_room_event_id on public.warroom_events (room_id, (event ->> 'id'));

alter table public.warroom_rooms enable row level security;
alter table public.warroom_members enable row level security;
alter table public.warroom_events enable row level security;
revoke all on public.warroom_rooms, public.warroom_members, public.warroom_events from public, anon, authenticated;

-- ---------- helpers (not callable by clients) ----------

create or replace function public.warroom_find_room(p_code text) returns public.warroom_rooms
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r warroom_rooms;
begin
  select * into r from warroom_rooms where code = upper(p_code);
  if not found then
    raise exception 'room not found' using errcode = 'P0002';
  end if;
  return r;
end $$;

create or replace function public.warroom_find_member(p_code text, p_token text) returns public.warroom_members
language plpgsql stable security definer set search_path = public, extensions, pg_temp as $$
declare
  r warroom_rooms := warroom_find_room(p_code);
  m warroom_members;
begin
  select * into m from warroom_members
    where room_id = r.id and token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found then
    raise exception 'not a member of this room' using errcode = '42501';
  end if;
  return m;
end $$;

create or replace function public.warroom_add_member(p_room uuid, p_person text, p_role text) returns jsonb
language plpgsql security definer set search_path = public, extensions, pg_temp as $$
declare
  token text := encode(gen_random_bytes(24), 'hex');
  member_id uuid;
begin
  if (select count(*) from warroom_members where room_id = p_room) >= 40 then
    raise exception 'room is full (40 members)';
  end if;
  insert into warroom_members (room_id, name, role, token_hash)
    values (p_room, left(coalesce(nullif(trim(p_person), ''), 'Teammate'), 60), p_role,
            encode(digest(token, 'sha256'), 'hex'))
    returning id into member_id;
  return jsonb_build_object('member', member_id, 'token', token);
end $$;

-- ---------- the API ----------

-- Create a room. The creator becomes its host. Returns { code, name, member, token }.
create or replace function public.warroom_room_create(p_name text, p_person text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c text;
  r warroom_rooms;
begin
  -- Rooms nobody has touched for 90 days are removed, with everything in them.
  delete from warroom_rooms where last_active < now() - interval '90 days';
  loop
    c := '';
    for i in 1..6 loop
      c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    begin
      insert into warroom_rooms (code, name)
        values (c, left(coalesce(nullif(trim(p_name), ''), 'War Room'), 80))
        returning * into r;
      exit;
    exception when unique_violation then
      -- try another code
    end;
  end loop;
  return jsonb_build_object('code', r.code, 'name', r.name) || warroom_add_member(r.id, p_person, 'host');
end $$;

-- Join a room by its code. Returns { code, name, member, token }.
create or replace function public.warroom_room_join(p_code text, p_person text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r warroom_rooms := warroom_find_room(p_code);
begin
  return jsonb_build_object('code', r.code, 'name', r.name) || warroom_add_member(r.id, p_person, 'member');
end $$;

-- A room's name and members (never their tokens).
create or replace function public.warroom_room_get(p_code text) returns jsonb
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r warroom_rooms := warroom_find_room(p_code);
begin
  return jsonb_build_object(
    'code', r.code, 'name', r.name, 'created_at', r.created_at, 'last_active', r.last_active,
    'members', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'role', role, 'joined_at', joined_at) order by joined_at)
      from warroom_members where room_id = r.id), '[]'::jsonb));
end $$;

-- Append events as a member. Each event needs a string "id" and "type"; the server stamps "member" and
-- "author" from the token, so nobody can write as someone else. Returns the room's latest seq.
create or replace function public.warroom_events_push(p_code text, p_token text, p_events jsonb) returns bigint
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  m warroom_members := warroom_find_member(p_code, p_token);
  last_seq bigint;
begin
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 50 then
    raise exception 'send an array of at most 50 events';
  end if;
  if exists (select 1 from jsonb_array_elements(p_events) e
             where jsonb_typeof(e) <> 'object' or jsonb_typeof(e -> 'id') <> 'string'
                or jsonb_typeof(e -> 'type') <> 'string' or octet_length(e::text) > 4000) then
    raise exception 'each event needs a string id and type, and at most 4 KB';
  end if;
  -- Messages between agents: short, a bounded thread depth, and a hard cap per member per 10 minutes so two
  -- agents can't talk to each other forever (the plugin stops them well before this).
  if exists (select 1 from jsonb_array_elements(p_events) e
             where e ->> 'type' = 'message'
               and (jsonb_typeof(e -> 'text') <> 'string' or length(e ->> 'text') > 1500
                    or jsonb_typeof(e -> 'depth') <> 'number' or (e ->> 'depth')::numeric > 4)) then
    raise exception 'a message needs text of at most 1500 characters and a depth of at most 4';
  end if;
  if (select count(*) from jsonb_array_elements(p_events) e where e ->> 'type' = 'message')
     + (select count(*) from warroom_events
        where room_id = m.room_id and member_id = m.id and event ->> 'type' = 'message'
          and created_at > now() - interval '10 minutes') > 40 then
    raise exception 'too many messages from this member; wait a few minutes';
  end if;
  if (select count(*) from warroom_events where room_id = m.room_id) > 50000 then
    raise exception 'room is full; create a new one';
  end if;
  insert into warroom_events (room_id, member_id, event)
    select m.room_id, m.id, e || jsonb_build_object('member', m.id, 'author', m.name)
    from jsonb_array_elements(p_events) e
    on conflict (room_id, (event ->> 'id')) do nothing;
  update warroom_rooms set last_active = now() where id = m.room_id;
  select max(seq) into last_seq from warroom_events where room_id = m.room_id;
  return coalesce(last_seq, 0);
end $$;

-- Read events after a seq, oldest first: [{ seq, event }]. At most 500 per call.
create or replace function public.warroom_events_pull(p_code text, p_after bigint default 0, p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  r warroom_rooms := warroom_find_room(p_code);
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object('seq', seq, 'event', event) order by seq)
    from (
      select seq, event from warroom_events
      where room_id = r.id and seq > coalesce(p_after, 0)
      order by seq limit least(greatest(coalesce(p_limit, 200), 1), 500)
    ) page
  ), '[]'::jsonb);
end $$;

revoke all on function public.warroom_find_room(text), public.warroom_find_member(text, text),
  public.warroom_add_member(uuid, text, text) from public, anon, authenticated;
revoke all on function public.warroom_room_create(text, text), public.warroom_room_join(text, text),
  public.warroom_room_get(text), public.warroom_events_push(text, text, jsonb),
  public.warroom_events_pull(text, bigint, int) from public;
grant execute on function public.warroom_room_create(text, text), public.warroom_room_join(text, text),
  public.warroom_room_get(text), public.warroom_events_push(text, text, jsonb),
  public.warroom_events_pull(text, bigint, int) to anon, authenticated;
