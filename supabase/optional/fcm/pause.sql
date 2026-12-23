select cron.alter_job(job_id := jobid, active := false)
from cron.job where jobname='kaizen-fcm-test-minute'
and command='call kaizen_fcm.dispatch()' and username=current_user and active;
select jobname, active from cron.job where jobname='kaizen-fcm-test-minute';
