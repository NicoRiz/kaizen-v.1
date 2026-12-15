-- Disable the scoped API first, then roll back the CAS barrier if authorized.
begin;
drop function public.kaizen_doc_write(uuid, text, text, integer, text, jsonb);
drop function public.kaizen_doc_read(uuid, text, text, text, integer);
drop function kaizen_access.write_record(uuid, text, text, integer, text, jsonb);
drop function kaizen_access.read_records(uuid, text, text, text, integer);
drop function kaizen_access.writable(text, jsonb);
drop policy kaizen_doc_no_archive_storage on storage.objects;
drop policy kaizen_doc_no_sync on public.kaizen_sync_state;
drop policy kaizen_doc_records_api_only on public.kaizen_records;
drop table public.kaizen_doc_access;
drop function kaizen_access.reject_doc_grant();
drop function kaizen_access.is_doc();
drop schema kaizen_access;
notify pgrst, 'reload schema';
commit;
