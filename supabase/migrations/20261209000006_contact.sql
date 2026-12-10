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
