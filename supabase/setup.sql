-- TripSplit database setup. Generated from supabase/migrations by scripts/build-setup-sql.sh
-- Paste this whole file into Supabase > SQL Editor > New query, then click Run. Run it once.

-- ===== 20261209000001_core.sql =====
-- TripSplit core schema
-- Money is stored as integer cents (bigint) everywhere to avoid floating point errors.
-- All writes to financial tables go through SECURITY DEFINER functions that validate
-- membership, permissions and arithmetic. Clients only get SELECT through RLS.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Profiles (one per auth user, including anonymous "trip session" users)
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (display_name is null or char_length(display_name) between 1 and 60),
  email text,
  is_anonymous boolean not null default true,
  suspended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.admin_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Key/value settings controlled from the admin dashboard
create table public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.app_settings(key, value) values
  ('require_trip_approval', 'false'::jsonb),
  ('max_trips_per_day', '20'::jsonb);

-- Subscription plans (configurable from the admin dashboard)
create table public.plans (
  id text primary key check (id ~ '^[a-z0-9_-]{2,30}$'),
  name text not null,
  description text not null default '',
  price_cents integer not null default 0 check (price_cents >= 0),
  currency text not null default 'usd',
  billing_interval text not null default 'month' check (billing_interval in ('month','year')),
  features jsonb not null default '{}'::jsonb,
  active boolean not null default true,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);

insert into public.plans(id, name, description, price_cents, features, sort_order) values
  ('free', 'Free', 'Trips, shared expenses, balances and the basic AI assistant.', 0,
    '{"ai_assistant": true, "advanced_analytics": false, "ai_trip_planner": false, "ai_messages_per_day": 20}'::jsonb, 0),
  ('premium', 'Premium', 'Advanced AI, detailed analytics, budgeting and travel planning tools.', 499,
    '{"ai_assistant": true, "advanced_analytics": true, "ai_trip_planner": true, "ai_messages_per_day": 200}'::jsonb, 1);

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan_id text not null references public.plans(id),
  status text not null check (status in ('active','canceled','manual')),
  provider text not null default 'manual',          -- future: a billing provider such as Stripe
  provider_subscription_id text unique,
  current_period_end timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.subscriptions(user_id);

-- ---------------------------------------------------------------------------
-- Trips & membership
-- ---------------------------------------------------------------------------
create table public.trips (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  destination text not null check (char_length(destination) between 1 and 120),
  start_date date not null,
  end_date date not null,
  currency text not null default 'USD' check (currency ~ '^[A-Z]{3}$'),
  budget_cents bigint check (budget_cents is null or budget_cents > 0),
  cover_photo_url text check (cover_photo_url is null or cover_photo_url ~ '^https://'),
  invite_code text not null unique check (invite_code ~ '^[A-Z]{4}$'),
  require_approval boolean not null default true,
  status text not null default 'active' check (status in ('active','pending_approval','rejected','archived')),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create table public.trip_members (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,   -- null = placeholder added by organizer, not yet claimed
  display_name text not null check (char_length(display_name) between 1 and 60),
  role text not null default 'member' check (role in ('organizer','member')),
  status text not null default 'active' check (status in ('active','removed')),
  created_at timestamptz not null default now()
);
create unique index trip_members_user_unique on public.trip_members(trip_id, user_id) where user_id is not null and status = 'active';
create unique index trip_members_name_unique on public.trip_members(trip_id, lower(display_name)) where status = 'active';
create index on public.trip_members(user_id);

create table public.join_requests (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 60),
  claim_member_id uuid references public.trip_members(id) on delete set null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index join_requests_one_pending on public.join_requests(trip_id, user_id) where status = 'pending';

-- Secure invitation links. Only a SHA-256 hash of the token is stored.
create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  token_hash text not null unique,
  created_by uuid not null references auth.users(id),
  expires_at timestamptz not null,
  max_uses integer not null default 20 check (max_uses between 1 and 500),
  uses integer not null default 0,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);

-- Rate limiting for invite-code lookups (prevents brute forcing 4-letter codes)
create table public.code_lookup_attempts (
  id bigserial primary key,
  user_id uuid not null,
  code text not null,
  success boolean not null,
  created_at timestamptz not null default now()
);
create index on public.code_lookup_attempts(user_id, created_at);

-- ---------------------------------------------------------------------------
-- Expenses
-- ---------------------------------------------------------------------------
create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  description text not null check (char_length(description) between 1 and 200),
  amount_cents bigint not null check (amount_cents > 0 and amount_cents < 100000000000),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  category text not null default 'other' check (category in ('food','lodging','transport','activities','shopping','groceries','drinks','fees','other')),
  expense_date date not null,
  notes text check (notes is null or char_length(notes) <= 1000),
  split_type text not null check (split_type in ('equal','exact','percent')),
  client_request_id uuid unique,                 -- idempotency key: prevents duplicate submissions
  created_by uuid not null references auth.users(id),
  updated_by uuid references auth.users(id),
  deleted_at timestamptz,
  deleted_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.expenses(trip_id, expense_date desc);

create table public.expense_payers (
  expense_id uuid not null references public.expenses(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id),
  amount_cents bigint not null check (amount_cents > 0),
  primary key (expense_id, member_id)
);

create table public.expense_participants (
  expense_id uuid not null references public.expenses(id) on delete cascade,
  trip_id uuid not null references public.trips(id) on delete cascade,
  member_id uuid not null references public.trip_members(id),
  share_cents bigint not null check (share_cents >= 0),
  percent numeric(7,4) check (percent is null or (percent >= 0 and percent <= 100)),
  primary key (expense_id, member_id)
);

-- ---------------------------------------------------------------------------
-- Payments (settlements between two members)
-- Only status = 'succeeded' payments affect balances.
-- ---------------------------------------------------------------------------
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  from_member_id uuid not null references public.trip_members(id),
  to_member_id uuid not null references public.trip_members(id),
  amount_cents bigint not null check (amount_cents > 0),
  currency text not null check (currency ~ '^[A-Z]{3}$'),
  expense_id uuid references public.expenses(id) on delete set null,
  method text not null default 'offline' check (method in ('offline')),  -- extend when a payment provider is connected
  status text not null default 'pending' check (status in ('pending','awaiting_confirmation','succeeded','failed','canceled')),
  note text check (note is null or char_length(note) <= 300),
  client_request_id uuid unique,
  created_by uuid not null references auth.users(id),
  verified_at timestamptz,
  verified_by text,        -- user id of the recipient (or organizer for an unclaimed recipient) who confirmed receipt
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (from_member_id <> to_member_id)
);
create index on public.payments(trip_id);

create table public.payment_requests (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  requester_member_id uuid not null references public.trip_members(id),  -- creditor
  payer_member_id uuid not null references public.trip_members(id),      -- debtor
  amount_cents bigint not null check (amount_cents > 0),
  expense_id uuid references public.expenses(id) on delete set null,
  message text check (message is null or char_length(message) <= 300),
  status text not null default 'open' check (status in ('open','paid','canceled')),
  reminder_count integer not null default 0,
  last_reminded_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  check (requester_member_id <> payer_member_id)
);
create index on public.payment_requests(trip_id);

-- ---------------------------------------------------------------------------
-- Notifications, activity, monitoring
-- ---------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trip_id uuid references public.trips(id) on delete cascade,
  type text not null,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index on public.notifications(user_id, created_at desc);

