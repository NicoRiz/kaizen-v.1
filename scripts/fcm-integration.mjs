// Dedicated local database only. All fixtures, including the pg_net request,
// live in a transaction rolled back before any worker can see the queue.
import assert from "node:assert/strict";
import postgres from "postgres";
import { handle } from "../supabase/optional/fcm/worker.js";

const socket = process.env.KAIZEN_FCM_LAB;
assert.ok(socket?.startsWith("/workspace/scratch/") || socket?.startsWith("/tmp/"));
const db = postgres({ host:socket, port:55444, database:"integration", user:process.env.USER, max:1 });
const owner = crypto.randomUUID(), other = crypto.randomUUID(), sid = crypto.randomUUID();
const otherSid = crypto.randomUUID();
const binding = crypto.randomUUID(), token = "synthetic_" + crypto.randomUUID();
const event = { id:"event", date:"2026-12-22", startTime:"16:30" };
const rule = { kind:"event", lead:30, time:"09:00", date:event.date, paused:false };
const config = { quiet:true, quietStart:"22:00", quietEnd:"08:00", timedEvents:true };
const rollback = new Error("done");
try {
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
      await sql`select kaizen_fcm.tick()`;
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
      const request = () => new Request("https://local.invalid/send",{method:"POST",body:JSON.stringify({ticket})});
      assert.equal((await handle(request(),deps)).status,status===200?204:503);
      assert.equal((await handle(request(),deps)).status,204);
    }
    await dispatch(()=>edit({...active,completed:true}));
    assert.equal(sends,0);
    await edit(active);
    await sql`update kaizen_fcm.devices set expires=null`;
    await dispatch(null,503);
    const [{delivery}] = await sql`select delivery from kaizen_fcm.devices`;
    await sql`update kaizen_fcm.devices set expires=null`;
    await dispatch();
    assert.equal((await sql`select delivery from kaizen_fcm.devices`)[0].delivery,delivery);
    await sql`select kaizen_fcm.tick()`;
    assert.equal(sends,2);
    assert.equal((await sql`select ticket from kaizen_fcm.devices`)[0].ticket,null);
    await auth(owner);
    await sql`select kaizen_fcm_revoke(${binding})`;
    await sql`reset role`;
    assert.equal((await sql`select * from kaizen_fcm.devices where revoked_at is null or token is not null`).length,0);
    console.log("PASS real SQL tick, stale lease invalidation, simulated FCM retry/dedup, device revocation");
    throw rollback;
  });
} catch(e) { if(e!==rollback) throw e; }
finally { await db.end(); }
