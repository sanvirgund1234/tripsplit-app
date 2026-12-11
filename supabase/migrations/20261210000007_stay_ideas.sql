-- Stay ideas: members share hotels/resorts with their trip and vote on them.
-- Prices are only what a member typed after checking a booking site, stored with who
-- entered it and when. TripSplit never fetches, invents or guarantees a price.

create table if not exists public.stay_ideas (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  added_by_member uuid not null references public.trip_members(id),
  name text not null check (char_length(name) between 1 and 200),
  kind text not null default 'hotel' check (kind in ('hotel','resort','motel','guest_house','hostel','apartment','other')),
  address text check (char_length(address) <= 300),
  lat double precision check (lat between -90 and 90),
  lon double precision check (lon between -180 and 180),
  website text check (website ~* '^https?://' and char_length(website) <= 500),
  booking_url text check (booking_url ~* '^https?://' and char_length(booking_url) <= 1000),
  osm_id text check (char_length(osm_id) <= 40),
  price_cents bigint check (price_cents > 0 and price_cents < 100000000),
  price_basis text check (price_basis in ('night','total')),
  price_source text check (char_length(price_source) <= 60),
  price_checked_at timestamptz,
  note text check (char_length(note) <= 500),
  status text not null default 'idea' check (status in ('idea','booked','removed')),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists stay_ideas_trip_idx on public.stay_ideas(trip_id);

create table if not exists public.stay_votes (
  stay_id uuid not null references public.stay_ideas(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (stay_id, member_id)
);
create index if not exists stay_votes_trip_idx on public.stay_votes(trip_id);

alter table public.stay_ideas enable row level security;
alter table public.stay_votes enable row level security;
revoke all on public.stay_ideas, public.stay_votes from anon, authenticated;
grant select on public.stay_ideas, public.stay_votes to authenticated;

drop policy if exists stay_ideas_select on public.stay_ideas;
create policy stay_ideas_select on public.stay_ideas for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists stay_votes_select on public.stay_votes;
create policy stay_votes_select on public.stay_votes for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());

-- Share a place with a trip (or update the price/note on one you already shared).
create or replace function public.share_stay(
  p_trip uuid, p_name text, p_kind text, p_address text, p_lat double precision, p_lon double precision,
  p_website text, p_booking_url text, p_osm_id text,
  p_price_cents bigint, p_price_basis text, p_price_source text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_me uuid; v_id uuid; v_name text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if nullif(btrim(p_name), '') is null then raise exception 'Name is required'; end if;
  if p_price_cents is not null and (p_price_basis is null or p_price_basis not in ('night','total')) then
    raise exception 'Say whether the price is per night or for the whole stay';
  end if;
  if (select count(*) from public.stay_ideas where trip_id = p_trip and status <> 'removed') >= 100 then
    raise exception 'This trip already has 100 stay ideas';
  end if;

  select id into v_id from public.stay_ideas
   where trip_id = p_trip and status <> 'removed' and p_osm_id is not null and osm_id = p_osm_id;

  if v_id is not null then
    update public.stay_ideas set
      price_cents = coalesce(p_price_cents, price_cents),
      price_basis = case when p_price_cents is not null then p_price_basis else price_basis end,
      price_source = case when p_price_cents is not null then nullif(btrim(p_price_source), '') else price_source end,
      price_checked_at = case when p_price_cents is not null then now() else price_checked_at end,
      note = coalesce(nullif(btrim(p_note), ''), note),
      updated_at = now()
    where id = v_id;
    return v_id;
  end if;

  insert into public.stay_ideas(trip_id, added_by_member, name, kind, address, lat, lon, website, booking_url, osm_id,
                                price_cents, price_basis, price_source, price_checked_at, note, created_by)
  values (p_trip, v_me, btrim(p_name), coalesce(nullif(p_kind, ''), 'hotel'), nullif(btrim(p_address), ''), p_lat, p_lon,
          nullif(btrim(p_website), ''), nullif(btrim(p_booking_url), ''), nullif(btrim(p_osm_id), ''),
          p_price_cents, case when p_price_cents is not null then p_price_basis end,
          case when p_price_cents is not null then nullif(btrim(p_price_source), '') end,
          case when p_price_cents is not null then now() end,
          nullif(btrim(p_note), ''), v_uid)
  returning id into v_id;

  insert into public.stay_votes(stay_id, trip_id, member_id) values (v_id, p_trip, v_me) on conflict do nothing;

  select display_name into v_name from public.trip_members where id = v_me;
  perform public._notify_trip(p_trip, v_uid, 'stay_shared', 'New place to stay',
    v_name || ' shared ' || btrim(p_name) || ' with ' || v_trip.name, '/trips/' || p_trip || '/plan?section=stays');
  perform public._log(p_trip, 'stay.shared', 'stay_idea', v_id, json_build_object('name', btrim(p_name))::jsonb);
  return v_id;
end $$;

-- Toggle your vote on a stay idea. Returns true if you now like it.
create or replace function public.toggle_stay_vote(p_stay uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); s public.stay_ideas; v_me uuid;
begin
  select * into s from public.stay_ideas where id = p_stay and status <> 'removed';
  if not found or not public.is_trip_member(s.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(s.trip_id);
  v_me := public.my_member_id(s.trip_id);
  if exists (select 1 from public.stay_votes where stay_id = p_stay and member_id = v_me) then
    delete from public.stay_votes where stay_id = p_stay and member_id = v_me;
    return false;
  end if;
  insert into public.stay_votes(stay_id, trip_id, member_id) values (p_stay, s.trip_id, v_me);
  return true;
end $$;

-- Organizers mark a stay as booked (or back to an idea); the person who shared it or an organizer can remove it.
create or replace function public.set_stay_status(p_stay uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); s public.stay_ideas; v_me uuid;
begin
  select * into s from public.stay_ideas where id = p_stay;
  if not found or not public.is_trip_member(s.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(s.trip_id);
  v_me := public.my_member_id(s.trip_id);
  if p_status not in ('idea','booked','removed') then raise exception 'Unknown status'; end if;
  if p_status = 'removed' then
    if not (public.is_trip_organizer(s.trip_id) or s.added_by_member = v_me) then
      raise exception 'Only the person who shared it or an organizer can remove it' using errcode = '42501';
    end if;
  elsif not public.is_trip_organizer(s.trip_id) then
    raise exception 'Only organizers can mark a stay as booked' using errcode = '42501';
  end if;
  update public.stay_ideas set status = p_status, updated_at = now() where id = p_stay;
  perform public._log(s.trip_id, 'stay.' || p_status, 'stay_idea', p_stay, json_build_object('name', s.name)::jsonb);
end $$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'stay_ideas') then
    alter publication supabase_realtime add table public.stay_ideas, public.stay_votes;
  end if;
end $$;

revoke execute on function
  public.share_stay(uuid, text, text, text, double precision, double precision, text, text, text, bigint, text, text, text),
  public.toggle_stay_vote(uuid), public.set_stay_status(uuid, text)
from public, anon;
grant execute on function
  public.share_stay(uuid, text, text, text, double precision, double precision, text, text, text, bigint, text, text, text),
  public.toggle_stay_vote(uuid), public.set_stay_status(uuid, text)
to authenticated;
