begin;
drop trigger kaizen_records_check_version on public.kaizen_records;
drop function public.kaizen_check_record_version();
alter table public.kaizen_records drop column expected_version;
notify pgrst, 'reload schema';
commit;
