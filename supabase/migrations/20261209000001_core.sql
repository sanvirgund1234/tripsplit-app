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
