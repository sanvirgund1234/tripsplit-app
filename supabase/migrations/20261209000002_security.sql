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
