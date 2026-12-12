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
