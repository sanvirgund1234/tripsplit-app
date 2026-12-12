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
