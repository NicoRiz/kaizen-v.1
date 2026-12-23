-- Explicit final activation only. Refuse to replace an existing job.
do $$
begin
  if exists(select from cron.job where jobname='kaizen-fcm-test-minute') then
    raise exception 'Job name already used';
  end if;
  -- Reject the old queue-backed installation outright. Never relax queue ACLs.
  if to_regprocedure('kaizen_fcm.tick()') is not null
     or exists(select from pg_proc where pronamespace='kaizen_fcm'::regnamespace
               and prosrc ~* '\mnet[[:space:]]*\.')
     or not exists(select from pg_extension where extname='http' and extnamespace='extensions'::regnamespace)
     or exists(select from pg_roles where rolname in ('anon','authenticated') and
          (rolcanlogin or rolsuper or has_schema_privilege(rolname,'extensions','create')))
     or exists(select from (values ('anon'),('authenticated')) as roles(role_name)
        where has_schema_privilege(role_name,'kaizen_fcm','usage')
           or has_table_privilege(role_name,'kaizen_fcm.devices','select,insert,update')
           or has_function_privilege(role_name,'kaizen_fcm.reserve()','execute')
           or has_function_privilege(role_name,'kaizen_fcm.dispatch()','execute'))
     or not has_function_privilege(current_user,'extensions.http(extensions.http_request)','execute')
  then raise exception 'Check private dispatch privileges'; end if;
  perform cron.schedule('kaizen-fcm-test-minute','* * * * *','call kaizen_fcm.dispatch()');
end $$;
