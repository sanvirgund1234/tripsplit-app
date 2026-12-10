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
