// Run against a disposable PostgreSQL instance with the optional schema installed.
// The push service transport and browser subscription are isolated test doubles.
import assert from "node:assert/strict";
import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { chromium } from "playwright-core";
import postgres from "postgres";
import webpush from "web-push";
import ece from "http_ece";
import { dispatch } from "../api/push.js";

const origin = "http://127.0.0.1:4176";
const sql = postgres("postgres://postgres@127.0.0.1:55439/postgres", { max: 1 });
const owner = randomUUID();
const other = randomUUID();
const device = randomUUID();
const receiver = createECDH("prime256v1");
const authSecret = randomBytes(16);
const sub = {
  endpoint: "https://fcm.googleapis.com/fcm/send/" + randomUUID(),
  keys: { p256dh: receiver.generateKeys().toString("base64url"), auth: authSecret.toString("base64url") },
};
const vapid = { subject: "mailto:test@example.invalid", ...webpush.generateVAPIDKeys() };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium" });
try {
  const ctx = await browser.newContext({ permissions: ["notifications"], timezoneId: "Europe/Rome" });
  const page = await ctx.newPage();
  await page.goto(origin);
  const cdp = await ctx.newCDPSession(page);
  let registrationId;
  cdp.on("ServiceWorker.workerRegistrationUpdated", ({ registrations }) => {
    registrationId = registrations.find(r => r.scopeURL === origin + "/")?.registrationId;
  });
  await cdp.send("ServiceWorker.enable");
  await page.evaluate(async device => {
    await navigator.serviceWorker.ready;
    const cache = await caches.open("kaizen-push");
    await cache.put("/kaizen-push-binding", Response.json({ device, quiet: false }));
  }, device);
  assert(registrationId);
  const control = await ctx.newPage();
  const client = await ctx.newCDPSession(control);
  await client.send("ServiceWorker.enable");
  await page.close();
  await client.send("ServiceWorker.stopAllWorkers");
  assert.deepEqual(ctx.pages().map(p => p.url()), ["about:blank"]);

  await sql.begin(async tx => {
    const [{ date, time }] = await tx`select to_char(now() at time zone 'Europe/Rome','YYYY-MM-DD') as date,
      to_char(now() at time zone 'Europe/Rome','HH24:MI') as time`;
    await tx`insert into auth.users(id) values (${owner}),(${other})`;
    const rules = {};
    const rows = [
      ["nextActions", "A", {}], ["nextActions", "B", { completed: true }],
      ["calendarItems", "C", { date, startTime: time }],
      ["habits", "D", { status: "active", frequency: "daily" }],
      ["habits", "E", { status: "active", frequency: "daily" }],
    ];
    for (const [collection, id, data] of rows) {
      await tx`insert into public.kaizen_records(user_id,collection,id,data)
        values (${owner},${collection},${id},${tx.json({ ...data, title: "Private fixture" })})`;
      rules[collection + ":" + id] = { date, time, lead: 0 };
    }
    await tx`insert into public.kaizen_records(user_id,collection,id,data)
      values (${owner},'habitLogs','L',${tx.json({ habitId: "E", date, completed: true })})`;
    const config = { rules, quiet: false, quietStart: "22:00", quietEnd: "08:00" };
    async function register() {
      await tx`select public.kaizen_push_register(${device},${tx.json(sub)},'Europe/Rome',${tx.json(config)})`;
    }
    const existing = await tx`select count(*) from kaizen_push.devices`;
    assert.equal(Number(existing[0].count), 0, "Use a fresh, empty lab");
    await tx`set local role authenticated`;
    await tx`select set_config('app.uid',${owner},true)`;
    await register();
    await tx`select set_config('app.uid',${other},true)`;
    await tx`select public.kaizen_push_revoke(${device})`;
    await assert.rejects(tx.savepoint(async local => local`select public.kaizen_push_register(
      ${device},${local.json(sub)},'Europe/Rome',${local.json(config)})`), /Unknown device/);
    await assert.rejects(tx.savepoint(async local => local`select * from kaizen_push.devices`), /permission denied/);
    await tx`reset role`;
    const [due] = await tx`select kaizen_push.due(d,now()) as batch from kaizen_push.devices d where device=${device}`;
    assert.deepEqual(Object.keys(due.batch).sort(), ["calendarItems:C", "habits:D", "nextActions:A"]);
    await tx`update kaizen_push.devices set config=jsonb_set(config,'{quiet}','true')
      where device=${device}`;
    const [quiet] = await tx`select kaizen_push.due(d, (${date}::date + time '23:00') at time zone 'Europe/Rome') as batch
      from kaizen_push.devices d where device=${device}`;
    assert.deepEqual(quiet.batch, {});
    await tx`update kaizen_push.devices set config=${tx.json(config)} where device=${device}`;
    await tx`set local role kaizen_dispatcher`;
    await assert.rejects(tx.savepoint(async local => local`select * from public.kaizen_records`), /permission denied/);
    let sent = 0;
    async function transport(subscription, payload, options) {
      const request = webpush.generateRequestDetails(subscription, payload, options);
      assert.match(request.headers.Authorization, /^vapid /);
      const clear = ece.decrypt(request.body, { privateKey: receiver, authSecret, version: "aes128gcm" });
      assert.equal(clear.toString(), payload);
      assert.deepEqual(Object.keys(JSON.parse(payload)).sort(), ["device", "expires", "id"]);
      sent++;
      for (let i = 0; i < 2; i++) {
        await client.send("ServiceWorker.deliverPushMessage", { origin, registrationId, data: clear.toString() });
      }
      return { statusCode: 201 };
    }
    await dispatch(tx, vapid, transport);
    await dispatch(tx, vapid, transport);
    assert.equal(sent, 1);
    await tx`reset role`;
    await tx`set local role authenticated`;
    await tx`select set_config('app.uid',${owner},true)`;
    await tx`select public.kaizen_push_revoke(${device})`;
    await tx`reset role`;
    const records = await tx`select device from kaizen_push.devices where device=${device}`;
    assert.equal(records.length, 0);
    await tx`delete from public.kaizen_records where user_id=${owner}`;
    await tx`delete from auth.users where id in (${owner},${other})`;
  });
  await new Promise(resolve => setTimeout(resolve, 1000));
  await control.goto(origin);
  const result = await control.evaluate(async () => {
    const worker = await navigator.serviceWorker.ready;
    const binding = await (await (await caches.open("kaizen-push")).match("/kaizen-push-binding")).json();
    return { recent: binding.recent?.length, notifications: (await worker.getNotifications()).map(n => [n.title, n.silent]) };
  });
  assert.deepEqual(result, { recent: 1, notifications: [["Kaizen", true]] });
  console.log("PASS database scheduling, isolated accounts, least privilege, revocation, VAPID encryption, simulated delivery with app closed and duplicate rejection");
} finally {
  await sql.end();
  await browser.close();
}
