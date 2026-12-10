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
