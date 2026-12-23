-- Source points to the lab. Production uses only the assembled release. No change to kaizen_records or to its RLS/version policy.
begin;
create schema kaizen_fcm;
revoke all on schema kaizen_fcm from public, anon, authenticated;
-- Supabase pins the stateless HTTP client to extensions. Before installation
-- verify the Data API rejects extensions, net and kaizen_fcm (PGRST106).
-- All permits and application routines stay private. No pg_net handoff.
create extension http with schema extensions;
do $http_guard$
declare f record;
begin
  if not exists(select from pg_extension where extname='http' and extnamespace='extensions'::regnamespace)
    or exists(select from pg_roles where rolname in ('anon','authenticated') and
      (rolcanlogin or rolsuper or has_schema_privilege(rolname,'extensions','create')))
    then raise exception 'Unsafe HTTP environment'; end if;
  for f in
    select p.oid::regprocedure as signature,pg_get_userbyid(p.proowner) as owner,p.prosecdef
    from pg_proc p join pg_depend d on d.classid='pg_proc'::regclass and d.objid=p.oid
      and d.deptype='e' and d.refclassid='pg_extension'::regclass
    join pg_extension e on e.oid=d.refobjid where e.extname='http'
  loop
    if f.prosecdef then raise exception 'Unexpected privileged HTTP routine'; end if;
    -- Only an owner can withdraw the original PUBLIC grant. Hosted grants
    -- belong to supabase_admin. Never change other extensions or their schema.
    if f.owner=current_user then
      execute format('revoke execute on function %s from public,anon,authenticated',f.signature);
    end if;
  end loop;
end $http_guard$;
create table kaizen_fcm.preferences (
  owner uuid primary key,
  rules jsonb not null default '{}'
);
create table kaizen_fcm.devices (
  device uuid primary key,
  owner uuid not null,
  session_id uuid not null,
  token text unique,
  revoked_at timestamptz,
  check ((token is null) = (revoked_at is not null)),
  zone text not null,
  config jsonb not null,
  enrolled timestamptz not null default now(),
  attempted_at timestamptz,
  delivered jsonb not null default '{}',
  batch jsonb, delivery uuid, ticket uuid unique, receipt uuid unique, confirmed boolean default false, expires timestamptz
);
alter table kaizen_fcm.preferences enable row level security;
alter table kaizen_fcm.devices enable row level security;
revoke all on all tables in schema kaizen_fcm from public, anon, authenticated;

