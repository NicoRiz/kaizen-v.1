-- Apply separately, after kaizen_records. No change to the existing sync contract.
begin;
create schema kaizen_push;
revoke all on schema kaizen_push from public, anon, authenticated;
create role kaizen_dispatcher login noinherit;
grant usage on schema kaizen_push to kaizen_dispatcher;

create table kaizen_push.devices (
  device uuid primary key,
  owner uuid not null references auth.users(id) on delete cascade,
  subscription jsonb not null,
  zone text not null,
  config jsonb not null,
  delivered jsonb not null default '{}',
  lease uuid,
  leased_until timestamptz,
  pending jsonb,
  last_sent timestamptz
);
create unique index unique_push_endpoint on kaizen_push.devices ((subscription->>'endpoint'));
alter table kaizen_push.devices enable row level security;

create function public.kaizen_push_register(p_device uuid, p_subscription jsonb, p_zone text, p_config jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  k text;
  rule jsonb;
begin
  if uid is null or p_device is null or p_subscription is null or p_config is null
    or coalesce(p_subscription->>'endpoint','') !~ '^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com)/[A-Za-z0-9_:/.-]+$'
    or length(p_subscription->>'endpoint') > 1500
    or coalesce(p_subscription#>>'{keys,p256dh}','') !~ '^[a-zA-Z0-9_-]{87}$'
    or coalesce(p_subscription#>>'{keys,auth}','') !~ '^[a-zA-Z0-9_-]{22}$'
    or not exists(select from pg_catalog.pg_timezone_names where name=p_zone)
    or pg_column_size(p_config) > 65536 or pg_column_size(p_subscription) > 4096
    or coalesce(jsonb_typeof(p_config->'rules'),'') <> 'object'
    or coalesce(p_config->>'quietStart','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(p_config->>'quietEnd','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or coalesce(p_config->>'quiet','') not in ('true','false')
  then raise exception 'Invalid settings'; end if;
  for k, rule in select * from jsonb_each(p_config->'rules') loop
    if k !~ '^(nextActions|projectActions|habits|calendarItems):.+$'
      or coalesce(rule->>'time','') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      or coalesce(rule->>'lead','') not in ('0','10','30','60','1440')
      or coalesce(rule->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    then raise exception 'Invalid reminder'; end if;
    perform (rule->>'date')::date;
  end loop;
  if not exists (select from kaizen_push.devices where device=p_device and owner=uid)
    and (select count(*) from kaizen_push.devices where owner=uid) >= 8
  then raise exception 'Device limit reached'; end if;
  insert into kaizen_push.devices(device,owner,subscription,zone,config)
    values(p_device,uid,p_subscription,p_zone,p_config)
    on conflict (device) do update set subscription=excluded.subscription, zone=excluded.zone,
      config=excluded.config
    where devices.owner=uid;
  if not found then raise exception 'Unknown device'; end if;
end $$;

create function public.kaizen_push_revoke(p_device uuid)
returns void language sql security definer set search_path = '' as $$
  delete from kaizen_push.devices where owner=auth.uid() and device=p_device;
$$;
revoke all on function public.kaizen_push_register(uuid,jsonb,text,jsonb), public.kaizen_push_revoke(uuid) from public, anon;
grant execute on function public.kaizen_push_register(uuid,jsonb,text,jsonb), public.kaizen_push_revoke(uuid) to authenticated;

-- Re-read current records for the owner, including edits from another device.
create function kaizen_push.due(d kaizen_push.devices, instant timestamptz)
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
  if d.config->>'quiet'='true' and (
    (starts < ends and local_now::time >= starts and local_now::time < ends)
    or (starts > ends and (local_now::time >= starts or local_now::time < ends))
  ) then return result; end if;
  for r in
    select pref.key, pref.value as rule, rec.data, rec.collection, rec.id
    from jsonb_each(d.config->'rules') pref
    join public.kaizen_records rec on rec.user_id=d.owner and rec.deleted_at is null
      and rec.collection=split_part(pref.key,':',1)
      and rec.id=substr(pref.key,strpos(pref.key,':')+1)
    where pref.value->>'paused' is distinct from 'true'
  loop
    begin
      item := r.data;
      if r.collection='calendarItems' then
        scheduled := ((item->>'date')::date + coalesce(nullif(item->>'startTime',''),r.rule->>'time')::time) at time zone d.zone;
        if nullif(item->>'startTime','') is not null then
          if r.rule->>'lead'='1440' then
            scheduled := ((scheduled at time zone d.zone) - interval '1 day') at time zone d.zone;
          else
            scheduled := scheduled - (r.rule->>'lead')::int * interval '1 minute';
          end if;
        end if;
        occurrence := concat(item->>'date','T',coalesce(nullif(item->>'startTime',''),'all-day'));
      elsif r.collection='habits' then
        if item->>'status' is distinct from 'active' or (item->>'startDate')::date > local_now::date
          or (item->>'frequency'='weekdays' and not (item->'weekdays' @> to_jsonb(extract(dow from local_now)::int)))
          or exists (select from jsonb_array_elements(item->'pausedRanges') p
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
      if scheduled <= instant and scheduled > instant - interval '2 hours'
         and d.delivered->>r.key is distinct from occurrence then
        result := result || jsonb_build_object(r.key,occurrence);
      end if;
    exception when data_exception then continue;
    end;
  end loop;
  return result;
end $$;

create function kaizen_push.claim()
returns table(device_id uuid, ticket uuid, sub jsonb, occurrences jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  d kaizen_push.devices;
  batch jsonb;
begin
  for d in select * from kaizen_push.devices where (leased_until is null or leased_until < now())
    order by last_sent nulls first for update skip locked
  loop
    batch := kaizen_push.due(d,now());
    if batch='{}' then continue; end if;
    update kaizen_push.devices set lease=gen_random_uuid(), leased_until=now()+interval '2 minutes', pending=batch
      where device=d.device returning lease into ticket;
    device_id := d.device;
    sub := d.subscription;
    occurrences := batch;
    return next;
    return;
  end loop;
end $$;

create function kaizen_push.finish(p_ticket uuid, status int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if status in (404,410) then
    delete from kaizen_push.devices where lease=p_ticket;
  elsif status between 200 and 299 then
    update kaizen_push.devices set delivered=delivered || pending, pending=null, last_sent=now(),
      lease=null, leased_until=null where lease=p_ticket;
  end if;
end $$;

revoke all on all functions in schema kaizen_push from public;
grant execute on function kaizen_push.claim(), kaizen_push.finish(uuid,int) to kaizen_dispatcher;
commit;
