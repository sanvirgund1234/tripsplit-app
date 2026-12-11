-- Trip tools: itinerary, shared packing list, polls, and receipt photos on expenses.
-- Safe to run more than once. Every write goes through a security-definer function that checks membership.

-- ===========================================================================
-- Itinerary
-- ===========================================================================
create table if not exists public.itinerary_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  day date not null,
  start_time time,
  title text not null check (char_length(title) between 1 and 200),
  location text check (char_length(location) <= 200),
  notes text check (char_length(notes) <= 1000),
  created_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists itinerary_items_trip_idx on public.itinerary_items(trip_id, day, start_time);

-- ===========================================================================
-- Packing list
-- ===========================================================================
create table if not exists public.packing_items (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 120),
  category text not null default 'other' check (category in ('clothes','toiletries','gear','documents','food','tech','other')),
  claimed_by_member uuid references public.trip_members(id) on delete set null,
  packed boolean not null default false,
  created_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists packing_items_trip_idx on public.packing_items(trip_id);

-- ===========================================================================
-- Polls
-- ===========================================================================
create table if not exists public.polls (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  question text not null check (char_length(question) between 1 and 200),
  allow_multiple boolean not null default false,
  status text not null default 'open' check (status in ('open','closed')),
  created_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists polls_trip_idx on public.polls(trip_id);

create table if not exists public.poll_options (
  id uuid primary key default gen_random_uuid(),
  poll_id uuid not null references public.polls(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 120),
  sort_order int not null default 0
);
create index if not exists poll_options_trip_idx on public.poll_options(trip_id);

create table if not exists public.poll_votes (
  poll_id uuid not null references public.polls(id) on delete cascade,
  option_id uuid not null references public.poll_options(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (option_id, member_id)
);
create index if not exists poll_votes_trip_idx on public.poll_votes(trip_id);

-- ===========================================================================
-- Receipt photos (file lives in the private "receipts" storage bucket)
-- ===========================================================================
alter table public.expenses add column if not exists receipt_path text
  check (receipt_path is null or char_length(receipt_path) <= 300);

-- ===========================================================================
-- Row level security: members read their trip's rows; nobody writes directly.
-- ===========================================================================
alter table public.itinerary_items enable row level security;
alter table public.packing_items enable row level security;
alter table public.polls enable row level security;
alter table public.poll_options enable row level security;
alter table public.poll_votes enable row level security;
revoke all on public.itinerary_items, public.packing_items, public.polls, public.poll_options, public.poll_votes from anon, authenticated;
grant select on public.itinerary_items, public.packing_items, public.polls, public.poll_options, public.poll_votes to authenticated;

drop policy if exists itinerary_items_select on public.itinerary_items;
create policy itinerary_items_select on public.itinerary_items for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists packing_items_select on public.packing_items;
create policy packing_items_select on public.packing_items for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists polls_select on public.polls;
create policy polls_select on public.polls for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists poll_options_select on public.poll_options;
create policy poll_options_select on public.poll_options for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists poll_votes_select on public.poll_votes;
create policy poll_votes_select on public.poll_votes for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());

-- ===========================================================================
-- Itinerary functions
-- ===========================================================================
create or replace function public.save_itinerary_item(
  p_trip uuid, p_item uuid, p_day date, p_start_time time, p_title text, p_location text, p_notes text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_me uuid; v_item public.itinerary_items; v_id uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if nullif(btrim(p_title), '') is null then raise exception 'Add a title'; end if;
  if p_day is null or p_day < v_trip.start_date - 1 or p_day > v_trip.end_date + 1 then
    raise exception 'Pick a day during the trip (% to %)', v_trip.start_date, v_trip.end_date;
  end if;
  if p_item is null then
    if (select count(*) from public.itinerary_items where trip_id = p_trip) >= 300 then raise exception 'This itinerary is full (300 items)'; end if;
    insert into public.itinerary_items(trip_id, day, start_time, title, location, notes, created_by_member)
    values (p_trip, p_day, p_start_time, btrim(p_title), nullif(btrim(p_location), ''), nullif(btrim(p_notes), ''), v_me)
    returning id into v_id;
    perform public._log(p_trip, 'itinerary.added', 'itinerary_item', v_id, json_build_object('title', btrim(p_title), 'day', p_day)::jsonb);
    return v_id;
  end if;
  select * into v_item from public.itinerary_items where id = p_item and trip_id = p_trip;
  if not found then raise exception 'That plan was not found'; end if;
  if v_item.created_by_member <> v_me and not public.is_trip_organizer(p_trip) then
    raise exception 'Only the person who added it or an organizer can edit it' using errcode = '42501';
  end if;
  update public.itinerary_items set day = p_day, start_time = p_start_time, title = btrim(p_title),
    location = nullif(btrim(p_location), ''), notes = nullif(btrim(p_notes), ''), updated_at = now()
  where id = p_item;
  return p_item;
end $$;

create or replace function public.delete_itinerary_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.itinerary_items;
begin
  select * into v_item from public.itinerary_items where id = p_item;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  if v_item.created_by_member <> public.my_member_id(v_item.trip_id) and not public.is_trip_organizer(v_item.trip_id) then
    raise exception 'Only the person who added it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.itinerary_items where id = p_item;
end $$;

-- ===========================================================================
-- Packing functions
-- ===========================================================================
create or replace function public.add_packing_item(p_trip uuid, p_label text, p_category text, p_claim boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_me uuid; v_id uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if nullif(btrim(p_label), '') is null then raise exception 'Add an item'; end if;
  if (select count(*) from public.packing_items where trip_id = p_trip) >= 300 then raise exception 'This packing list is full (300 items)'; end if;
  insert into public.packing_items(trip_id, label, category, claimed_by_member, created_by_member)
  values (p_trip, btrim(p_label), coalesce(nullif(p_category, ''), 'other'), case when p_claim then v_me end, v_me)
  returning id into v_id;
  return v_id;
end $$;

-- Claim an item for yourself, or let go of it. Organizers can also release someone else's claim.
create or replace function public.claim_packing_item(p_item uuid, p_claim boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.packing_items; v_me uuid;
begin
  select * into v_item from public.packing_items where id = p_item for update;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  v_me := public.my_member_id(v_item.trip_id);
  if p_claim then
    if v_item.claimed_by_member is not null and v_item.claimed_by_member <> v_me then
      raise exception 'Someone else is already bringing this';
    end if;
    update public.packing_items set claimed_by_member = v_me where id = p_item;
  else
    if v_item.claimed_by_member is distinct from v_me and not public.is_trip_organizer(v_item.trip_id) then
      raise exception 'Only the person bringing it or an organizer can change this' using errcode = '42501';
    end if;
    update public.packing_items set claimed_by_member = null, packed = false where id = p_item;
  end if;
end $$;

create or replace function public.set_packing_packed(p_item uuid, p_packed boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.packing_items; v_me uuid;
begin
  select * into v_item from public.packing_items where id = p_item;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  v_me := public.my_member_id(v_item.trip_id);
  if v_item.claimed_by_member is null then
    -- Packing an unclaimed item means you're bringing it.
    update public.packing_items set claimed_by_member = v_me, packed = p_packed where id = p_item;
  elsif v_item.claimed_by_member = v_me or public.is_trip_organizer(v_item.trip_id) then
    update public.packing_items set packed = p_packed where id = p_item;
  else
    raise exception 'Only the person bringing it can tick it off' using errcode = '42501';
  end if;
end $$;

create or replace function public.delete_packing_item(p_item uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_item public.packing_items;
begin
  select * into v_item from public.packing_items where id = p_item;
  if not found or not public.is_trip_member(v_item.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_item.trip_id);
  if v_item.created_by_member <> public.my_member_id(v_item.trip_id) and not public.is_trip_organizer(v_item.trip_id) then
    raise exception 'Only the person who added it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.packing_items where id = p_item;
end $$;

-- ===========================================================================
-- Poll functions
-- ===========================================================================
create or replace function public.create_poll(p_trip uuid, p_question text, p_options text[], p_allow_multiple boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_me uuid; v_id uuid; v_opts text[]; v_name text; i int;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if nullif(btrim(p_question), '') is null then raise exception 'Add a question'; end if;
  select array_agg(o order by ord) into v_opts from (
    select distinct on (lower(btrim(o))) btrim(o) as o, ord
    from unnest(coalesce(p_options, '{}')) with ordinality as t(o, ord)
    where nullif(btrim(o), '') is not null
    order by lower(btrim(o)), ord
  ) x;
  if coalesce(array_length(v_opts, 1), 0) < 2 then raise exception 'Add at least two different choices'; end if;
  if array_length(v_opts, 1) > 12 then raise exception 'A poll can have up to 12 choices'; end if;
  if (select count(*) from public.polls where trip_id = p_trip) >= 100 then raise exception 'This trip already has 100 polls'; end if;
  insert into public.polls(trip_id, question, allow_multiple, created_by_member)
  values (p_trip, btrim(p_question), coalesce(p_allow_multiple, false), v_me) returning id into v_id;
  for i in 1 .. array_length(v_opts, 1) loop
    insert into public.poll_options(poll_id, trip_id, label, sort_order) values (v_id, p_trip, left(v_opts[i], 120), i);
  end loop;
  select display_name into v_name from public.trip_members where id = v_me;
  perform public._notify_trip(p_trip, v_uid, 'poll_created', 'New poll', v_name || ' asked: ' || btrim(p_question), '/trips/' || p_trip || '/plan?section=polls');
  perform public._log(p_trip, 'poll.created', 'poll', v_id, json_build_object('question', btrim(p_question))::jsonb);
  return v_id;
end $$;

-- Replace your votes on a poll with the given choices (an empty list clears your vote).
create or replace function public.vote_poll(p_poll uuid, p_option_ids uuid[]) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_poll public.polls; v_me uuid; v_n int;
begin
  select * into v_poll from public.polls where id = p_poll;
  if not found or not public.is_trip_member(v_poll.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_poll.trip_id);
  if v_poll.status <> 'open' then raise exception 'This poll is closed'; end if;
  v_me := public.my_member_id(v_poll.trip_id);
  select count(distinct o) into v_n from unnest(coalesce(p_option_ids, '{}')) o;
  if v_n > 1 and not v_poll.allow_multiple then raise exception 'Pick just one choice in this poll'; end if;
  if exists (select 1 from unnest(coalesce(p_option_ids, '{}')) o
             where not exists (select 1 from public.poll_options where id = o and poll_id = p_poll)) then
    raise exception 'That choice is not part of this poll';
  end if;
  delete from public.poll_votes where poll_id = p_poll and member_id = v_me;
  insert into public.poll_votes(poll_id, option_id, trip_id, member_id)
  select distinct p_poll, o, v_poll.trip_id, v_me from unnest(coalesce(p_option_ids, '{}')) o;
end $$;

create or replace function public.set_poll_status(p_poll uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_poll public.polls;
begin
  select * into v_poll from public.polls where id = p_poll;
  if not found or not public.is_trip_member(v_poll.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_poll.trip_id);
  if v_poll.created_by_member <> public.my_member_id(v_poll.trip_id) and not public.is_trip_organizer(v_poll.trip_id) then
    raise exception 'Only the person who made the poll or an organizer can change it' using errcode = '42501';
  end if;
  if p_status = 'deleted' then
    delete from public.polls where id = p_poll;
  elsif p_status in ('open','closed') then
    update public.polls set status = p_status where id = p_poll;
    if p_status = 'closed' then
      perform public._log(v_poll.trip_id, 'poll.closed', 'poll', p_poll, json_build_object('question', v_poll.question)::jsonb);
    end if;
  else
    raise exception 'Unknown status';
  end if;
end $$;

-- ===========================================================================
-- Receipt functions
-- ===========================================================================
-- Attach (or clear, with null) a receipt photo already uploaded to receipts/<trip>/<expense>/<file>.
create or replace function public.set_expense_receipt(p_expense uuid, p_path text) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_exp public.expenses;
begin
  select * into v_exp from public.expenses where id = p_expense and deleted_at is null;
  if not found or not public.is_trip_member(v_exp.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_exp.trip_id);
  if v_exp.created_by <> v_uid and not public.is_trip_organizer(v_exp.trip_id) then
    raise exception 'Only the person who added the expense or an organizer can change its receipt' using errcode = '42501';
  end if;
  if p_path is not null and (p_path not like v_exp.trip_id::text || '/' || v_exp.id::text || '/%' or p_path like '%..%') then
    raise exception 'Invalid receipt location';
  end if;
  update public.expenses set receipt_path = p_path where id = p_expense;
  perform public._log(v_exp.trip_id, case when p_path is null then 'receipt.removed' else 'receipt.added' end,
    'expense', p_expense, json_build_object('description', v_exp.description)::jsonb);
end $$;

-- Used by storage policies: may the current user touch receipt files for this trip?
create or replace function public.can_access_receipt_folder(p_folder text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_folder is null or p_folder !~ '^[0-9a-fA-F-]{36}$' then return false; end if;
  return public.is_trip_member(p_folder::uuid);
end $$;

-- ===========================================================================
-- Realtime + grants
-- ===========================================================================
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['itinerary_items','packing_items','polls','poll_options','poll_votes'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

revoke execute on function
  public.save_itinerary_item(uuid, uuid, date, time, text, text, text), public.delete_itinerary_item(uuid),
  public.add_packing_item(uuid, text, text, boolean), public.claim_packing_item(uuid, boolean),
  public.set_packing_packed(uuid, boolean), public.delete_packing_item(uuid),
  public.create_poll(uuid, text, text[], boolean), public.vote_poll(uuid, uuid[]), public.set_poll_status(uuid, text),
  public.set_expense_receipt(uuid, text), public.can_access_receipt_folder(text)
from public, anon;
grant execute on function
  public.save_itinerary_item(uuid, uuid, date, time, text, text, text), public.delete_itinerary_item(uuid),
  public.add_packing_item(uuid, text, text, boolean), public.claim_packing_item(uuid, boolean),
  public.set_packing_packed(uuid, boolean), public.delete_packing_item(uuid),
  public.create_poll(uuid, text, text[], boolean), public.vote_poll(uuid, uuid[]), public.set_poll_status(uuid, text),
  public.set_expense_receipt(uuid, text), public.can_access_receipt_folder(text)
to authenticated;
