-- Optional activation, only after Vault, pg_net, pg_cron and the worker are ready.
begin;
create function kaizen_push.tick() returns void language plpgsql set search_path = '' as $$
begin
  if exists(select from kaizen_push.devices d
    where (leased_until is null or leased_until < now()) and kaizen_push.due(d,now()) <> '{}')
  then
    perform net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name='kaizen_push_url'),
      headers := jsonb_build_object('Content-Type','application/json','Authorization',
        'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='kaizen_push_token')),
      body := '{}'::jsonb, timeout_milliseconds := 30000);
  end if;
end $$;
revoke all on function kaizen_push.tick() from public;
select cron.schedule('kaizen-push-minute','* * * * *','select kaizen_push.tick()');
commit;
