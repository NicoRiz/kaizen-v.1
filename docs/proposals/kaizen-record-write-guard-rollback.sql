begin;
do $$
begin
  if to_regprocedure('public.kaizen_doc_write(uuid,text,text,integer,text,jsonb)') is not null then
    raise exception 'Rimuovere prima l’API delegata Kaizen';
  end if;
end;
$$;
drop trigger kaizen_records_check_version on public.kaizen_records;
drop function public.kaizen_check_record_version();
alter table public.kaizen_records drop column expected_version;
notify pgrst, 'reload schema';
commit;