-- Initial import fills missing rules. Subsequent writes patch individual keys,
-- never replace the account with an out-of-date device snapshot.
create function public.kaizen_fcm_rules(p_patch jsonb, p_seed boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  k text; r jsonb; result jsonb;
begin
  if not exists(select from auth.sessions where id=(auth.jwt()->>'session_id')::uuid and user_id=uid
      and (not_after is null or not_after>now()))
    or jsonb_typeof(p_patch) is distinct from 'object' or length(p_patch::text)>65536
    then raise exception 'Invalid patch'; end if;
  for k,r in select * from jsonb_each(p_patch) loop
    if k !~ '^(calendarItems|habits|projectActions|nextActions):.{1,192}$'
      or jsonb_typeof(r) is distinct from 'object'
      or r - array['time','date','kind','paused','lead'] <> '{}'
      or (r ? 'paused' and jsonb_typeof(r->'paused') <> 'boolean')
      or (r ? 'lead' and jsonb_typeof(r->'lead') <> 'number')
      or coalesce(r->>'kind','') not in ('habit','action','deadline','event')
      or coalesce(r->>'paused','false') not in ('true','false')
      or coalesce(r->>'lead','0') not in ('0','10','30','60','1440')
      or coalesce(r->>'time','00:00') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(r->>'date','2000-01-01') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    then raise exception 'Invalid reminder'; end if;
    perform (r->>'date')::date;
  end loop;
  if p_patch='{}' then
    return coalesce((select rules from kaizen_fcm.preferences where owner=uid),'{}');
  end if;
  insert into kaizen_fcm.preferences as p(owner,rules) values(uid,p_patch)
    on conflict(owner) do update set rules=case when p_seed then excluded.rules || p.rules
      else p.rules || excluded.rules end returning rules into result;
  if length(result::text)>65536 then raise exception 'Too many reminders'; end if;
  return result;
end $$;

create function public.kaizen_fcm_register(p_device uuid,p_token text,p_zone text,p_config jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  uid uuid := auth.uid();
  sid uuid := (auth.jwt()->>'session_id')::uuid;
begin
  if not exists(select from auth.sessions where user_id=uid and id=sid and (not_after is null or not_after>now()))
    or p_device is null or length(p_token) not between 40 and 4096 or coalesce(p_token,'') !~ '^[A-Za-z0-9:_-]+$'
    or not exists(select from pg_catalog.pg_timezone_names where name=p_zone)
    or jsonb_typeof(p_config) is distinct from 'object'
    or p_config - array['quiet','quietStart','quietEnd','timedEvents'] <> '{}'
    or jsonb_typeof(p_config->'quiet') is distinct from 'boolean'
    or jsonb_typeof(p_config->'timedEvents') is distinct from 'boolean'
    or coalesce(p_config->>'quiet','') not in ('true','false')
    or coalesce(p_config->>'timedEvents','') not in ('true','false')
    or coalesce(p_config->>'quietStart','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(p_config->>'quietEnd','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
  then raise exception 'Invalid registration'; end if;
  perform pg_advisory_xact_lock(hashtextextended(uid::text, 0));
  if not exists(select from kaizen_fcm.devices where owner=uid and device=p_device and revoked_at is null)
    and (select count(*) from kaizen_fcm.devices where owner=uid and revoked_at is null)>=8 then raise exception 'Device limit'; end if;
  insert into kaizen_fcm.devices as d(device,owner,session_id,token,zone,config)
    values(p_device,uid,sid,p_token,p_zone,p_config)
    on conflict(device) do update set token=excluded.token, session_id=sid,zone=p_zone,config=p_config,
      enrolled=case when d.revoked_at is null then d.enrolled else now() end, revoked_at=null
    where d.owner=uid;
  if not found then raise exception 'Invalid device'; end if;
exception when unique_violation then raise exception 'Invalid registration';
end $$;
create function public.kaizen_fcm_revoke(p_device uuid)
returns void language sql security definer set search_path='' as $$
  update kaizen_fcm.devices set revoked_at=now(), token=null, batch=null, delivery=null, ticket=null, receipt=null, expires=null, confirmed=false
    where owner=auth.uid() and device=p_device and revoked_at is null
      and exists(select from auth.sessions where id=(auth.jwt()->>'session_id')::uuid and user_id=auth.uid());
$$;

create function kaizen_fcm.due(d kaizen_fcm.devices, instant timestamptz)
returns jsonb language plpgsql stable set search_path = '' as $$
declare
  local_now timestamp := instant at time zone d.zone;
  starts time := (d.config->>'quietStart')::time;
  ends time := (d.config->>'quietEnd')::time;
  r record;
  item jsonb;
  occurrence text;
  scheduled timestamptz;
  result jsonb := '{}';
begin
  if d.revoked_at is not null or not exists(select from auth.sessions where id=d.session_id and user_id=d.owner
    and (not_after is null or not_after > instant)) then return result; end if;
  if d.config->>'quiet'='true' and (
    (starts < ends and local_now::time >= starts and local_now::time < ends)
    or (starts > ends and (local_now::time >= starts or local_now::time < ends))
  ) then return result; end if;
  for r in
    select rec.id,rec.collection,rec.data,rec.collection||':'||rec.id as key,
      coalesce(pref.rules->(rec.collection||':'||rec.id),jsonb_build_object('lead',
        case when jsonb_typeof(rec.data->'reminderLead')='number'
          and rec.data->>'reminderLead' in ('0','10','30','60','1440')
          then (rec.data->>'reminderLead')::int else 0 end)) as rule
    from public.kaizen_records rec
    left join kaizen_fcm.preferences pref on pref.owner=rec.user_id
    where rec.user_id=d.owner and rec.deleted_at is null
      and rec.collection in ('calendarItems','habits','nextActions','projectActions')
      and (pref.rules ? (rec.collection||':'||rec.id) or
        (rec.collection='calendarItems' and d.config->>'timedEvents'='true' and nullif(rec.data->>'startTime','') is not null))
  loop
    begin
      item := r.data;
      if r.rule->>'paused'='true' or item->>'completed'='true' or item->>'status'='cancelled' then continue; end if;
      if r.collection='calendarItems' then
        scheduled := ((item->>'date')::date + coalesce(nullif(item->>'startTime',''),r.rule->>'time')::time) at time zone d.zone;
        if nullif(item->>'startTime','') is not null then
          if r.rule->>'lead'='1440' then
            scheduled := ((scheduled at time zone d.zone) - interval '1 day') at time zone d.zone;
          else
            scheduled := scheduled - coalesce((r.rule->>'lead')::int,0) * interval '1 minute';
          end if;
        end if;
        occurrence := extract(epoch from scheduled)::bigint::text;
      elsif r.collection='habits' then
        if item->>'status' is distinct from 'active' or (item->>'archivedAt')::date <= local_now::date
          or item->>'frequency' not in ('daily','weekdays','weekly') or (item->>'startDate')::date > local_now::date
          or (item->>'frequency'='weekdays' and not (item->'weekdays' @> to_jsonb(extract(dow from local_now)::int)))
          or exists (select from jsonb_array_elements(nullif(item->'pausedRanges','null'::jsonb)) p
            where coalesce(p->>'startedOn',p->>'startDate')::date <= local_now::date
              and coalesce(p->>'endedOn',p->>'endDate','infinity')::date >= local_now::date)
          or exists (select from public.kaizen_records l where l.user_id=d.owner and l.collection='habitLogs'
            and l.deleted_at is null and l.data->>'habitId'=r.id
            and (l.data->>'completed'='true' or (l.data->>'quantity')::numeric > 0)
            and (l.data->>'date')::date between date_trunc('week',local_now)::date and local_now::date
            having bool_or((l.data->>'date')::date=local_now::date) or
              (item->>'frequency'='weekly' and count(*) >= coalesce((item->>'timesPerWeek')::int,1)))
        then continue; end if;
        scheduled := (local_now::date + (r.rule->>'time')::time) at time zone d.zone;
        occurrence := local_now::date::text;
      else
        if item->>'completed'='true' or (r.collection='nextActions' and item->>'showInNextActions'='false')
          or (r.collection='projectActions' and not exists(select from public.kaizen_records p
            where p.user_id=d.owner and p.collection='projects' and p.id=item->>'projectId'
              and p.deleted_at is null and coalesce(p.data->>'status','active')='active'))
        then continue; end if;
        scheduled := ((r.rule->>'date')::date + (r.rule->>'time')::time) at time zone d.zone;
        occurrence := concat(r.rule->>'date','T',r.rule->>'time');
      end if;
      if scheduled >= date_trunc('minute',d.enrolled) and scheduled <= instant and scheduled > instant - interval '10 minutes'
         and d.delivered->>r.key is distinct from occurrence then
        result := result || jsonb_build_object(r.key,occurrence);
      end if;
    exception when data_exception then continue;
    end;
  end loop;
  return result;
end $$;

-- A ticket travels only to the fixed worker. Exchange once after checking
-- current rows again, including moves/cancellations while the HTTP call waited.
create function public.kaizen_fcm_exchange(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d kaizen_fcm.devices; ack uuid := gen_random_uuid();
begin
  select * into d from kaizen_fcm.devices where ticket=p_ticket and expires>clock_timestamp() for update;
  if not found then return null; end if;
  update kaizen_fcm.devices set ticket=null, receipt=ack where device=d.device;
  if kaizen_fcm.due(d,clock_timestamp()) is distinct from d.batch then return null; end if;
  return jsonb_build_object('receipt',ack);
end $$;

create function public.kaizen_fcm_confirm(p_receipt uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare d kaizen_fcm.devices;
begin
  update kaizen_fcm.devices set confirmed=true where receipt=p_receipt and not confirmed
    and expires>clock_timestamp() returning * into d;
  if not found or kaizen_fcm.due(d,clock_timestamp()) is distinct from d.batch then return null; end if;
  return jsonb_build_object('token',d.token,'binding',d.device,'delivery',d.delivery,'zone',d.zone);
end $$;

create function public.kaizen_fcm_finish(p_receipt uuid,p_status int)
returns void language plpgsql security definer set search_path='' as $$
begin
  if p_status=410 then
    update kaizen_fcm.devices set revoked_at=now(), token=null, batch=null, delivery=null, ticket=null, receipt=null, expires=null, confirmed=false
      where receipt=p_receipt and confirmed and expires>clock_timestamp();
  elsif p_status=200 then
    update kaizen_fcm.devices set delivered=delivered||batch,batch=null,receipt=null,expires=null
      where receipt=p_receipt and confirmed and expires>clock_timestamp();
  end if;
end $$;

create function kaizen_fcm.reserve() returns uuid[] language plpgsql set search_path='' as $$
declare d kaizen_fcm.devices; pending jsonb; nonce uuid; permits uuid[] := '{}';
begin
  if not pg_try_advisory_xact_lock(534099020481::bigint) or exists(
    select from kaizen_fcm.devices where attempted_at >= date_trunc('minute',now())
  ) then return permits; end if;
  update kaizen_fcm.devices expired set revoked_at=now(), token=null, batch=null, delivery=null, ticket=null, receipt=null, expires=null, confirmed=false
    where revoked_at is null and not exists(select from auth.sessions s
      where s.id=expired.session_id and s.user_id=expired.owner and (s.not_after is null or s.not_after>now()));
  for d in select * from kaizen_fcm.devices where revoked_at is null and (expires is null or expires<now())
    order by attempted_at nulls first, device for update skip locked loop
    pending := kaizen_fcm.due(d,now());
    if pending='{}' then continue; end if;
    nonce := gen_random_uuid();
    update kaizen_fcm.devices set attempted_at=now(),batch=pending,ticket=nonce,receipt=null,confirmed=false,expires=now()+interval '50 seconds',
      delivery=case when batch=pending then delivery else gen_random_uuid() end where device=d.device;
    permits := array_append(permits,nonce);
    exit when cardinality(permits) >= 8;
  end loop;
  return permits;
end $$;

-- Top-level CALL from cron only. Commit before HTTPS so the separate PostgREST
-- transaction can atomically consume the permit without waiting on our locks.
-- No SET clause or SECURITY DEFINER on a procedure doing transaction control.
create procedure kaizen_fcm.dispatch() language plpgsql security invoker as $$
declare
  permits uuid[] := kaizen_fcm.reserve();
  nonce uuid;
  deadline timestamptz := statement_timestamp() + interval '28 seconds';
  status_code integer;
  failed boolean := false;
begin
  if cardinality(permits)=0 then return; end if;
  commit;
  perform pg_catalog.set_config('http.timeout_msec','18000',true);
  foreach nonce in array permits loop
    if clock_timestamp() >= deadline then failed := true; exit; end if;
    begin
      select r.status into status_code from extensions.http((
        'POST','https://botimqgumvrmpvfdtaqj.supabase.co/functions/v1/kaizen-fcm/send',
        array[extensions.http_header('Authorization','Bearer ' || nonce::text)],
        'application/octet-stream','')::extensions.http_request) r;
      if status_code is distinct from 204 then failed := true; end if;
    exception when others then
      -- Never log provider responses, headers or the lease. A later minute
      -- rechecks current data and preserves the delivery ID on uncertain retry.
      failed := true;
    end;
  end loop;
  if failed then raise exception 'Kaizen dispatch incomplete'; end if;
end $$;
revoke all on procedure kaizen_fcm.dispatch() from public,anon,authenticated;
revoke all on function kaizen_fcm.reserve(), kaizen_fcm.due(kaizen_fcm.devices,timestamptz)
 from public,anon,authenticated;
revoke all on function public.kaizen_fcm_rules(jsonb,boolean),public.kaizen_fcm_register(uuid,text,text,jsonb),
 public.kaizen_fcm_revoke(uuid),public.kaizen_fcm_exchange(uuid),public.kaizen_fcm_confirm(uuid),public.kaizen_fcm_finish(uuid,int)
 from public,anon,authenticated;
grant execute on function public.kaizen_fcm_rules(jsonb,boolean),public.kaizen_fcm_register(uuid,text,text,jsonb),
 public.kaizen_fcm_revoke(uuid) to authenticated;
-- Only a cryptographically random, short-lived capability issued by reserve can
-- claim a delivery. No direct table access or service key for the worker.
grant execute on function public.kaizen_fcm_exchange(uuid),public.kaizen_fcm_confirm(uuid),public.kaizen_fcm_finish(uuid,int) to anon;
commit;