create table public.activity_logs (
  id bigserial primary key,
  trip_id uuid references public.trips(id) on delete cascade,
  actor_user_id uuid,
  action text not null,
  entity_type text,
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.activity_logs(trip_id, created_at desc);

create table public.admin_notifications (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  title text not null,
  body text,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.error_logs (
  id bigserial primary key,
  source text not null,
  message text not null,
  details jsonb not null default '{}'::jsonb,
  user_id uuid,
  created_at timestamptz not null default now()
);

create table public.ai_usage (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  feature text not null,
  input_tokens integer,
  output_tokens integer,
  created_at timestamptz not null default now()
);
create index on public.ai_usage(user_id, created_at);

-- ===== 20261209000002_security.sql =====
-- Helper functions, Row Level Security policies and grants.

-- ---------------------------------------------------------------------------
-- Helpers (SECURITY DEFINER so they can be used inside RLS policies without recursion)
-- ---------------------------------------------------------------------------
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.admin_accounts where user_id = auth.uid());
$$;

create or replace function public.is_trip_member(p_trip uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trip_members m
    join public.trips t on t.id = m.trip_id
    where m.trip_id = p_trip and m.user_id = auth.uid() and m.status = 'active'
  );
$$;

create or replace function public.is_trip_organizer(p_trip uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trip_members
    where trip_id = p_trip and user_id = auth.uid() and status = 'active' and role = 'organizer'
  );
$$;

create or replace function public.my_member_id(p_trip uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select id from public.trip_members
  where trip_id = p_trip and user_id = auth.uid() and status = 'active' limit 1;
$$;

-- Raises unless the caller is signed in (anonymous trip sessions count) and not suspended.
create or replace function public.assert_active_user() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not signed in' using errcode = '28000';
  end if;
  if exists (select 1 from public.profiles where id = v_uid and suspended_at is not null) then
    raise exception 'This account has been suspended' using errcode = '42501';
  end if;
  return v_uid;
end $$;

-- Features of the caller's current plan (falls back to the free plan)
create or replace function public.my_plan() returns table(plan_id text, features jsonb)
language sql stable security definer set search_path = public as $$
  select p.id, p.features from public.plans p
  where p.id = coalesce((
    select s.plan_id from public.subscriptions s
    where s.user_id = auth.uid() and s.status in ('active','manual')
      and (s.current_period_end is null or s.current_period_end > now())
    order by s.created_at desc limit 1), 'free');
$$;

-- ---------------------------------------------------------------------------
-- Profile maintenance: create a profile for every new auth user and keep the
-- anonymous/email flags in sync when a trip session is upgraded to an account.
-- ---------------------------------------------------------------------------
create or replace function public.handle_auth_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles(id, email, is_anonymous)
  values (new.id, new.email, coalesce(new.is_anonymous, false))
  on conflict (id) do update
    set email = excluded.email, is_anonymous = excluded.is_anonymous, updated_at = now();
  if tg_op = 'INSERT' and not coalesce(new.is_anonymous, false) then
    insert into public.admin_notifications(type, title, body)
    values ('user_registered', 'New registered user', coalesce(new.email, new.id::text));
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_auth_user();
create trigger on_auth_user_updated after update of email, is_anonymous on auth.users
  for each row execute function public.handle_auth_user();

-- ---------------------------------------------------------------------------
-- Enable RLS everywhere
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.admin_accounts enable row level security;
alter table public.app_settings enable row level security;
alter table public.plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.trips enable row level security;
alter table public.trip_members enable row level security;
alter table public.join_requests enable row level security;
alter table public.invitations enable row level security;
alter table public.code_lookup_attempts enable row level security;
alter table public.expenses enable row level security;
alter table public.expense_payers enable row level security;
alter table public.expense_participants enable row level security;
alter table public.payments enable row level security;
alter table public.payment_requests enable row level security;
alter table public.notifications enable row level security;
alter table public.activity_logs enable row level security;
alter table public.admin_notifications enable row level security;
alter table public.error_logs enable row level security;
alter table public.ai_usage enable row level security;

-- Default: authenticated users can only SELECT; all writes go through functions.
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
grant select on all tables in schema public to authenticated;
grant select on public.plans to anon;

-- Profiles: you see yourself and people you share a trip with; you can only edit your display name.
create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid() or public.is_admin() or exists (
    select 1 from public.trip_members a join public.trip_members b on a.trip_id = b.trip_id
    where a.user_id = auth.uid() and a.status = 'active' and b.user_id = profiles.id and b.status = 'active')
);
grant update (display_name) on public.profiles to authenticated;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

create policy admin_accounts_select on public.admin_accounts for select to authenticated using (user_id = auth.uid());
create policy app_settings_select on public.app_settings for select to authenticated using (true);
create policy plans_select on public.plans for select to anon, authenticated using (active or public.is_admin());
create policy subscriptions_select on public.subscriptions for select to authenticated using (user_id = auth.uid() or public.is_admin());

create policy trips_select on public.trips for select to authenticated
  using (public.is_trip_member(id) or public.is_admin());
create policy trip_members_select on public.trip_members for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());
create policy join_requests_select on public.join_requests for select to authenticated
  using (user_id = auth.uid() or public.is_trip_organizer(trip_id) or public.is_admin());
create policy invitations_select on public.invitations for select to authenticated
  using (public.is_trip_organizer(trip_id));
-- code_lookup_attempts: no select policy (internal)

create policy expenses_select on public.expenses for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());
create policy expense_payers_select on public.expense_payers for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());
create policy expense_participants_select on public.expense_participants for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());
create policy payments_select on public.payments for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());
create policy payment_requests_select on public.payment_requests for select to authenticated
  using (public.is_trip_member(trip_id) or public.is_admin());

create policy notifications_select on public.notifications for select to authenticated using (user_id = auth.uid());
grant update (read_at) on public.notifications to authenticated;
create policy notifications_update on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy activity_select on public.activity_logs for select to authenticated
  using ((trip_id is not null and public.is_trip_member(trip_id)) or public.is_admin());
create policy admin_notifications_select on public.admin_notifications for select to authenticated using (public.is_admin());
create policy error_logs_select on public.error_logs for select to authenticated using (public.is_admin());
create policy ai_usage_select on public.ai_usage for select to authenticated using (user_id = auth.uid() or public.is_admin());

-- Functions are not executable by the public by default; each RPC is granted explicitly.
alter default privileges in schema public revoke execute on functions from public;
revoke execute on all functions in schema public from public, anon;
grant execute on function public.is_admin(), public.is_trip_member(uuid), public.is_trip_organizer(uuid),
  public.my_member_id(uuid), public.my_plan() to authenticated;

-- ===== 20261209000003_functions.sql =====
-- Business logic: every write path for trips, members, expenses and payments.
-- All functions validate the caller with auth.uid() and are SECURITY DEFINER,
-- so they are the ONLY way to modify these tables from the client.

