-- Proposal only. Apply after kaizen-record-write-guard.sql, including in labs.
begin;

-- Fail before adding any access surface if the CAS trigger is absent/disabled.
do $$
begin
  if not exists (
    select from pg_catalog.pg_trigger
    where tgrelid = 'public.kaizen_records'::regclass
      and tgname = 'kaizen_records_check_version' and tgenabled in ('O', 'A')
  ) then
    raise exception 'Applicare prima la barriera CAS di Kaizen';
  end if;
end;
$$;

create schema kaizen_access;
revoke all on schema kaizen_access from public;
grant usage on schema kaizen_access to authenticated;

-- Enrollment pairs a dedicated Auth identity with one owner. Only the owner's
-- own session can activate/revoke the pre-enrolled pair via the Data API.
create table public.kaizen_doc_access (
  doc_id uuid primary key references auth.users(id) on delete cascade,
  owner_id uuid references auth.users(id) on delete set null,
  enabled boolean not null default false,
  check (doc_id <> owner_id)
);
alter table public.kaizen_doc_access enable row level security;
revoke all on public.kaizen_doc_access from public, anon, authenticated;
grant select, update (enabled) on public.kaizen_doc_access to authenticated;

create policy kaizen_doc_access_read on public.kaizen_doc_access
  for select to authenticated using ((select auth.uid()) in (doc_id, owner_id));
create policy kaizen_doc_access_owner_update on public.kaizen_doc_access
  for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create function kaizen_access.is_doc() returns boolean
language sql stable set search_path = '' as $$
  select exists (
    select from public.kaizen_doc_access where doc_id = (select auth.uid())
  );
$$;
revoke all on function kaizen_access.is_doc() from public, anon, authenticated;
grant execute on function kaizen_access.is_doc() to authenticated;

create function kaizen_access.reject_doc_grant() returns trigger
language plpgsql set search_path = '' as $$
begin
  if kaizen_access.is_doc() then
    raise insufficient_privilege using message = 'Un account Doc non gestisce deleghe';
  end if;
  return new;
end;
$$;
revoke all on function kaizen_access.reject_doc_grant() from public, anon, authenticated;
create trigger kaizen_doc_access_owner_only before update of enabled on public.kaizen_doc_access
  for each row execute function kaizen_access.reject_doc_grant();

-- Ordinary owners retain the existing policies. The dedicated account uses
-- only the scoped API below, also after revocation.
create policy kaizen_doc_records_api_only on public.kaizen_records as restrictive
  for all to authenticated using (not (select kaizen_access.is_doc()));
create policy kaizen_doc_no_sync on public.kaizen_sync_state as restrictive
  for all to authenticated using (not (select kaizen_access.is_doc()));
create policy kaizen_doc_no_archive_storage on storage.objects as restrictive
  for all to authenticated
  using (bucket_id <> 'archive-attachments' or not (select kaizen_access.is_doc()));

