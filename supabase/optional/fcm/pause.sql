select cron.alter_job(job_id := jobid, active := false)
from cron.job where jobname='kaizen-fcm-test-minute'
and command='select kaizen_fcm.tick()' and username=current_user and active;
select jobname, active from cron.job where jobname='kaizen-fcm-test-minute';