-- ---------------------------------------------------------------------------
-- Internal helpers (not granted to clients)
-- ---------------------------------------------------------------------------
create or replace function public._log(p_trip uuid, p_action text, p_entity_type text, p_entity_id uuid, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = public as $$
  insert into public.activity_logs(trip_id, actor_user_id, action, entity_type, entity_id, details)
  values (p_trip, auth.uid(), p_action, p_entity_type, p_entity_id, coalesce(p_details, '{}'::jsonb));
$$;

create or replace function public._notify_trip(p_trip uuid, p_except uuid, p_type text, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications(user_id, trip_id, type, title, body, link)
  select distinct m.user_id, p_trip, p_type, p_title, p_body, p_link
  from public.trip_members m
  where m.trip_id = p_trip and m.status = 'active' and m.user_id is not null
    and m.user_id is distinct from p_except;
$$;

create or replace function public._notify_member(p_member uuid, p_type text, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications(user_id, trip_id, type, title, body, link)
  select m.user_id, m.trip_id, p_type, p_title, p_body, p_link
  from public.trip_members m where m.id = p_member and m.user_id is not null and m.status = 'active';
$$;

create or replace function public._notify_organizers(p_trip uuid, p_type text, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public as $$
  insert into public.notifications(user_id, trip_id, type, title, body, link)
  select m.user_id, p_trip, p_type, p_title, p_body, p_link
  from public.trip_members m
  where m.trip_id = p_trip and m.role = 'organizer' and m.status = 'active' and m.user_id is not null;
$$;

create or replace function public._fmt_money(p_cents bigint, p_currency text) returns text
language sql immutable as $$
  select p_currency || ' ' || to_char(p_cents / 100.0, 'FM999999999990.00');
$$;

create or replace function public._new_invite_code() returns text
language plpgsql volatile security definer set search_path = public, extensions as $$
declare
  v_letters constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ';  -- no I or O (easily confused with 1 and 0)
  v_code text;
  i int;
begin
  for attempt in 1..50 loop
    v_code := '';
    for i in 1..4 loop
      v_code := v_code || substr(v_letters, 1 + (get_byte(gen_random_bytes(1), 0) % 24), 1);
    end loop;
    if not exists (select 1 from public.trips where invite_code = v_code) then
      return v_code;
    end if;
  end loop;
  raise exception 'Could not generate a unique invite code';
end $$;

create or replace function public._assert_trip_active(p_trip uuid) returns public.trips
language plpgsql stable security definer set search_path = public as $$
declare v_trip public.trips;
begin
  select * into v_trip from public.trips where id = p_trip;
  if not found then raise exception 'Trip not found' using errcode = 'P0002'; end if;
  if v_trip.status = 'pending_approval' then raise exception 'This trip is waiting for approval'; end if;
  if v_trip.status <> 'active' then raise exception 'This trip is not active'; end if;
  return v_trip;
end $$;

-- Adds the user to the trip, claiming an unclaimed placeholder if requested.
create or replace function public._add_member_for_user(p_trip uuid, p_user uuid, p_name text, p_claim uuid, p_dedupe boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_name text := btrim(p_name); n int := 2;
begin
  select id into v_id from public.trip_members where trip_id = p_trip and user_id = p_user and status = 'active';
  if v_id is not null then return v_id; end if;

  if p_claim is not null then
    update public.trip_members set user_id = p_user
    where id = p_claim and trip_id = p_trip and user_id is null and status = 'active'
    returning id into v_id;
    if v_id is not null then return v_id; end if;
  end if;

  if v_name is null or char_length(v_name) = 0 then raise exception 'Name is required'; end if;
  while exists (select 1 from public.trip_members where trip_id = p_trip and lower(display_name) = lower(v_name) and status = 'active') loop
    if not p_dedupe then raise exception 'Someone in this trip already uses the name "%". Pick your name from the list or use a different one.', v_name; end if;
    v_name := btrim(p_name) || ' ' || n; n := n + 1;
  end loop;
  insert into public.trip_members(trip_id, user_id, display_name, role)
  values (p_trip, p_user, v_name, 'member') returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- Trips
-- ---------------------------------------------------------------------------
create or replace function public.create_trip(
  p_name text, p_destination text, p_start_date date, p_end_date date,
  p_organizer_name text, p_member_names text[] default '{}',
  p_currency text default 'USD', p_budget_cents bigint default null,
  p_cover_photo_url text default null, p_require_approval boolean default true)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.assert_active_user();
  v_trip uuid; v_code text; v_status text := 'active'; v_name text; v_seen text[] := '{}';
  v_limit int;
begin
  if p_organizer_name is null or char_length(btrim(p_organizer_name)) = 0 then
    raise exception 'Organizer name is required';
  end if;
  select coalesce((value)::text::int, 20) into v_limit from public.app_settings where key = 'max_trips_per_day';
  if (select count(*) from public.trips where created_by = v_uid and created_at > now() - interval '1 day') >= coalesce(v_limit, 20) then
    raise exception 'Daily trip limit reached. Try again tomorrow.';
  end if;
  if coalesce((select value from public.app_settings where key = 'require_trip_approval'), 'false'::jsonb) = 'true'::jsonb then
    v_status := 'pending_approval';
  end if;

  v_code := public._new_invite_code();
  insert into public.trips(name, destination, start_date, end_date, currency, budget_cents, cover_photo_url,
                           invite_code, require_approval, status, created_by)
  values (btrim(p_name), btrim(p_destination), p_start_date, p_end_date, upper(coalesce(p_currency, 'USD')),
          p_budget_cents, nullif(btrim(p_cover_photo_url), ''), v_code, coalesce(p_require_approval, true), v_status, v_uid)
  returning id into v_trip;

  insert into public.trip_members(trip_id, user_id, display_name, role)
  values (v_trip, v_uid, btrim(p_organizer_name), 'organizer');
  v_seen := array[lower(btrim(p_organizer_name))];

  foreach v_name in array coalesce(p_member_names, '{}') loop
    v_name := btrim(v_name);
    continue when v_name is null or v_name = '' or lower(v_name) = any(v_seen);
    if array_length(v_seen, 1) >= 50 then raise exception 'A trip can have at most 50 members'; end if;
    insert into public.trip_members(trip_id, display_name, role) values (v_trip, v_name, 'member');
    v_seen := v_seen || lower(v_name);
  end loop;

  update public.profiles set display_name = coalesce(display_name, btrim(p_organizer_name)) where id = v_uid;
  perform public._log(v_trip, 'trip.created', 'trip', v_trip, json_build_object('name', p_name)::jsonb);
  if v_status = 'pending_approval' then
    insert into public.admin_notifications(type, title, body, link)
    values ('trip_approval', 'Trip waiting for approval', btrim(p_name) || ' — ' || btrim(p_destination), '/admin');
  end if;
  return json_build_object('trip_id', v_trip, 'invite_code', v_code, 'status', v_status);
end $$;

create or replace function public.update_trip(
  p_trip uuid, p_name text, p_destination text, p_start_date date, p_end_date date,
  p_budget_cents bigint, p_cover_photo_url text, p_require_approval boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_active_user();
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can edit the trip' using errcode = '42501'; end if;
  update public.trips set
    name = btrim(p_name), destination = btrim(p_destination), start_date = p_start_date, end_date = p_end_date,
    budget_cents = p_budget_cents, cover_photo_url = nullif(btrim(p_cover_photo_url), ''),
    require_approval = p_require_approval, updated_at = now()
  where id = p_trip;
  perform public._log(p_trip, 'trip.updated', 'trip', p_trip);
end $$;

create or replace function public.regenerate_invite_code(p_trip uuid) returns text
language plpgsql security definer set search_path = public as $$
declare v_code text;
begin
  perform public.assert_active_user();
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can change the code' using errcode = '42501'; end if;
  v_code := public._new_invite_code();
  update public.trips set invite_code = v_code, updated_at = now() where id = p_trip;
  perform public._log(p_trip, 'trip.code_regenerated', 'trip', p_trip);
  return v_code;
end $$;

create or replace function public.set_trip_archived(p_trip uuid, p_archived boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public.assert_active_user();
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can archive the trip' using errcode = '42501'; end if;
  update public.trips set status = case when p_archived then 'archived' else 'active' end, updated_at = now()
  where id = p_trip and status in ('active','archived');
  perform public._log(p_trip, case when p_archived then 'trip.archived' else 'trip.unarchived' end, 'trip', p_trip);
end $$;

-- ---------------------------------------------------------------------------
-- Joining
-- ---------------------------------------------------------------------------
create or replace function public._check_lookup_rate(p_uid uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.code_lookup_attempts
      where user_id = p_uid and success = false and created_at > now() - interval '15 minutes') >= 10 then
    raise exception 'Too many incorrect codes. Please wait 15 minutes and try again.';
  end if;
end $$;

-- Returns only what someone needs to decide whether to join. No financial data.
create or replace function public.lookup_trip_by_code(p_code text) returns json
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_code text := upper(btrim(p_code)); v_found boolean;
begin
  perform public._check_lookup_rate(v_uid);
  select * into v_trip from public.trips where invite_code = v_code and status = 'active';
  v_found := found;
  insert into public.code_lookup_attempts(user_id, code, success) values (v_uid, left(coalesce(v_code, ''), 8), v_found);
  if not v_found then return null; end if;
  return json_build_object(
    'trip_id', v_trip.id, 'name', v_trip.name, 'destination', v_trip.destination,
    'start_date', v_trip.start_date, 'end_date', v_trip.end_date,
    'require_approval', v_trip.require_approval,
    'already_member', public.is_trip_member(v_trip.id),
    'pending_request', exists(select 1 from public.join_requests where trip_id = v_trip.id and user_id = v_uid and status = 'pending'),
    'open_spots', coalesce((select json_agg(json_build_object('id', id, 'display_name', display_name) order by display_name)
                            from public.trip_members where trip_id = v_trip.id and user_id is null and status = 'active'), '[]'::json));
end $$;

create or replace function public.request_to_join(p_code text, p_display_name text, p_claim_member_id uuid default null)
returns json language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_req uuid; v_member uuid; v_name text := btrim(p_display_name);
begin
  perform public._check_lookup_rate(v_uid);
  select * into v_trip from public.trips where invite_code = upper(btrim(p_code)) and status = 'active';
  if not found then
    -- return instead of raising so the failed attempt is kept for rate limiting
    insert into public.code_lookup_attempts(user_id, code, success) values (v_uid, left(upper(coalesce(p_code, '')), 8), false);
    return json_build_object('status', 'invalid');
  end if;
  if public.is_trip_member(v_trip.id) then
    return json_build_object('status', 'already_member', 'trip_id', v_trip.id);
  end if;
  if p_claim_member_id is not null then
    select display_name into v_name from public.trip_members
    where id = p_claim_member_id and trip_id = v_trip.id and user_id is null and status = 'active';
    if not found then raise exception 'That name has already been claimed'; end if;
  elsif v_name is null or v_name = '' then
    raise exception 'Please enter your name';
  end if;
  update public.profiles set display_name = coalesce(display_name, v_name) where id = v_uid;

  if v_trip.require_approval then
    select id into v_req from public.join_requests where trip_id = v_trip.id and user_id = v_uid and status = 'pending';
    if v_req is null then
      insert into public.join_requests(trip_id, user_id, display_name, claim_member_id)
      values (v_trip.id, v_uid, v_name, p_claim_member_id) returning id into v_req;
      perform public._notify_organizers(v_trip.id, 'join_request', 'New join request',
        v_name || ' wants to join ' || v_trip.name, '/trips/' || v_trip.id || '/members');
      perform public._log(v_trip.id, 'member.join_requested', 'join_request', v_req, json_build_object('name', v_name)::jsonb);
    end if;
    return json_build_object('status', 'pending', 'trip_id', v_trip.id);
  end if;

  v_member := public._add_member_for_user(v_trip.id, v_uid, v_name, p_claim_member_id, false);
  perform public._log(v_trip.id, 'member.joined', 'trip_member', v_member, json_build_object('name', v_name)::jsonb);
  perform public._notify_trip(v_trip.id, v_uid, 'member_joined', 'New member', v_name || ' joined ' || v_trip.name, '/trips/' || v_trip.id || '/members');
  return json_build_object('status', 'joined', 'trip_id', v_trip.id);
end $$;

create or replace function public.decide_join_request(p_request uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); r public.join_requests; v_member uuid; v_trip_name text;
begin
  select * into r from public.join_requests where id = p_request for update;
  if not found or r.status <> 'pending' then raise exception 'This request is no longer pending'; end if;
  if not public.is_trip_organizer(r.trip_id) then raise exception 'Only organizers can approve members' using errcode = '42501'; end if;
  select name into v_trip_name from public.trips where id = r.trip_id;

  update public.join_requests set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_uid, decided_at = now() where id = p_request;

  if p_approve then
    v_member := public._add_member_for_user(r.trip_id, r.user_id, r.display_name, r.claim_member_id, true);
    insert into public.notifications(user_id, trip_id, type, title, body, link)
    values (r.user_id, r.trip_id, 'join_approved', 'You''re in!', 'Your request to join ' || v_trip_name || ' was approved.', '/trips/' || r.trip_id);
    perform public._log(r.trip_id, 'member.approved', 'trip_member', v_member, json_build_object('name', r.display_name)::jsonb);
  else
    insert into public.notifications(user_id, trip_id, type, title, body)
    values (r.user_id, null, 'join_rejected', 'Join request declined', 'Your request to join ' || v_trip_name || ' was declined.');
    perform public._log(r.trip_id, 'member.rejected', 'join_request', p_request, json_build_object('name', r.display_name)::jsonb);
  end if;
end $$;

create or replace function public.create_invitation(p_trip uuid, p_hours integer default 168, p_max_uses integer default 20)
returns text language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := public.assert_active_user(); v_token text;
begin
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can create invite links' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  v_token := encode(gen_random_bytes(24), 'hex');
  insert into public.invitations(trip_id, token_hash, created_by, expires_at, max_uses)
  values (p_trip, encode(digest(v_token, 'sha256'), 'hex'), v_uid,
          now() + make_interval(hours => least(greatest(coalesce(p_hours, 168), 1), 24 * 30)), coalesce(p_max_uses, 20));
  perform public._log(p_trip, 'invitation.created', 'trip', p_trip);
  return v_token;
end $$;

create or replace function public.revoke_invitation(p_invitation uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_trip uuid;
begin
  select trip_id into v_trip from public.invitations where id = p_invitation;
  if v_trip is null or not public.is_trip_organizer(v_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.invitations set revoked_at = now() where id = p_invitation;
end $$;

-- Preview for a secure invitation link (token is 48 hex chars, cannot be guessed)
create or replace function public.preview_invitation(p_token text) returns json
language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := public.assert_active_user(); i public.invitations; t public.trips;
begin
  select * into i from public.invitations where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  if not found or i.revoked_at is not null or i.expires_at < now() or i.uses >= i.max_uses then return null; end if;
  select * into t from public.trips where id = i.trip_id and status = 'active';
  if not found then return null; end if;
  return json_build_object('trip_id', t.id, 'name', t.name, 'destination', t.destination,
    'start_date', t.start_date, 'end_date', t.end_date, 'already_member', public.is_trip_member(t.id),
    'open_spots', coalesce((select json_agg(json_build_object('id', id, 'display_name', display_name) order by display_name)
                            from public.trip_members where trip_id = t.id and user_id is null and status = 'active'), '[]'::json));
end $$;

create or replace function public.accept_invitation(p_token text, p_display_name text, p_claim_member_id uuid default null)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v_uid uuid := public.assert_active_user(); i public.invitations; v_member uuid; v_name text;
begin
  select * into i from public.invitations where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex') for update;
  if not found or i.revoked_at is not null or i.expires_at < now() or i.uses >= i.max_uses then
    raise exception 'This invite link is invalid or has expired';
  end if;
  perform public._assert_trip_active(i.trip_id);
  if public.is_trip_member(i.trip_id) then return i.trip_id; end if;
  v_member := public._add_member_for_user(i.trip_id, v_uid, p_display_name, p_claim_member_id, false);
  update public.invitations set uses = uses + 1 where id = i.id;
  select display_name into v_name from public.trip_members where id = v_member;
  update public.profiles set display_name = coalesce(display_name, v_name) where id = v_uid;
  perform public._log(i.trip_id, 'member.joined_via_link', 'trip_member', v_member, json_build_object('name', v_name)::jsonb);
  perform public._notify_trip(i.trip_id, v_uid, 'member_joined', 'New member', v_name || ' joined the trip', '/trips/' || i.trip_id || '/members');
  return i.trip_id;
end $$;

-- ---------------------------------------------------------------------------
-- Member management
-- ---------------------------------------------------------------------------
create or replace function public.add_member(p_trip uuid, p_name text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  perform public.assert_active_user();
  if not public.is_trip_organizer(p_trip) then raise exception 'Only organizers can add members' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if (select count(*) from public.trip_members where trip_id = p_trip and status = 'active') >= 50 then
    raise exception 'A trip can have at most 50 members';
  end if;
  if exists (select 1 from public.trip_members where trip_id = p_trip and lower(display_name) = lower(btrim(p_name)) and status = 'active') then
    raise exception 'Someone in this trip already has that name';
  end if;
  insert into public.trip_members(trip_id, display_name) values (p_trip, btrim(p_name)) returning id into v_id;
  perform public._log(p_trip, 'member.added', 'trip_member', v_id, json_build_object('name', btrim(p_name))::jsonb);
  return v_id;
end $$;

create or replace function public.rename_member(p_member uuid, p_name text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.trip_members;
begin
  perform public.assert_active_user();
  select * into m from public.trip_members where id = p_member and status = 'active';
  if not found then raise exception 'Member not found'; end if;
  if not (m.user_id = auth.uid() or public.is_trip_organizer(m.trip_id)) then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.trip_members set display_name = btrim(p_name) where id = p_member;
  perform public._log(m.trip_id, 'member.renamed', 'trip_member', p_member, json_build_object('from', m.display_name, 'to', btrim(p_name))::jsonb);
end $$;

create or replace function public.set_member_role(p_member uuid, p_role text) returns void
language plpgsql security definer set search_path = public as $$
declare m public.trip_members;
begin
  perform public.assert_active_user();
  select * into m from public.trip_members where id = p_member and status = 'active';
  if not found or not public.is_trip_organizer(m.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_role not in ('organizer','member') then raise exception 'Invalid role'; end if;
  if p_role = 'organizer' and m.user_id is null then raise exception 'Only members who have joined can become organizers'; end if;
  if p_role = 'member' and m.role = 'organizer' and
     (select count(*) from public.trip_members where trip_id = m.trip_id and role = 'organizer' and status = 'active') <= 1 then
    raise exception 'A trip needs at least one organizer';
  end if;
  update public.trip_members set role = p_role where id = p_member;
  perform public._log(m.trip_id, 'member.role_changed', 'trip_member', p_member, json_build_object('role', p_role)::jsonb);
end $$;

-- Removing someone is only allowed if they are not part of any expense or payment,
-- so balances never silently change.
create or replace function public.remove_member(p_member uuid) returns void
language plpgsql security definer set search_path = public as $$
declare m public.trip_members;
begin
  perform public.assert_active_user();
  select * into m from public.trip_members where id = p_member and status = 'active';
  if not found then raise exception 'Member not found'; end if;
  if not (public.is_trip_organizer(m.trip_id) or m.user_id = auth.uid()) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if m.role = 'organizer' and (select count(*) from public.trip_members where trip_id = m.trip_id and role = 'organizer' and status = 'active') <= 1 then
    raise exception 'Make someone else an organizer first';
  end if;
  if exists (select 1 from public.expense_payers p join public.expenses e on e.id = p.expense_id where p.member_id = p_member and e.deleted_at is null)
     or exists (select 1 from public.expense_participants p join public.expenses e on e.id = p.expense_id where p.member_id = p_member and e.deleted_at is null)
     or exists (select 1 from public.payments where (from_member_id = p_member or to_member_id = p_member) and status in ('succeeded','pending','awaiting_confirmation')) then
    raise exception 'This member is part of expenses or payments. Remove them from those expenses first.';
  end if;
  update public.trip_members set status = 'removed' where id = p_member;
  perform public._log(m.trip_id, 'member.removed', 'trip_member', p_member, json_build_object('name', m.display_name)::jsonb);
end $$;

-- ---------------------------------------------------------------------------
-- Expenses
-- p_payers:       [{"member_id": uuid, "amount_cents": int}]
-- p_participants: [{"member_id": uuid, "share_cents": int, "percent": number|null}]
-- ---------------------------------------------------------------------------
create or replace function public.save_expense(
  p_trip uuid, p_expense_id uuid, p_description text, p_amount_cents bigint, p_category text,
  p_expense_date date, p_notes text, p_split_type text, p_payers jsonb, p_participants jsonb,
  p_client_request_id uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := public.assert_active_user();
  v_trip public.trips; v_existing public.expenses; v_id uuid;
  v_payer_sum bigint; v_share_sum bigint; v_pct_sum numeric; v_bad int; v_spread bigint; v_count int;
  v_actor text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'You are not a member of this trip' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);

  if p_client_request_id is not null then
    select id into v_id from public.expenses where client_request_id = p_client_request_id;
    if v_id is not null then return v_id; end if;   -- duplicate submission: return the original
  end if;

  if p_expense_id is not null then
    select * into v_existing from public.expenses where id = p_expense_id and trip_id = p_trip and deleted_at is null for update;
    if not found then raise exception 'Expense not found'; end if;
    if v_existing.created_by <> v_uid and not public.is_trip_organizer(p_trip) then
      raise exception 'Only the person who added this expense or an organizer can edit it' using errcode = '42501';
    end if;
  end if;

  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'Amount must be greater than zero'; end if;
  if p_split_type not in ('equal','exact','percent') then raise exception 'Invalid split type'; end if;
  if jsonb_typeof(p_payers) <> 'array' or jsonb_array_length(p_payers) = 0 then raise exception 'At least one person must have paid'; end if;
  if jsonb_typeof(p_participants) <> 'array' or jsonb_array_length(p_participants) = 0 then raise exception 'At least one person must share the cost'; end if;

  -- payers
  select coalesce(sum(amount_cents), 0), count(*) filter (where amount_cents is null or amount_cents <= 0),
         count(*) filter (where m.id is null)
    into v_payer_sum, v_bad, v_count
  from jsonb_to_recordset(p_payers) as x(member_id uuid, amount_cents bigint)
  left join public.trip_members m on m.id = x.member_id and m.trip_id = p_trip and m.status = 'active';
  if v_bad > 0 then raise exception 'Each payer amount must be greater than zero'; end if;
  if v_count > 0 then raise exception 'Every payer must be a member of this trip'; end if;
  if v_payer_sum <> p_amount_cents then
    raise exception 'Amounts paid (%) must add up to the total (%)', v_payer_sum, p_amount_cents;
  end if;
  if (select count(*) from (select distinct member_id from jsonb_to_recordset(p_payers) as x(member_id uuid)) d) <> jsonb_array_length(p_payers) then
    raise exception 'Each payer can only be listed once';
  end if;

  -- participants
  select coalesce(sum(share_cents), 0), count(*) filter (where share_cents is null or share_cents < 0),
         count(*) filter (where m.id is null), coalesce(sum(percent), 0), max(share_cents) - min(share_cents)
    into v_share_sum, v_bad, v_count, v_pct_sum, v_spread
  from jsonb_to_recordset(p_participants) as x(member_id uuid, share_cents bigint, percent numeric)
  left join public.trip_members m on m.id = x.member_id and m.trip_id = p_trip and m.status = 'active';
  if v_bad > 0 then raise exception 'Shares cannot be negative'; end if;
  if v_count > 0 then raise exception 'Everyone sharing the cost must be a member of this trip'; end if;
  if v_share_sum <> p_amount_cents then
    raise exception 'Shares (%) must add up to the total (%)', v_share_sum, p_amount_cents;
  end if;
  if (select count(*) from (select distinct member_id from jsonb_to_recordset(p_participants) as x(member_id uuid)) d) <> jsonb_array_length(p_participants) then
    raise exception 'Each person can only be listed once';
  end if;
  if p_split_type = 'equal' and v_spread > 1 then raise exception 'Equal split shares must differ by at most one cent'; end if;
  if p_split_type = 'percent' and abs(v_pct_sum - 100) > 0.01 then raise exception 'Percentages must add up to 100'; end if;

  if p_expense_id is null then
    insert into public.expenses(trip_id, description, amount_cents, currency, category, expense_date, notes, split_type, client_request_id, created_by)
    values (p_trip, btrim(p_description), p_amount_cents, v_trip.currency, coalesce(p_category, 'other'), p_expense_date,
            nullif(btrim(p_notes), ''), p_split_type, p_client_request_id, v_uid)
    returning id into v_id;
  else
    v_id := p_expense_id;
    update public.expenses set description = btrim(p_description), amount_cents = p_amount_cents,
      category = coalesce(p_category, 'other'), expense_date = p_expense_date, notes = nullif(btrim(p_notes), ''),
      split_type = p_split_type, updated_by = v_uid, updated_at = now()
    where id = v_id;
    delete from public.expense_payers where expense_id = v_id;
    delete from public.expense_participants where expense_id = v_id;
  end if;

  insert into public.expense_payers(expense_id, trip_id, member_id, amount_cents)
  select v_id, p_trip, member_id, amount_cents from jsonb_to_recordset(p_payers) as x(member_id uuid, amount_cents bigint);
  insert into public.expense_participants(expense_id, trip_id, member_id, share_cents, percent)
  select v_id, p_trip, member_id, share_cents, case when p_split_type = 'percent' then percent end
  from jsonb_to_recordset(p_participants) as x(member_id uuid, share_cents bigint, percent numeric);

  select display_name into v_actor from public.trip_members where trip_id = p_trip and user_id = v_uid and status = 'active';
  perform public._log(p_trip, case when p_expense_id is null then 'expense.created' else 'expense.updated' end, 'expense', v_id,
    json_build_object('description', btrim(p_description), 'amount_cents', p_amount_cents)::jsonb);
  perform public._notify_trip(p_trip, v_uid, case when p_expense_id is null then 'expense_added' else 'expense_updated' end,
    case when p_expense_id is null then 'New expense' else 'Expense updated' end,
    coalesce(v_actor, 'Someone') || ': ' || btrim(p_description) || ' (' || public._fmt_money(p_amount_cents, v_trip.currency) || ')',
    '/trips/' || p_trip || '/expenses');
  return v_id;
end $$;

create or replace function public.delete_expense(p_expense uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); e public.expenses;
begin
  select * into e from public.expenses where id = p_expense and deleted_at is null for update;
  if not found then raise exception 'Expense not found'; end if;
  if not public.is_trip_member(e.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if e.created_by <> v_uid and not public.is_trip_organizer(e.trip_id) then
    raise exception 'Only the person who added this expense or an organizer can delete it' using errcode = '42501';
  end if;
  update public.expenses set deleted_at = now(), deleted_by = v_uid, updated_at = now() where id = p_expense;
  perform public._log(e.trip_id, 'expense.deleted', 'expense', p_expense,
    json_build_object('description', e.description, 'amount_cents', e.amount_cents)::jsonb);
  perform public._notify_trip(e.trip_id, v_uid, 'expense_deleted', 'Expense deleted',
    e.description || ' (' || public._fmt_money(e.amount_cents, e.currency) || ') was deleted', '/trips/' || e.trip_id || '/expenses');
end $$;

-- ---------------------------------------------------------------------------
-- Payments
-- A payment only counts toward balances once it is VERIFIED by the person who received the money.
-- Clicking "I paid" never settles a debt on its own. No in-app card processing is connected yet;
-- money moves outside the app (cash, bank transfer, PayPal, Venmo...) and the recipient confirms it.
-- ---------------------------------------------------------------------------
create or replace function public.record_offline_payment(
  p_trip uuid, p_to_member uuid, p_amount_cents bigint, p_expense_id uuid default null,
  p_note text default null, p_client_request_id uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_from uuid; v_id uuid; v_from_name text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  if p_client_request_id is not null then
    select id into v_id from public.payments where client_request_id = p_client_request_id;
    if v_id is not null then return v_id; end if;
  end if;
  v_from := public.my_member_id(p_trip);
  if not exists (select 1 from public.trip_members where id = p_to_member and trip_id = p_trip and status = 'active') then
    raise exception 'Recipient is not a member of this trip';
  end if;
  if p_expense_id is not null and not exists (select 1 from public.expenses where id = p_expense_id and trip_id = p_trip) then
    raise exception 'Expense not found in this trip';
  end if;
  insert into public.payments(trip_id, from_member_id, to_member_id, amount_cents, currency, expense_id, method, status, note, client_request_id, created_by)
  values (p_trip, v_from, p_to_member, p_amount_cents, v_trip.currency, p_expense_id, 'offline', 'awaiting_confirmation',
          nullif(btrim(p_note), ''), p_client_request_id, v_uid)
  returning id into v_id;
  select display_name into v_from_name from public.trip_members where id = v_from;
  perform public._notify_member(p_to_member, 'payment_confirm', 'Confirm a payment',
    v_from_name || ' says they paid you ' || public._fmt_money(p_amount_cents, v_trip.currency) || '. Please confirm you received it.',
    '/trips/' || p_trip || '/payments');
  -- unclaimed recipients cannot confirm themselves, so organizers are asked instead
  if exists (select 1 from public.trip_members where id = p_to_member and user_id is null) then
    perform public._notify_organizers(p_trip, 'payment_confirm', 'Confirm a payment',
      v_from_name || ' recorded a payment to a member who has not joined yet. An organizer can confirm it.', '/trips/' || p_trip || '/payments');
  end if;
  perform public._log(p_trip, 'payment.recorded', 'payment', v_id, json_build_object('amount_cents', p_amount_cents)::jsonb);
  return v_id;
end $$;

-- The recipient records money they already received (e.g. cash). Their confirmation is the verification.
create or replace function public.record_received_payment(
  p_trip uuid, p_from_member uuid, p_amount_cents bigint, p_expense_id uuid default null,
  p_note text default null, p_client_request_id uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_to uuid; v_id uuid;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  if p_client_request_id is not null then
    select id into v_id from public.payments where client_request_id = p_client_request_id;
    if v_id is not null then return v_id; end if;
  end if;
  v_to := public.my_member_id(p_trip);
  if not exists (select 1 from public.trip_members where id = p_from_member and trip_id = p_trip and status = 'active') then
    raise exception 'Payer is not a member of this trip';
  end if;
  insert into public.payments(trip_id, from_member_id, to_member_id, amount_cents, currency, expense_id, method, status, note,
                              client_request_id, created_by, verified_at, verified_by)
  values (p_trip, p_from_member, v_to, p_amount_cents, v_trip.currency, p_expense_id, 'offline', 'succeeded', nullif(btrim(p_note), ''),
          p_client_request_id, v_uid, now(), v_uid::text)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.confirm_offline_payment(p_payment uuid, p_received boolean) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); p public.payments; v_to public.trip_members;
begin
  select * into p from public.payments where id = p_payment for update;
  if not found or p.method <> 'offline' or p.status <> 'awaiting_confirmation' then
    raise exception 'This payment is not waiting for confirmation';
  end if;
  select * into v_to from public.trip_members where id = p.to_member_id;
  if not (v_to.user_id = v_uid or (v_to.user_id is null and public.is_trip_organizer(p.trip_id))) then
    raise exception 'Only the person who received the money can confirm it' using errcode = '42501';
  end if;
  update public.payments set status = case when p_received then 'succeeded' else 'failed' end,
    verified_at = case when p_received then now() end, verified_by = case when p_received then v_uid::text end,
    updated_at = now()
  where id = p_payment;
end $$;

create or replace function public.cancel_payment(p_payment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); p public.payments;
begin
  select * into p from public.payments where id = p_payment for update;
  if not found or p.status not in ('pending','awaiting_confirmation') then raise exception 'This payment cannot be canceled'; end if;
  if p.created_by <> v_uid then raise exception 'Not allowed' using errcode = '42501'; end if;
  update public.payments set status = 'canceled', updated_at = now() where id = p_payment;
end $$;

-- Side effects whenever a payment becomes verified or fails
create or replace function public._on_payment_status() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_from text; v_to text; v_trip_name text;
begin
  if new.status is not distinct from coalesce(old.status, '') then return new; end if;
  select display_name into v_from from public.trip_members where id = new.from_member_id;
  select display_name into v_to from public.trip_members where id = new.to_member_id;
  select name into v_trip_name from public.trips where id = new.trip_id;

  if new.status = 'succeeded' then
    -- close open requests the payment covers
    update public.payment_requests set status = 'paid'
    where trip_id = new.trip_id and payer_member_id = new.from_member_id and requester_member_id = new.to_member_id
      and status = 'open' and amount_cents <= new.amount_cents;
    perform public._notify_member(new.to_member_id, 'payment_received', 'Payment received',
      v_from || ' paid you ' || public._fmt_money(new.amount_cents, new.currency) || ' (' || v_trip_name || ')', '/trips/' || new.trip_id || '/payments');
    perform public._notify_member(new.from_member_id, 'payment_verified', 'Payment verified',
      'Your payment of ' || public._fmt_money(new.amount_cents, new.currency) || ' to ' || v_to || ' is verified.', '/trips/' || new.trip_id || '/payments');
    insert into public.activity_logs(trip_id, actor_user_id, action, entity_type, entity_id, details)
    values (new.trip_id, auth.uid(), 'payment.verified', 'payment', new.id,
            json_build_object('amount_cents', new.amount_cents, 'method', new.method, 'verified_by', new.verified_by)::jsonb);
  elsif new.status = 'failed' then
    perform public._notify_member(new.from_member_id, 'payment_failed', 'Payment not confirmed',
      'Your payment of ' || public._fmt_money(new.amount_cents, new.currency) || ' to ' || v_to || ' was not confirmed.', '/trips/' || new.trip_id || '/payments');
  end if;
  return new;
end $$;

create trigger payments_status_change after insert or update of status on public.payments
  for each row execute function public._on_payment_status();

-- ---------------------------------------------------------------------------
-- Payment requests & reminders
-- ---------------------------------------------------------------------------
create or replace function public.create_payment_request(
  p_trip uuid, p_payer_member uuid, p_amount_cents bigint, p_expense_id uuid default null, p_message text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_trip public.trips; v_me uuid; v_id uuid; v_me_name text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  v_trip := public._assert_trip_active(p_trip);
  v_me := public.my_member_id(p_trip);
  if v_me = p_payer_member then raise exception 'You cannot request money from yourself'; end if;
  if not exists (select 1 from public.trip_members where id = p_payer_member and trip_id = p_trip and status = 'active') then
    raise exception 'That person is not a member of this trip';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then raise exception 'Amount must be greater than zero'; end if;
  if exists (select 1 from public.payment_requests where trip_id = p_trip and requester_member_id = v_me
             and payer_member_id = p_payer_member and status = 'open' and created_at > now() - interval '1 hour') then
    raise exception 'You already sent this person a request in the last hour';
  end if;
  insert into public.payment_requests(trip_id, requester_member_id, payer_member_id, amount_cents, expense_id, message, created_by)
  values (p_trip, v_me, p_payer_member, p_amount_cents, p_expense_id, nullif(btrim(p_message), ''), v_uid) returning id into v_id;
  select display_name into v_me_name from public.trip_members where id = v_me;
  perform public._notify_member(p_payer_member, 'payment_request', 'Payment request',
    v_me_name || ' requested ' || public._fmt_money(p_amount_cents, v_trip.currency) || coalesce(': ' || nullif(btrim(p_message), ''), ''),
    '/trips/' || p_trip || '/payments');
  perform public._log(p_trip, 'payment_request.created', 'payment_request', v_id, json_build_object('amount_cents', p_amount_cents)::jsonb);
  return v_id;
end $$;

create or replace function public.send_payment_reminder(p_request uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); r public.payment_requests; v_name text; v_cur text;
begin
  select * into r from public.payment_requests where id = p_request for update;
  if not found or r.status <> 'open' then raise exception 'This request is not open'; end if;
  if not (public.my_member_id(r.trip_id) = r.requester_member_id or public.is_trip_organizer(r.trip_id)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if r.last_reminded_at is not null and r.last_reminded_at > now() - interval '12 hours' then
    raise exception 'You can send one reminder every 12 hours';
  end if;
  update public.payment_requests set reminder_count = reminder_count + 1, last_reminded_at = now() where id = p_request;
  select display_name into v_name from public.trip_members where id = r.requester_member_id;
  select currency into v_cur from public.trips where id = r.trip_id;
  perform public._notify_member(r.payer_member_id, 'payment_reminder', 'Payment reminder',
    'Reminder: ' || v_name || ' is waiting for ' || public._fmt_money(r.amount_cents, v_cur), '/trips/' || r.trip_id || '/payments');
end $$;

create or replace function public.cancel_payment_request(p_request uuid) returns void
language plpgsql security definer set search_path = public as $$
declare r public.payment_requests;
begin
  perform public.assert_active_user();
  select * into r from public.payment_requests where id = p_request;
  if not found or r.status <> 'open' then raise exception 'This request is not open'; end if;
  if not (public.my_member_id(r.trip_id) = r.requester_member_id or public.is_trip_organizer(r.trip_id)) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update public.payment_requests set status = 'canceled' where id = p_request;
end $$;

-- ---------------------------------------------------------------------------
-- Notifications & errors
-- ---------------------------------------------------------------------------
create or replace function public.mark_all_notifications_read() returns void
language sql security definer set search_path = public as $$
  update public.notifications set read_at = now() where user_id = auth.uid() and read_at is null;
$$;

create or replace function public.log_client_error(p_source text, p_message text, p_details jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then return; end if;
  if (select count(*) from public.error_logs where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 30 then return; end if;
  insert into public.error_logs(source, message, details, user_id)
  values (left(coalesce(p_source, 'client'), 100), left(coalesce(p_message, ''), 2000), coalesce(p_details, '{}'::jsonb), auth.uid());
end $$;

-- ===== 20261209000004_admin_realtime_grants.sql =====
-- Admin functions (every one re-checks is_admin() on the server), realtime, and grants.

create or replace function public._assert_admin() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Administrator access required' using errcode = '42501'; end if;
end $$;

create or replace function public.admin_stats() returns json
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._assert_admin();
  return json_build_object(
    'registered_users', (select count(*) from public.profiles where not is_anonymous),
    'guest_sessions', (select count(*) from public.profiles where is_anonymous),
    'suspended_users', (select count(*) from public.profiles where suspended_at is not null),
    'total_trips', (select count(*) from public.trips),
    'active_trips', (select count(*) from public.trips where status = 'active'),
    'pending_trips', (select count(*) from public.trips where status = 'pending_approval'),
    'total_expenses', (select count(*) from public.expenses where deleted_at is null),
    'expense_volume_by_currency', coalesce((select json_object_agg(currency, total) from
        (select currency, sum(amount_cents) total from public.expenses where deleted_at is null group by currency) x), '{}'::json),
    'payment_volume_by_currency', coalesce((select json_object_agg(currency, total) from
        (select currency, sum(amount_cents) total from public.payments where status = 'succeeded' group by currency) x), '{}'::json),
    'payments_awaiting_confirmation', (select count(*) from public.payments where status = 'awaiting_confirmation'),
    'failed_payments_30d', (select count(*) from public.payments where status = 'failed' and updated_at > now() - interval '30 days'),
    'premium_members', (select count(distinct user_id) from public.subscriptions where status in ('active','manual') and plan_id <> 'free'
        and (current_period_end is null or current_period_end > now())),
    -- Revenue only counts subscriptions billed by a payment provider. None is connected yet, so this is 0 until one is.
    'subscription_revenue_monthly_cents', coalesce((select sum(case when p.billing_interval = 'year' then p.price_cents / 12 else p.price_cents end)
        from public.subscriptions s join public.plans p on p.id = s.plan_id
        where s.status = 'active' and s.provider <> 'manual'), 0),
    'errors_24h', (select count(*) from public.error_logs where created_at > now() - interval '1 day'),
    'ai_requests_24h', (select count(*) from public.ai_usage where created_at > now() - interval '1 day'),
    'unread_admin_notifications', (select count(*) from public.admin_notifications where read_at is null)
  );
end $$;

create or replace function public.admin_decide_trip(p_trip uuid, p_approve boolean) returns void
language plpgsql security definer set search_path = public as $$
declare t public.trips;
begin
  perform public._assert_admin();
  select * into t from public.trips where id = p_trip for update;
  if not found or t.status <> 'pending_approval' then raise exception 'Trip is not waiting for approval'; end if;
  update public.trips set status = case when p_approve then 'active' else 'rejected' end, updated_at = now() where id = p_trip;
  perform public._notify_organizers(p_trip, case when p_approve then 'trip_approved' else 'trip_rejected' end,
    case when p_approve then 'Trip approved' else 'Trip not approved' end,
    t.name || case when p_approve then ' is approved. Invite your group!' else ' was not approved.' end, '/trips/' || p_trip);
  perform public._log(p_trip, case when p_approve then 'admin.trip_approved' else 'admin.trip_rejected' end, 'trip', p_trip);
end $$;

create or replace function public.admin_list_users(p_search text default null, p_limit int default 50, p_offset int default 0)
returns table(id uuid, email text, display_name text, is_anonymous boolean, created_at timestamptz,
              suspended_at timestamptz, trip_count bigint, plan_id text, is_admin boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public._assert_admin();
  return query
  select p.id, p.email, p.display_name, p.is_anonymous, p.created_at, p.suspended_at,
    (select count(*) from public.trip_members m where m.user_id = p.id and m.status = 'active'),
    coalesce((select s.plan_id from public.subscriptions s where s.user_id = p.id and s.status in ('active','manual')
              and (s.current_period_end is null or s.current_period_end > now()) order by s.created_at desc limit 1), 'free'),
    exists(select 1 from public.admin_accounts a where a.user_id = p.id)
  from public.profiles p
  where p_search is null or p_search = '' or p.email ilike '%' || p_search || '%' or p.display_name ilike '%' || p_search || '%'
  order by p.created_at desc
  limit least(greatest(p_limit, 1), 200) offset greatest(p_offset, 0);
end $$;

create or replace function public.admin_set_user_suspended(p_user uuid, p_suspended boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  if p_user = auth.uid() then raise exception 'You cannot suspend yourself'; end if;
  update public.profiles set suspended_at = case when p_suspended then now() end, updated_at = now() where id = p_user;
  insert into public.activity_logs(actor_user_id, action, entity_type, entity_id)
  values (auth.uid(), case when p_suspended then 'admin.user_suspended' else 'admin.user_unsuspended' end, 'user', p_user);
end $$;

create or replace function public.admin_grant_plan(p_user uuid, p_plan text, p_until timestamptz default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  if not exists (select 1 from public.plans where id = p_plan) then raise exception 'Unknown plan'; end if;
  update public.subscriptions set status = 'canceled', updated_at = now() where user_id = p_user and status = 'manual';
  if p_plan <> 'free' then
    insert into public.subscriptions(user_id, plan_id, status, current_period_end) values (p_user, p_plan, 'manual', p_until);
  end if;
  insert into public.activity_logs(actor_user_id, action, entity_type, entity_id, details)
  values (auth.uid(), 'admin.plan_granted', 'user', p_user, json_build_object('plan', p_plan, 'until', p_until)::jsonb);
end $$;

create or replace function public.admin_set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  if p_key not in ('require_trip_approval','max_trips_per_day') then raise exception 'Unknown setting'; end if;
  insert into public.app_settings(key, value, updated_at) values (p_key, p_value, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

create or replace function public.admin_upsert_plan(
  p_id text, p_name text, p_description text, p_price_cents int, p_currency text, p_interval text,
  p_features jsonb, p_active boolean, p_sort_order int)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  if p_id = 'free' and p_price_cents <> 0 then raise exception 'The free plan must cost 0'; end if;
  insert into public.plans(id, name, description, price_cents, currency, billing_interval, features, active, sort_order, updated_at)
  values (p_id, p_name, coalesce(p_description, ''), p_price_cents, lower(p_currency), p_interval,
          coalesce(p_features, '{}'::jsonb), p_active, p_sort_order, now())
  on conflict (id) do update set name = excluded.name, description = excluded.description, price_cents = excluded.price_cents,
    currency = excluded.currency, billing_interval = excluded.billing_interval,
    features = excluded.features, active = excluded.active, sort_order = excluded.sort_order, updated_at = now();
end $$;

create or replace function public.admin_mark_notifications_read() returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  update public.admin_notifications set read_at = now() where read_at is null;
end $$;

-- ---------------------------------------------------------------------------
-- Realtime: clients subscribe to these tables; RLS decides which rows each user receives.
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.trips, public.trip_members, public.join_requests, public.expenses,
      public.expense_payers, public.expense_participants, public.payments,
      public.payment_requests, public.notifications;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- Function grants. Supabase grants EXECUTE on new functions to anon/authenticated by default,
-- so revoke everything and grant back only the public RPC surface.
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function
  public.is_admin(), public.is_trip_member(uuid), public.is_trip_organizer(uuid), public.my_member_id(uuid), public.my_plan(),
  public.create_trip(text, text, date, date, text, text[], text, bigint, text, boolean),
  public.update_trip(uuid, text, text, date, date, bigint, text, boolean),
  public.regenerate_invite_code(uuid), public.set_trip_archived(uuid, boolean),
  public.lookup_trip_by_code(text), public.request_to_join(text, text, uuid), public.decide_join_request(uuid, boolean),
  public.create_invitation(uuid, integer, integer), public.revoke_invitation(uuid),
  public.preview_invitation(text), public.accept_invitation(text, text, uuid),
  public.add_member(uuid, text), public.rename_member(uuid, text), public.set_member_role(uuid, text), public.remove_member(uuid),
  public.save_expense(uuid, uuid, text, bigint, text, date, text, text, jsonb, jsonb, uuid), public.delete_expense(uuid),
  public.record_offline_payment(uuid, uuid, bigint, uuid, text, uuid),
  public.record_received_payment(uuid, uuid, bigint, uuid, text, uuid),
  public.confirm_offline_payment(uuid, boolean), public.cancel_payment(uuid),
  public.create_payment_request(uuid, uuid, bigint, uuid, text), public.send_payment_reminder(uuid), public.cancel_payment_request(uuid),
  public.mark_all_notifications_read(), public.log_client_error(text, text, jsonb),
  public.admin_stats(), public.admin_decide_trip(uuid, boolean), public.admin_list_users(text, int, int),
  public.admin_set_user_suspended(uuid, boolean), public.admin_grant_plan(uuid, text, timestamptz),
  public.admin_set_setting(text, jsonb),
  public.admin_upsert_plan(text, text, text, int, text, text, jsonb, boolean, int),
  public.admin_mark_notifications_read()
to authenticated;

-- Internal helpers used inside RLS / functions must remain callable by the roles that evaluate them
grant execute on function public.assert_active_user() to authenticated;
grant execute on all functions in schema public to service_role;

-- ===== 20261209000005_storage.sql =====
-- Public bucket for trip cover photos. Users can only upload into a folder named after their own user id.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-covers', 'trip-covers', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "cover upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-covers' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "cover delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'trip-covers' and (storage.foldername(name))[1] = auth.uid()::text);

-- ===== 20261209000006_contact.sql =====
-- Contact / support messages from the website, visible only to administrators.
create table public.contact_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  name text not null check (char_length(name) between 1 and 100),
  email text not null check (char_length(email) between 3 and 200 and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  message text not null check (char_length(message) between 1 and 5000),
  handled_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.contact_messages enable row level security;
revoke all on public.contact_messages from anon, authenticated;
grant select on public.contact_messages to authenticated;
create policy contact_admin_select on public.contact_messages for select to authenticated using (public.is_admin());

create or replace function public.submit_contact_message(p_name text, p_email text, p_message text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Please try again'; end if;
  if (select count(*) from public.contact_messages where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'You have sent several messages recently. Please wait a bit.';
  end if;
  insert into public.contact_messages(user_id, name, email, message) values (auth.uid(), btrim(p_name), btrim(p_email), btrim(p_message));
  insert into public.admin_notifications(type, title, body, link) values ('contact', 'New contact message', left(btrim(p_name) || ': ' || btrim(p_message), 200), '/admin');
end $$;

create or replace function public.admin_mark_contact_handled(p_id uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform public._assert_admin();
  update public.contact_messages set handled_at = now() where id = p_id;
end $$;

revoke execute on function public.submit_contact_message(text, text, text), public.admin_mark_contact_handled(uuid) from public, anon;
grant execute on function public.submit_contact_message(text, text, text), public.admin_mark_contact_handled(uuid) to authenticated;
grant execute on function public.submit_contact_message(text, text, text), public.admin_mark_contact_handled(uuid) to service_role;

-- ===== 20261210000007_stay_ideas.sql =====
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

-- ===== 20261211000008_trip_tools.sql =====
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

-- ===== 20261211000009_receipts_storage.sql =====
-- Private bucket for receipt photos. Files live at receipts/<trip id>/<expense id>/<file>.
-- Only members of that trip can upload, view or delete them; links are short-lived signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('receipts', 'receipts', false, 8388608, array['image/jpeg','image/png','image/webp','image/heic','image/heif'])
on conflict (id) do nothing;

drop policy if exists "receipts read trip members" on storage.objects;
create policy "receipts read trip members" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and public.can_access_receipt_folder((storage.foldername(name))[1]));

drop policy if exists "receipts upload trip members" on storage.objects;
create policy "receipts upload trip members" on storage.objects for insert to authenticated
  with check (bucket_id = 'receipts' and public.can_access_receipt_folder((storage.foldername(name))[1]));

drop policy if exists "receipts delete trip members" on storage.objects;
-- Delete: your own uploads, or files no longer attached to an expense (detaching has its own permission check).
create policy "receipts delete trip members" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and public.can_access_receipt_folder((storage.foldername(name))[1])
         and (owner = auth.uid() or not exists (select 1 from public.expenses e where e.receipt_path = storage.objects.name)));

-- ===== 20261212000010_money_photos_map.sql =====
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

-- ===== 20261212000011_photos_storage.sql =====
-- Private bucket for the shared trip photo album. Files live at trip-photos/<trip id>/<file>.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-photos', 'trip-photos', false, 10485760, array['image/jpeg','image/png','image/webp','image/heic','image/heif','image/gif'])
on conflict (id) do nothing;

drop policy if exists "trip photos read members" on storage.objects;
create policy "trip photos read members" on storage.objects for select to authenticated
  using (bucket_id = 'trip-photos' and public.can_access_trip_folder((storage.foldername(name))[1]));

drop policy if exists "trip photos upload members" on storage.objects;
create policy "trip photos upload members" on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-photos' and public.can_access_trip_folder((storage.foldername(name))[1]));

drop policy if exists "trip photos delete members" on storage.objects;
-- Delete: your own uploads, or files no longer listed in the album (the row is removed first, with its own permission check).
create policy "trip photos delete members" on storage.objects for delete to authenticated
  using (bucket_id = 'trip-photos' and public.can_access_trip_folder((storage.foldername(name))[1])
         and (owner = auth.uid() or not exists (select 1 from public.trip_photos p where p.path = storage.objects.name)));

-- ===== 20261212000012_notes_comments.sql =====
-- Trip notes (shared info board: flight numbers, addresses, door codes, Wi-Fi) and comments on expenses.

create table if not exists public.trip_notes (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 120),
  body text not null default '' check (char_length(body) <= 4000),
  pinned boolean not null default false,
  created_by_member uuid not null references public.trip_members(id),
  updated_by_member uuid references public.trip_members(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists trip_notes_trip_idx on public.trip_notes(trip_id);

create or replace function public.save_trip_note(p_trip uuid, p_note uuid, p_title text, p_body text, p_pinned boolean)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_me uuid; v_id uuid; v_name text;
begin
  if not public.is_trip_member(p_trip) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(p_trip);
  if nullif(btrim(p_title), '') is null then raise exception 'Give the note a title'; end if;
  if char_length(coalesce(p_body, '')) > 4000 then raise exception 'Notes can be up to 4,000 characters'; end if;
  v_me := public.my_member_id(p_trip);
  if p_note is null then
    if (select count(*) from public.trip_notes where trip_id = p_trip) >= 200 then raise exception 'This trip has the maximum of 200 notes'; end if;
    insert into public.trip_notes(trip_id, title, body, pinned, created_by_member)
    values (p_trip, btrim(p_title), coalesce(p_body, ''), coalesce(p_pinned, false), v_me) returning id into v_id;
    select display_name into v_name from public.trip_members where id = v_me;
    perform public._log(p_trip, 'note.added', 'trip_note', v_id, jsonb_build_object('title', btrim(p_title)));
    perform public._notify_trip(p_trip, v_uid, 'note_added', 'New trip note', v_name || ' added: ' || btrim(p_title), '/trips/' || p_trip || '/plan?section=notes');
  else
    update public.trip_notes set title = btrim(p_title), body = coalesce(p_body, ''), pinned = coalesce(p_pinned, false),
      updated_by_member = v_me, updated_at = now()
    where id = p_note and trip_id = p_trip returning id into v_id;
    if v_id is null then raise exception 'Note not found'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.delete_trip_note(p_note uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_n public.trip_notes;
begin
  select * into v_n from public.trip_notes where id = p_note;
  if not found or not public.is_trip_member(v_n.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_n.trip_id);
  if v_n.created_by_member <> public.my_member_id(v_n.trip_id) and not public.is_trip_organizer(v_n.trip_id) then
    raise exception 'Only the person who wrote it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.trip_notes where id = p_note;
end $$;

create table if not exists public.expense_comments (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips(id) on delete cascade,
  expense_id uuid not null references public.expenses(id) on delete cascade,
  member_id uuid not null references public.trip_members(id),
  body text not null check (char_length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists expense_comments_expense_idx on public.expense_comments(expense_id);
create index if not exists expense_comments_trip_idx on public.expense_comments(trip_id);

create or replace function public.add_expense_comment(p_expense uuid, p_body text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_e public.expenses; v_me uuid; v_id uuid; v_name text; r record;
begin
  select * into v_e from public.expenses where id = p_expense and deleted_at is null;
  if not found or not public.is_trip_member(v_e.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  perform public._assert_trip_active(v_e.trip_id);
  if nullif(btrim(p_body), '') is null then raise exception 'Write a comment first'; end if;
  if char_length(btrim(p_body)) > 1000 then raise exception 'Comments can be up to 1,000 characters'; end if;
  if (select count(*) from public.expense_comments where expense_id = p_expense) >= 200 then raise exception 'This expense has too many comments'; end if;
  v_me := public.my_member_id(v_e.trip_id);
  insert into public.expense_comments(trip_id, expense_id, member_id, body) values (v_e.trip_id, p_expense, v_me, btrim(p_body)) returning id into v_id;
  select display_name into v_name from public.trip_members where id = v_me;
  -- Tell the people involved in this expense (payers, people in the split, whoever added it), not the whole trip.
  for r in
    select distinct m.user_id from public.trip_members m
    where m.trip_id = v_e.trip_id and m.status = 'active' and m.user_id is not null and m.user_id <> v_uid
      and (m.user_id = v_e.created_by
           or m.id in (select member_id from public.expense_payers where expense_id = p_expense)
           or m.id in (select member_id from public.expense_participants where expense_id = p_expense))
  loop
    insert into public.notifications(user_id, trip_id, type, title, body, link)
    values (r.user_id, v_e.trip_id, 'expense_comment', 'Comment on ' || v_e.description, v_name || ': ' || left(btrim(p_body), 140), '/trips/' || v_e.trip_id || '/expenses');
  end loop;
  return v_id;
end $$;

create or replace function public.delete_expense_comment(p_comment uuid) returns void
language plpgsql security definer set search_path = public as $$
declare v_uid uuid := public.assert_active_user(); v_c public.expense_comments;
begin
  select * into v_c from public.expense_comments where id = p_comment;
  if not found or not public.is_trip_member(v_c.trip_id) then raise exception 'Not allowed' using errcode = '42501'; end if;
  if v_c.member_id <> public.my_member_id(v_c.trip_id) and not public.is_trip_organizer(v_c.trip_id) then
    raise exception 'Only the person who wrote it or an organizer can delete it' using errcode = '42501';
  end if;
  delete from public.expense_comments where id = p_comment;
end $$;

alter table public.trip_notes enable row level security;
alter table public.expense_comments enable row level security;
revoke all on public.trip_notes, public.expense_comments from anon, authenticated;
grant select on public.trip_notes, public.expense_comments to authenticated;
drop policy if exists trip_notes_select on public.trip_notes;
create policy trip_notes_select on public.trip_notes for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());
drop policy if exists expense_comments_select on public.expense_comments;
create policy expense_comments_select on public.expense_comments for select to authenticated using (public.is_trip_member(trip_id) or public.is_admin());

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['trip_notes','expense_comments'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

revoke execute on function
  public.save_trip_note(uuid, uuid, text, text, boolean), public.delete_trip_note(uuid),
  public.add_expense_comment(uuid, text), public.delete_expense_comment(uuid)
from public, anon;
grant execute on function
  public.save_trip_note(uuid, uuid, text, text, boolean), public.delete_trip_note(uuid),
  public.add_expense_comment(uuid, text), public.delete_expense_comment(uuid)
to authenticated;
