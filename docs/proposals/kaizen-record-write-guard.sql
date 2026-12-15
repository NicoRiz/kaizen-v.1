-- Optional maintenance change. Apply separately after upgrading all writers.
begin;

alter table public.kaizen_records add column expected_version integer;

create function public.kaizen_check_record_version()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if row(new.user_id, new.collection, new.id, new.created_at)
       is distinct from row(old.user_id, old.collection, old.id, old.created_at) then
      raise sqlstate 'PT409' using message = 'Identità immutabile del record Kaizen';
    end if;
    if new.expected_version is distinct from old.version or new.version <= old.version then
      raise sqlstate 'PT409' using message = 'Versione Kaizen in conflitto',
        hint = 'Aggiornare Kaizen e rileggere il record prima di riprovare.';
    end if;
  elsif new.version < 1 then
    raise sqlstate 'PT409' using message = 'La versione iniziale Kaizen deve essere positiva';
  end if;
  -- A later update must submit its own expected version.
  new.expected_version = null;
  return new;
end;
$$;

create trigger kaizen_records_check_version
  before insert or update on public.kaizen_records
  for each row execute function public.kaizen_check_record_version();

notify pgrst, 'reload schema';
commit;
