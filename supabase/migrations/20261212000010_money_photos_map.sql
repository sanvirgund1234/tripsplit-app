-- Currency conversion on expenses, payment handles (Venmo / Cash App / PayPal), budgets,
-- shared photo album and trip map pins. Safe to run more than once.

-- ===========================================================================
-- Currency: an expense can be paid in another currency. amount_cents is always in the trip currency;
-- the original amount and the rate used are kept so everyone can see how it was converted.
-- ===========================================================================
alter table public.expenses add column if not exists original_currency text check (original_currency ~ '^[A-Z]{3}$');
alter table public.expenses add column if not exists original_amount_cents bigint check (original_amount_cents > 0);
alter table public.expenses add column if not exists fx_rate numeric(18,8) check (fx_rate > 0);
alter table public.expenses add column if not exists fx_source text check (char_length(fx_source) <= 80);

create or replace function public.set_expense_fx(
  p_expense uuid, p_original_currency text, p_original_amount_cents bigint, p_rate numeric, p_source text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_exp public.expenses; v_trip public.trips; v_expected bigint;
begin
  select * into v_exp from public.expenses where id = p_expense and deleted_at is null;
  if not found or not public.is_trip_member(v_exp.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(v_exp.trip_id);
  if v_exp.created_by <> v_uid and not public.is_trip_organizer(v_exp.trip_id) then
    raise exception 'Only the person who added the expense or an organizer can change it' using errcode = '42501';
  end if;
  if p_original_currency is null or upper(p_original_currency) = v_trip.currency then
    update public.expenses set original_currency = null, original_amount_cents = null, fx_rate = null, fx_source = null where id = p_expense;
    return;
  end if;
  if p_original_amount_cents is null or p_original_amount_cents <= 0 or p_rate is null or p_rate <= 0 then
    raise exception 'Enter the amount and exchange rate';
  end if;
  -- The trip-currency total must match amount x rate (within a cent per 100 units, for rounding).
  v_expected := round(p_original_amount_cents * p_rate);
  if abs(v_expected - v_exp.amount_cents) > greatest(1, v_exp.amount_cents / 10000) then
    raise exception 'The converted total does not match the amount and rate';
  end if;
  update public.expenses set original_currency = upper(p_original_currency), original_amount_cents = p_original_amount_cents,
    fx_rate = p_rate, fx_source = nullif(btrim(p_source), '')
  where id = p_expense;
end $$;

-- ===========================================================================
-- Payment handles, per trip member. Used to build "Pay with Venmo / Cash App / PayPal" links.
-- TripSplit never sees or confirms the money: the recipient still confirms receipt in the app.
-- ===========================================================================
alter table public.trip_members add column if not exists venmo text check (venmo ~ '^[A-Za-z0-9_-]{1,30}$');
alter table public.trip_members add column if not exists cashapp text check (cashapp ~ '^[A-Za-z][A-Za-z0-9_-]{0,19}$');
alter table public.trip_members add column if not exists paypal text check (paypal ~ '^[A-Za-z0-9]{1,30}$');

create or replace function public.set_payment_handles(p_trip uuid, p_venmo text, p_cashapp text, p_paypal text)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_me uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_me := public.my_member_id(p_trip);
  update public.trip_members set
    venmo = nullif(regexp_replace(btrim(coalesce(p_venmo, '')), '^@', ''), ''),
    cashapp = nullif(regexp_replace(btrim(coalesce(p_cashapp, '')), '^\$', ''), ''),
    paypal = nullif(regexp_replace(btrim(coalesce(p_paypal, '')), '^(https?://)?(www\.)?paypal\.me/', '', 'i'), '')
  where id = v_me;
end $$;

-- ===========================================================================
-- Budgets: the trip total lives on trips.budget_cents; optional per-category limits here.
-- ===========================================================================
create table if not exists public.trip_category_budgets (
  trip_id uuid not null references public.trips(id) on delete cascade,
  category text not null check (char_length(category) <= 40),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents < 100000000000),
  primary key (trip_id, category)
);

create or replace function public.set_trip_budget(p_trip uuid, p_budget_cents bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_active_user();
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can change the budget' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if p_budget_cents is not null and (p_budget_cents <= 0 or p_budget_cents >= 100000000000) then raise exception 'Enter a budget above zero'; end if;
  update public.trips set budget_cents = p_budget_cents, updated_at = now() where id = p_trip;
  perform public._log(p_trip, 'budget.updated', 'trip', p_trip, json_build_object('budget_cents', p_budget_cents)::jsonb);
end $$;

create or replace function public.set_category_budget(p_trip uuid, p_category text, p_amount_cents bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_active_user();
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can change the budget' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if p_amount_cents is null or p_amount_cents = 0 then
    delete from public.trip_category_budgets where trip_id = p_trip and category = p_category;
  elsif p_amount_cents < 0 then raise exception 'Enter a budget above zero';
  else
    insert into public.trip_category_budgets(trip_id, category, amount_cents) values (p_trip, p_category, p_amount_cents)
    on conflict (trip_id, category) do update set amount_cents = excluded.amount_cents;
  end if;
end $$;

-- ===========================================================================
-- Shared photo album (files in the private "trip-photos" bucket at <trip>/<file>)
-- ===========================================================================
create table if not exists public.trip_photos (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  path text not null unique check (char_length(path) <= 300),
  caption text check (char_length(caption) <= 300),
  uploaded_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists trip_photos_trip_idx on public.trip_photos(trip_id, created_at desc);

create or replace function public.add_trip_photo(p_trip uuid, p_path text, p_caption text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_me uuid; v_id uuid; v_name text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if p_path is null or p_path not like p_trip::text || '/%' or p_path like '%..%' then raise exception 'Invalid photo location'; end if;
  if (select count(*) from public.trip_photos where trip_id = p_trip) >= 2000 then raise exception 'This album is full (2,000 photos)'; end if;
  v_me := public.my_member_id(p_trip);
  insert into public.trip_photos(trip_id, path, caption, uploaded_by_member)
  values (p_trip, p_path, nullif(btrim(p_caption), ''), v_me) returning id into v_id;
  -- One notification per person per hour at most, so a batch upload doesn't spam the group.
  if not exists (select 1 from public.trip_photos where trip_id = p_trip and uploaded_by_member = v_me
                 and id <> v_id and created_at > now() - interval '1 hour') then
    select display_name into v_name from public.trip_members where id = v_me;
    perform public._notify_trip(p_trip, v_uid, 'photos_added', 'New trip photos', v_name || ' added photos to the album', '/trips/' || p_trip || '/plan?section=photos');
  end if;
  return v_id;
end $$;

create or replace function public.delete_trip_photo(p_photo uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_photo public.trip_photos;
begin
  select * into v_photo from public.trip_photos where id = p_photo;
  if not found or not public.is_trip_member(v_photo.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if v_photo.uploaded_by_member <> public.my_member_id(v_photo.trip_id) and not public.is_trip_organizer(v_photo.trip_id) then
    raise exception 'Only the person who added it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.trip_photos where id = p_photo;
  return v_photo.path;  -- the client deletes the file itself
end $$;

-- Generic: may the current user touch files in this trip's folder?
create or replace function public.can_access_trip_folder(p_folder text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if p_folder is null or p_folder !~ '^[0-9a-fA-F-]{36}$' then return false; end if;
  return public.is_trip_member(p_folder::uuid);
end $$;

-- ===========================================================================
-- Trip map pins
-- ===========================================================================
create table if not exists public.trip_pins (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 120),
  kind text not null default 'activity' check (kind in ('stay','food','activity','transport','other')),
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  address text check (char_length(address) <= 300),
  note text check (char_length(note) <= 500),
  created_by_member uuid not null references public.trip_members(id),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists trip_pins_trip_idx on public.trip_pins(trip_id);

create or replace function public.add_trip_pin(p_trip uuid, p_label text, p_kind text, p_lat double precision, p_lon double precision, p_address text, p_note text)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_id uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if nullif(btrim(p_label), '') is null then raise exception 'Give the pin a name'; end if;
  if (select count(*) from public.trip_pins where trip_id = p_trip) >= 300 then raise exception 'This map is full (300 pins)'; end if;
  insert into public.trip_pins(trip_id, label, kind, lat, lon, address, note, created_by_member)
  values (p_trip, btrim(p_label), coalesce(nullif(p_kind, ''), 'activity'), p_lat, p_lon, nullif(btrim(p_address), ''), nullif(btrim(p_note), ''), public.my_member_id(p_trip))
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.delete_trip_pin(p_pin uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_pin public.trip_pins;
begin
  select * into v_pin from public.trip_pins where id = p_pin;
  if not found or not public.is_trip_member(v_pin.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_pin.trip_id);
  if v_pin.created_by_member <> public.my_member_id(v_pin.trip_id) and not public.is_trip_organizer(v_pin.trip_id) then
    raise exception 'Only the person who added it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.trip_pins where id = p_pin;
end $$;

-- ===========================================================================
-- RLS, realtime, grants
-- ===========================================================================
alter table public.trip_category_budgets enable row level security;
alter table public.trip_photos enable row level security;
alter table public.trip_pins enable row level security;
revoke all on public.trip_category_budgets, public.trip_photos, public.trip_pins from anon, authenticated;
grant select on public.trip_category_budgets, public.trip_photos, public.trip_pins to authenticated;

drop policy if exists trip_category_budgets_select on public.trip_category_budgets;
create policy trip_category_budgets_select on public.trip_category_budgets for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists trip_photos_select on public.trip_photos;
create policy trip_photos_select on public.trip_photos for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists trip_pins_select on public.trip_pins;
create policy trip_pins_select on public.trip_pins for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['trip_category_budgets','trip_photos','trip_pins'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

revoke execute on function
  public.set_expense_fx(uuid, text, bigint, numeric, text), public.set_payment_handles(uuid, text, text, text),
  public.set_trip_budget(uuid, bigint), public.set_category_budget(uuid, text, bigint),
  public.add_trip_photo(uuid, text, text), public.delete_trip_photo(uuid), public.can_access_trip_folder(text),
  public.add_trip_pin(uuid, text, text, double precision, double precision, text, text), public.delete_trip_pin(uuid)
from public, anon;
grant execute on function
  public.set_expense_fx(uuid, text, bigint, numeric, text), public.set_payment_handles(uuid, text, text, text),
  public.set_trip_budget(uuid, bigint), public.set_category_budget(uuid, text, bigint),
  public.add_trip_photo(uuid, text, text), public.delete_trip_photo(uuid), public.can_access_trip_folder(text),
  public.add_trip_pin(uuid, text, text, double precision, double precision, text, text), public.delete_trip_pin(uuid)
to authenticated;
