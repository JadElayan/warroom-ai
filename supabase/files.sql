-- Set warroom_storage in the dedicated Auth user's raw_app_meta_data only.
insert into storage.buckets (id,name,public,file_size_limit)
values ('warroom-files','warroom-files',false,2097152)
on conflict (id) do update set public=false,file_size_limit=2097152;

drop policy if exists warroom_file_host on storage.objects;
create policy warroom_file_host on storage.objects for all to authenticated
using (bucket_id='warroom-files' and auth.jwt()->'app_metadata'->>'warroom_storage'='true')
with check (bucket_id='warroom-files' and auth.jwt()->'app_metadata'->>'warroom_storage'='true');
