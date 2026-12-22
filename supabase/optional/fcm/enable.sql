-- Run manually on kaizen-test only after configuration and explicit test consent.
select cron.schedule('kaizen-fcm-test-minute','* * * * *','select kaizen_fcm.tick()');
