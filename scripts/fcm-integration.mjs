// Fresh fixture DB in the existing Unix-socket lab only. Install the checked-in
// SQL with only the HTTPS destination replaced by an in-process loopback mock.
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import postgres from "postgres";
import { handle } from "../supabase/optional/fcm/worker.js";

const socket = process.env.KAIZEN_FCM_LAB;
assert.ok(socket?.startsWith("/workspace/scratch/") || socket?.startsWith("/tmp/"));
const database = process.env.KAIZEN_FCM_FIXTURE || "private_dispatch_lab";
assert.match(database, /^private_dispatch_lab[0-9]*$/);
const options = { host:socket, port:55444, database, user:process.env.USER, max:1 };
const db = postgres(options);
const scheduler = postgres({...options,database:"postgres"});
const callback = postgres(options);
const source = name => readFileSync(new URL("../supabase/optional/fcm/" + name, import.meta.url), "utf8");
const server = createServer();
const labUrl = "https://botimqgumvrmpvfdtaqj.supabase.co/functions/v1/kaizen-fcm/send";
const owner = crypto.randomUUID(), other = crypto.randomUUID(), sid = crypto.randomUUID();
const otherSid = crypto.randomUUID();
const binding = crypto.randomUUID(), token = "synthetic_" + crypto.randomUUID();
const event = { id:"event", date:"2026-12-22", startTime:"16:30" };
const rule = { kind:"event", lead:30, time:"09:00", date:event.date, paused:false };
const config = { quiet:true, quietStart:"22:00", quietEnd:"08:00", timedEvents:true };
const rollback = new Error("done");
try {
  const [gate] = await db`select current_database() as name, inet_server_addr() is null as local,
    to_regnamespace('kaizen_fcm') is null as fresh, (select count(*) from public.kaizen_records) as rows`;
  assert.deepEqual({...gate},{name:database,local:true,fresh:true,rows:"0"});
  server.listen(0, "127.0.0.1");
  await once(server,"listening");
  const url = "http://127.0.0.1:" + server.address().port + "/send";
  const setup = source("setup.sql").replace(labUrl,url);
  assert.ok(setup.includes(url) && !/https?:\/\/(?!127[.]0[.]0[.]1:)|\bnet\./i.test(setup));
  await db.unsafe("create schema extensions; grant usage on schema extensions to anon, authenticated").simple();
  await db.unsafe(setup).simple();
  // pg_cron lives in the cluster's postgres database. Validate the exact
  // activation/rollback SQL here, with a transaction-local scheduler stub.
  await db.begin(async sql=>{
    await sql.unsafe(`create schema cron;
      create table cron.job (jobid bigint default 1, jobname text, command text, username name default current_user, active boolean default true);
      create function cron.schedule(text,text,text) returns void language sql as $$
        insert into cron.job(jobname,command) values ($1,$3) $$;
      create function cron.alter_job(job_id bigint,active boolean) returns void language sql as $$
        update cron.job set active=$2 where jobid=$1 $$;`).simple();
    await sql.savepoint(async tx=>{
      await tx`grant usage on schema kaizen_fcm to anon`;
      await tx.unsafe(source("enable.sql")).simple();
    }).then(()=>assert.fail("Unsafe permissions accepted"),error=>assert.match(error.message,/private dispatch privileges/));
    await sql.unsafe(source("enable.sql")).simple();
    assert.equal((await sql`select active from cron.job`)[0].active,true);
    await sql.unsafe(source("pause.sql")).simple();
    assert.equal((await sql`select active from cron.job`)[0].active,false);
    throw rollback;
  }).catch(e=>{ if(e!==rollback) throw e; });
  await db.begin(async sql => {
    await sql`insert into auth.users(id) values (${owner}),(${other})`;
    await sql`insert into auth.sessions(id,user_id) values (${sid},${owner}),(${otherSid},${other})`;
    await sql`insert into kaizen_records(user_id,collection,id,data) values
      (${owner},'calendarItems','event',${sql.json(event)})`;
    async function auth(user) {
      await sql`set local role authenticated`;
      await sql`select set_config('request.jwt.claims',${JSON.stringify({sub:user,session_id:user===owner?sid:otherSid})},true)`;
    }
    const patch = async (rules,seed=false) => (await sql`select public.kaizen_fcm_rules(${sql.json(rules)},${seed}) as rules`)[0].rules;
    const register = async () => sql`select public.kaizen_fcm_register(${binding},${token},'Europe/Rome',${sql.json(config)})`;
    await auth(owner);
    await patch({"calendarItems:event":rule});
    assert.equal((await patch({"calendarItems:event":{...rule,lead:0}},true))["calendarItems:event"].lead,30);
    await register();
    await auth(other);
    assert.deepEqual(await patch({}),{});
    await sql`select public.kaizen_fcm_revoke(${binding})`;
    await sql`reset role`;
    await sql`update kaizen_fcm.devices set enrolled='2026-12-21 09:00Z'`;
    const due = async time => (await sql`select kaizen_fcm.due(d,${"2026-12-22 "+time+"+01"}::timestamptz) as result from kaizen_fcm.devices d`)[0].result;
    const edit = async data => sql`update kaizen_records set data=${sql.json(data)},version=version+1 where user_id=${owner} and id='event'`;
    assert.deepEqual(await due("15:30"),{});
    assert.ok((await due("16:00"))["calendarItems:event"]);
    await sql`insert into kaizen_records(user_id,collection,id,data) values
      (${owner},'calendarItems','delegated',${sql.json({...event,id:"delegated",reminderLead:60})})`;
    assert.ok((await due("15:30"))["calendarItems:delegated"]);
    await sql`update kaizen_records set deleted_at=now(), version=2 where id='delegated' and user_id=${owner}`;
    await edit({...event,startTime:"16:00",reminderLead:10});
    assert.ok((await due("15:30"))["calendarItems:event"]);
    assert.ok((await due("15:34"))["calendarItems:event"]);
    assert.deepEqual(await due("16:00"),{});
    await edit({...event,startTime:"16:00",completed:true});
    assert.deepEqual(await due("15:30"),{});
    console.log("PASS shared lead, RLS, Rome 16:30 → 16:00, new due 15:30, grace 15:34, old cancelled");
    const [{date,time}] = await sql`select to_char(now() at time zone 'Europe/Rome', 'YYYY-MM-DD') as date,
      to_char(now() at time zone 'Europe/Rome','HH24:MI') as time`;
    const active = {id:"event",date,startTime:time};
    await edit(active);
    await auth(owner);
    await patch({"calendarItems:event":{...rule,lead:0}});
    await sql`reset role`;
    await sql`update kaizen_fcm.devices set enrolled=now()-interval '1 hour',
      config=jsonb_set(config,'{quiet}','false')`;
    let sends = 0;
    async function dispatch(interrupt, status=200) {
      await sql`select kaizen_fcm.reserve()`;
      const [{ticket}] = await sql`select ticket from kaizen_fcm.devices`;
      assert.ok(ticket);
      const deps = {
        config:()=>({project:"stub-only"}),
        accessToken:async()=>{ if(interrupt) await interrupt(); return "stub"; },
        rpc:async(name,args)=>{
          await sql`set local role anon`;
          const [row] = name==="exchange" ? await sql`select kaizen_fcm_exchange(${args.p_ticket}) as result` :
            name==="confirm" ? await sql`select kaizen_fcm_confirm(${args.p_receipt}) as result` :
            await sql`select kaizen_fcm_finish(${args.p_receipt},${args.p_status}) as result`;
          await sql`reset role`;
          return row.result;
        },
        send:async(url,opts)=>{
          assert.ok(url.endsWith("/projects/stub-only/messages:send"));
          const {message} = JSON.parse(opts.body);
          assert.deepEqual(Object.keys(message.data).sort(),["binding","delivery","until","zone"]);
          assert.equal(message.data.binding,binding);
          assert.equal(message.android.ttl,"90s");
          assert.equal(message.token,token);
          sends++;
          return Response.json({name:"stub"},{status});
        },
      };
      const request = () => new Request("https://local.invalid/send",{method:"POST",headers:{authorization:"Bearer " + ticket}});
      assert.equal((await handle(request(),deps)).status,status===200?204:503);
      assert.equal((await handle(request(),deps)).status,204);
    }
    await dispatch(()=>edit({...active,date:"2099-12-20"}));
    assert.equal(sends,0);
    await edit(active);
    await sql`update kaizen_fcm.devices set expires=null, attempted_at=null`;
    await dispatch(()=>edit({...active,completed:true}));
    assert.equal(sends,0);
    await edit(active);
    await sql`update kaizen_fcm.devices set expires=null, attempted_at=null`;
    await dispatch(null,503);
    const [{delivery}] = await sql`select delivery from kaizen_fcm.devices`;
    await sql`update kaizen_fcm.devices set expires=null, attempted_at=null`;
    await dispatch();
    assert.equal((await sql`select delivery from kaizen_fcm.devices`)[0].delivery,delivery);
    await sql`select kaizen_fcm.reserve()`;
    assert.equal(sends,2);
    assert.equal((await sql`select ticket from kaizen_fcm.devices`)[0].ticket,null);
    await sql`update kaizen_fcm.devices set delivered='{}', attempted_at=null`;
    const [{expired}] = await sql`select (kaizen_fcm.reserve())[1] as expired`;
    assert.ok(expired);
    await sql`update kaizen_fcm.devices set expires=now()-interval '1 second'`;
    assert.equal((await sql`select kaizen_fcm_exchange(${expired}) as result`)[0].result,null);
    await auth(owner);
    await sql`select kaizen_fcm_revoke(${binding})`;
    await sql`reset role`;
    assert.equal((await sql`select * from kaizen_fcm.devices where revoked_at is null or token is not null`).length,0);
    console.log("PASS private permit, move/cancel before confirmation, expiry, stale lease invalidation, simulated FCM retry/dedup, device revocation");
    throw rollback;
  });
} catch(e) {
  if(e!==rollback) throw e;
  await loopback();
} finally {
  server.close();
  await Promise.all([db.end(),scheduler.end(),callback.end()]);
}

