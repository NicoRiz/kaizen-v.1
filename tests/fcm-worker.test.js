import assert from "node:assert/strict";
import test from "node:test";
import { handle } from "../supabase/optional/fcm/worker.js";
const origin = "https://appassets.androidplatform.net";
const conf = (o = origin) => new Request("https://test.invalid/kaizen-fcm/config", {
  method:"POST", headers:{origin:o, authorization:"Bearer fixture"},
});
const send = () => new Request("https://test.invalid/kaizen-fcm/send", {
  method:"POST", body:JSON.stringify({ticket:crypto.randomUUID()}),
});
const config = () => ({project:"isolated",sender:"fixture",app:"fixture",key:"client",pem:"never sent",email:"never sent"});

test("FCM config only returns public Android identifiers to a valid session on the app origin", async () => {
  const deps = { config, authenticate:async()=>true };
  assert.equal((await handle(conf("https://other.invalid"),deps)).status,403);
  assert.equal((await handle(conf(),{config, authenticate:async()=>false})).status,401);
  const reply = await handle(conf(),deps);
  assert.deepEqual(await reply.json(),{project:"isolated",sender:"fixture",app:"fixture",key:"client",packageName:"it.kaizen.syncdemo"});
  assert.equal(reply.headers.get("cache-control"),"private, no-store");
});

test("No dispatch with an invalid ticket or revoked record",async()=>{
  for (const failAt of ["exchange","confirm"]) {
    let attempted = false;
    const reply = await handle(send(),{ config,
      rpc:async name=>name===failAt?null:{receipt:"only-in-memory"},
      accessToken:async()=>"fixture",send:async()=>{attempted=true;},
    });
    assert.equal(reply.status,204);
    assert.equal(attempted,false);
  }
});

test("Only UNREGISTERED evicts a token. HTTP errors keep the lease eligible for retry",async()=>{
  for (const code of ["UNREGISTERED","NOT_FOUND"]) {
    let status;
    const result = await handle(send(),{ config,accessToken:async()=>"fixture",
      rpc:async (name,args)=>{
        if (name==="finish") status=args.p_status;
        return {receipt:"fixture",token:"fixture"};
      },
      send:async()=>Response.json({error:{details:[{errorCode:code}]}},{status:404}),
    });
    assert.equal(status,code==="UNREGISTERED"?410:undefined);
    assert.equal(result.status,code==="UNREGISTERED"?204:503);
  }
});

test("An Android client can register before server authorization, with dispatch disarmed",async()=>{
  let exchange=false;
  const deps = {
    config:()=>({...config(),senderConfigured:false}),
    authenticate:async()=>true,
    rpc:async()=>{exchange=true;},
  };
  const response=await handle(conf(),deps);
  assert.equal(response.status,200);
  assert.equal((await response.json()).senderConfigured,false);
  assert.equal((await handle(send(),deps)).status,503);
  assert.equal(exchange,false);
});
