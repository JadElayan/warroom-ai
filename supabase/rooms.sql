-- War Room live rooms: the hosted relay. Two tables nobody can read directly, and three functions
-- (create, push, pull) that only work when you know a room's code. Apply with the Supabase SQL editor
-- or `supabase db push` to host your own relay, then set WARROOM_RELAY_URL / WARROOM_RELAY_KEY.

create table if not exists public.warroom_rooms (
  code text primary key,
  name text,
  created_at timestamptz not null default now(),
  last_active timestamptz not null default now()
);

create table if not exists public.warroom_events (
  seq bigserial primary key,
  code text not null references public.warroom_rooms(code) on delete cascade,
  event jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists warroom_events_code_seq on public.warroom_events (code, seq);

-- Locked: no policies, so the public key can only reach the functions below.
alter table public.warroom_rooms enable row level security;
alter table public.warroom_events enable row level security;
revoke all on public.warroom_rooms, public.warroom_events from anon, authenticated;

create or replace function public.warroom_create(p_name text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  c text;
begin
  -- Rooms idle for two weeks are removed, with their events.
  delete from warroom_rooms where last_active < now() - interval '14 days';
  loop
    c := '';
    for i in 1..6 loop
      c := c || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1);
    end loop;
    begin
      insert into warroom_rooms(code, name) values (c, left(p_name, 80));
      return c;
    exception when unique_violation then
      -- try another code
    end;
  end loop;
end $$;

create or replace function public.warroom_push(p_code text, p_events jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare
  last_seq bigint;
begin
  if not exists (select 1 from warroom_rooms where code = p_code) then
    raise exception 'room not found' using errcode = 'P0002';
  end if;
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 50 then
    raise exception 'send an array of at most 50 events';
  end if;
  if exists (select 1 from jsonb_array_elements(p_events) e where octet_length(e::text) > 4000) then
    raise exception 'event too large (4 KB max)';
  end if;
  if (select count(*) from warroom_events where code = p_code) > 20000 then
    raise exception 'room is full; create a new one';
  end if;
  insert into warroom_events(code, event) select p_code, e from jsonb_array_elements(p_events) e;
  update warroom_rooms set last_active = now() where code = p_code;
  select max(seq) into last_seq from warroom_events where code = p_code;
  return coalesce(last_seq, 0);
end $$;

create or replace function public.warroom_pull(p_code text, p_after bigint default 0, p_limit int default 200)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from warroom_rooms where code = p_code) then
    raise exception 'room not found' using errcode = 'P0002';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('seq', seq, 'event', event) order by seq)
    from (
      select seq, event from warroom_events
      where code = p_code and seq > coalesce(p_after, 0)
      order by seq limit least(greatest(coalesce(p_limit, 200), 1), 500)
    ) page
  ), '[]'::jsonb);
end $$;

revoke all on function public.warroom_create(text), public.warroom_push(text, jsonb), public.warroom_pull(text, bigint, int) from public;
grant execute on function public.warroom_create(text), public.warroom_push(text, jsonb), public.warroom_pull(text, bigint, int) to anon, authenticated;
