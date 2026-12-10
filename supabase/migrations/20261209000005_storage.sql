-- Public bucket for trip cover photos. Users can only upload into a folder named after their own user id.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('trip-covers', 'trip-covers', true, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;

create policy "cover upload own folder" on storage.objects for insert to authenticated
  with check (bucket_id = 'trip-covers' and (storage.foldername(name))[1] = auth.uid()::text);

create policy "cover delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'trip-covers' and (storage.foldername(name))[1] = auth.uid()::text);