async function loopback() {
  const [acl] = await db`select bool_or(has_schema_privilege(r,'kaizen_fcm','usage')
    or has_function_privilege(r,'kaizen_fcm.dispatch()','execute')
    or has_function_privilege(r,'kaizen_fcm.reserve()','execute')
    or has_table_privilege(r,'kaizen_fcm.devices','select')
    or has_function_privilege(r,'extensions.http(extensions.http_request)','execute')) as exposed
    from (values ('anon'),('authenticated')) roles(r)`;
  assert.equal(acl.exposed,false);
  let calls=0, sends=0, failure;
  server.on("request",async (req,res)=>{
    try {
      ++calls;
      assert.equal(req.url,"/send");
      assert.equal(req.method,"POST");
      assert.equal(req.headers["content-length"],"0");
      const dispatch = () => handle(new Request("http://127.0.0.1/send",{
        method:req.method, headers:req.headers,
      }),{
        config:()=>({project:"stub-only",senderConfigured:true}),
        accessToken:async()=>"fixture",
        rpc:(name,args)=>callback.begin(async sql=>{
          await sql`set local role anon`;
          const [row] = name==="exchange" ? await sql`select kaizen_fcm_exchange(${args.p_ticket}) as result` :
            name==="confirm" ? await sql`select kaizen_fcm_confirm(${args.p_receipt}) as result` :
            await sql`select kaizen_fcm_finish(${args.p_receipt},${args.p_status}) as result`;
          return row.result;
        }),
        send:async(_url,opts)=>{
          assert.equal(JSON.parse(opts.body).message.token,token);
          ++sends;
          return Response.json({name:"fixture"});
        },
      });
      assert.equal((await dispatch()).status,204);
      assert.equal((await dispatch()).status,204);
      res.writeHead(204).end();
    } catch (e) {failure=e; res.writeHead(503).end();}
  });
  const [counts] = await db`select count(*) as n from net.http_request_queue`;
  assert.equal(counts.n,"0");
  await db`insert into auth.users(id) values (${owner})`;
  await db`insert into auth.sessions(id,user_id) values (${sid},${owner})`;
  await db`insert into kaizen_records(user_id,collection,id,data)
    values (${owner},'calendarItems','synthetic',jsonb_build_object('date',to_char(now() at time zone 'UTC','YYYY-MM-DD'),
    'startTime',to_char(now() at time zone 'UTC','HH24:MI')))`;
  await db`insert into kaizen_fcm.devices(device,owner,session_id,token,zone,config,enrolled)
    values(${binding},${owner},${sid},${token},'UTC',${db.json({...config,quiet:false})},now()-interval '1 hour')`;
  const [{id}] = await scheduler`select cron.schedule_in_database(${"fixture-"+owner},'5 seconds',
    'call kaizen_fcm.dispatch()',${database}) as id`;
  let result;
  try {
    for(let attempt=0;attempt<40;attempt++){
      await new Promise(resolve=>setTimeout(resolve,300));
      [result] = await scheduler`select status,return_message from cron.job_run_details where jobid=${id} and end_time is not null limit 1`;
      if (result) break;
    }
  } finally {
    await scheduler`select cron.alter_job(job_id:=${id},active:=false)`;
    await db`update kaizen_fcm.devices set revoked_at=now(),token=null where device=${binding}`;
  }
  if(failure) throw failure;
  assert.equal(result?.status,"succeeded",result?.return_message);
  assert.equal(calls,1);
  assert.equal(sends,1);
  assert.equal((await db`select count(*) as n from net.http_request_queue`)[0].n,"0");
  assert.equal((await scheduler`select active from cron.job where jobid=${id}`)[0].active,false);
  console.log("PASS pg_cron → direct pgsql-http → loopback worker → separate anon RPC, replay ignored, pg_net empty, job disabled");
}