create function kaizen_access.writable(p_collection text, p_data jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select case p_collection
    when 'sectionNotes' then (p_data->'section' = '"oneiros"'::jsonb) is true
    else p_collection in (
      'inboxItems', 'nextActions', 'calendarItems', 'projects',
      'projectActions', 'habits', 'archiveItems'
    )
  end;
$$;
revoke all on function kaizen_access.writable(text, jsonb) from public, anon, authenticated;

create function kaizen_access.read_records(
  p_owner uuid, p_collection text, p_id text, p_after text, p_limit integer
) returns setof public.kaizen_records
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (
    select from public.kaizen_doc_access
    where doc_id = (select auth.uid()) and owner_id = p_owner and enabled
  ) then
    raise insufficient_privilege using message = 'Delega Kaizen assente o revocata';
  end if;
  return query select r.* from public.kaizen_records r
    where r.user_id = p_owner
      and r.collection = p_collection
      and (p_id is null or r.id = p_id)
      and (p_after is null or r.id > p_after)
      and (
        kaizen_access.writable(r.collection, r.data)
        or r.collection in ('notes', 'journalAnalyses', 'habitLogs', 'areas')
        or (r.collection = 'sectionNotes' and r.data->'section' = '"journal"'::jsonb)
      )
    order by r.id limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;

create function kaizen_access.write_record(
  p_owner uuid, p_collection text, p_id text, p_expected_version integer,
  p_operation text, p_data jsonb
) returns integer
language plpgsql security definer set search_path = '' as $$
declare
  previous public.kaizen_records;
  creating boolean := p_expected_version = 0;
  stamp timestamptz := statement_timestamp();
  next_data jsonb;
  tombstone timestamptz;
  written_version integer;
begin
  -- Revocation waits for any already authorized write in flight to commit/abort.
  perform 1 from public.kaizen_doc_access
    where doc_id = (select auth.uid()) and owner_id = p_owner and enabled
    for share;
  if not found then
    raise insufficient_privilege using message = 'Delega Kaizen assente o revocata';
  end if;
  if p_expected_version is null or p_expected_version < 0
     or nullif(btrim(p_id), '') is null or nullif(p_collection, '') is null
     or p_operation is null or p_operation not in ('put', 'complete', 'delete')
     or (creating and p_operation <> 'put')
     or (p_operation <> 'put' and p_data is not null) then
    raise invalid_parameter_value using message = 'Operazione Kaizen non valida';
  end if;

  if p_collection <> 'sectionNotes' and not kaizen_access.writable(p_collection, '{}'::jsonb) then
    raise insufficient_privilege using message = 'Collezione Kaizen in sola lettura o fuori scope';
  end if;
  if not creating then
    select r.* into previous from public.kaizen_records r
      where r.user_id = p_owner and r.collection = p_collection and r.id = p_id
        and kaizen_access.writable(r.collection, r.data)
      for update;
    if not found or previous.version <> p_expected_version or previous.deleted_at is not null then
      raise sqlstate 'PT409' using message = 'Versione Kaizen in conflitto: rileggere';
    end if;
  end if;

  next_data := previous.data;
  if p_operation = 'put' then
    if jsonb_typeof(p_data) is distinct from 'object'
       or p_data->'id' is distinct from to_jsonb(p_id) then
      raise invalid_parameter_value using message = 'Payload Kaizen o ID non valido';
    end if;
    if not kaizen_access.writable(p_collection, p_data) then
      raise insufficient_privilege using message = 'Collezione Kaizen in sola lettura o fuori scope';
    end if;
    if p_collection = 'archiveItems' and (
      (creating and coalesce(p_data->'attachments', '[]') not in ('[]', 'null'))
      or (not creating and p_data->'attachments' is distinct from previous.data->'attachments')
    ) then
      raise insufficient_privilege using message = 'Gli allegati si gestiscono come proprietario';
    end if;
    if p_collection = 'projects' and (
      (creating and coalesce(p_data->'currentValue', '0') not in ('0', 'null'))
      or (not creating and p_data->'currentValue' is distinct from previous.data->'currentValue')
    ) then
      raise insufficient_privilege using message = 'Avanzamento del progetto in sola lettura';
    end if;
    if p_collection = 'habits' and not creating and (
      p_data->'type' is distinct from previous.data->'type'
      or p_data->'projectId' is distinct from previous.data->'projectId'
      or p_data->'updateProjectProgress' is distinct from previous.data->'updateProjectProgress'
    ) and exists (
      select from public.kaizen_records
      where user_id = p_owner and collection = 'habitLogs' and deleted_at is null
        and data->>'habitId' = p_id
    ) then
      raise sqlstate 'PT409' using message = 'Abitudine con registrazioni: usare l’app come proprietario';
    end if;
    if p_data->'version' is distinct from previous.data->'version'
       or p_data->'conflictOf' is distinct from previous.data->'conflictOf'
       or p_data->'conflictPreservedAt' is distinct from previous.data->'conflictPreservedAt' then
      raise insufficient_privilege using message = 'Metadati di sincronizzazione protetti';
    end if;
    if p_collection in ('nextActions', 'projectActions') and (
      (creating and (coalesce(p_data->'completed', 'false') <> 'false'
        or coalesce(p_data->'completedAt', 'null') <> 'null'))
      or (not creating and (
        p_data->'completed' is distinct from previous.data->'completed'
        or p_data->'completedAt' is distinct from previous.data->'completedAt'
      ))
    ) then
      raise invalid_parameter_value using message = 'Usare complete per completare un’azione';
    end if;
    next_data := p_data;
  elsif p_operation = 'complete' then
    if p_collection not in ('nextActions', 'projectActions') then
      raise invalid_parameter_value using message = 'Completamento riservato alle azioni';
    end if;
    if next_data->'completed' = 'true' then
      return previous.version;
    end if;
    next_data := next_data || jsonb_build_object('completed', true, 'completedAt', stamp);
  elsif p_collection = 'projectActions' then
    -- The Next Actions UI removes a promoted action from the list and retains
    -- the underlying project action.
    next_data := next_data || '{"showInNextActions":false}'::jsonb;
  else
    if (p_collection = 'nextActions' and exists (
      select from public.kaizen_records
      where user_id = p_owner and collection = 'somedayMaybe' and deleted_at is null
        and data->>'sourceCollection' = 'nextActions' and data->>'sourceTaskId' = p_id
    )) or (p_collection = 'projects' and exists (
      select from public.kaizen_records
      where user_id = p_owner and collection = 'projectActions' and deleted_at is null
        and data->>'projectId' = p_id
    )) then
      raise sqlstate 'PT409' using message = 'Operazione collegata: usare l’app come proprietario';
    end if;
    tombstone := stamp;
    if p_collection = 'nextActions' then
      update public.kaizen_records
        set data = data || jsonb_build_object(
              'sourceCollection', null, 'sourceTaskId', null, 'sourceProjectId', null, 'updatedAt', stamp
            ),
            expected_version = version, version = version + 1
        where user_id = p_owner and collection = 'calendarItems' and deleted_at is null
          and data->>'sourceCollection' = 'nextActions' and data->>'sourceTaskId' = p_id;
    end if;
  end if;

  if creating then
    insert into public.kaizen_records (user_id, collection, id, data, version)
      values (p_owner, p_collection, p_id,
        next_data || jsonb_build_object('createdAt', stamp, 'updatedAt', stamp), 1)
      on conflict (user_id, collection, id) do nothing
      returning version into written_version;
  else
    update public.kaizen_records
      set data = case when tombstone is null then
          (next_data - 'createdAt') || jsonb_build_object('updatedAt', stamp)
            || case when previous.data ? 'createdAt'
                    then jsonb_build_object('createdAt', previous.data->'createdAt')
                    else '{}'::jsonb end
          else previous.data end,
          deleted_at = tombstone, expected_version = p_expected_version, version = version + 1
      where user_id = p_owner and collection = p_collection and id = p_id
        and version = p_expected_version
      returning version into written_version;
  end if;
  if written_version is null then
    raise sqlstate 'PT409' using message = 'Versione Kaizen in conflitto: rileggere';
  end if;
  return written_version;
end;
$$;

-- The privileged implementation lives outside PostgREST's exposed schema.
create function public.kaizen_doc_read(
  p_owner uuid, p_collection text, p_id text default null,
  p_after text default null, p_limit integer default 50
) returns table (
  user_id uuid, collection text, id text, data jsonb, created_at timestamptz,
  updated_at timestamptz, deleted_at timestamptz, version integer
)
language sql stable set search_path = '' as $$
  select r.user_id, r.collection, r.id, r.data, r.created_at, r.updated_at, r.deleted_at, r.version
  from kaizen_access.read_records(p_owner, p_collection, p_id, p_after, p_limit) r;
$$;

create function public.kaizen_doc_write(
  p_owner uuid, p_collection text, p_id text, p_expected_version integer,
  p_operation text, p_data jsonb default null
) returns integer
language sql set search_path = '' as $$
  select kaizen_access.write_record(p_owner, p_collection, p_id, p_expected_version, p_operation, p_data);
$$;

revoke all on function kaizen_access.read_records(uuid, text, text, text, integer),
  kaizen_access.write_record(uuid, text, text, integer, text, jsonb),
  public.kaizen_doc_read(uuid, text, text, text, integer),
  public.kaizen_doc_write(uuid, text, text, integer, text, jsonb)
  from public, anon, authenticated;
grant execute on function kaizen_access.read_records(uuid, text, text, text, integer),
  kaizen_access.write_record(uuid, text, text, integer, text, jsonb),
  public.kaizen_doc_read(uuid, text, text, text, integer),
  public.kaizen_doc_write(uuid, text, text, integer, text, jsonb)
  to authenticated;

notify pgrst, 'reload schema';
commit;
