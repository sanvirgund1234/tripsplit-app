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
