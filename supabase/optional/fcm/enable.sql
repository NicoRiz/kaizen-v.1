-- Explicit final activation only. Refuse to replace an existing job.
do $$
begin
  if exists(select from cron.job where jobname='kaizen-fcm-test-minute') then
    raise exception 'Job name already used';
  end if;
  if to_regprocedure('kaizen_fcm.tick()') is null or
     has_table_privilege('anon','net.http_request_queue','select') or
     has_table_privilege('authenticated','net.http_request_queue','select') then
    raise exception 'Check scheduler and private queue before activation';
  end if;
  perform cron.schedule('kaizen-fcm-test-minute','* * * * *','select kaizen_fcm.tick()');
end $$;
