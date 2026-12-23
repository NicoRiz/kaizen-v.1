// Local GoTrue + PostgREST only. Never forward credentials or requests to hosted projects.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium, devices } from "playwright-core";
import { createClient } from "@supabase/supabase-js";

const fcm = process.argv.includes("--fcm");
const local = "http://127.0.0.1:56000";
const client = () => createClient(local, "local-only", { auth: { persistSession: false } });
const remote = client();
const credentials = () => ({ email: crypto.randomUUID()+"@example.test", password: crypto.randomUUID() });
const account = credentials();
const signup = await remote.auth.signUp(account);
assert.equal(signup.error, null);
const owner = signup.data.user.id;
const date = new Date(Date.now()+3*86400000).toISOString().slice(0,10);
const event = { id: crypto.randomUUID(), title: "Evento sintetico", startTime: "11:30", endTime: "12:30", date,
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
const records = () => remote.from("kaizen_records");
const added = await records().insert({ user_id: owner, collection:"calendarItems", id:event.id, data:event, version:1 });
assert.equal(added.error, null);
const second = client();
assert.equal((await second.auth.signUp(credentials())).error, null);
const forbidden = await second.from("kaizen_records").select("id").eq("user_id",owner);
assert.deepEqual(forbidden.data, []);
console.log("PASS isolated auth + owner RLS");
const browser = await chromium.launch({ executablePath:process.env.CHROME_PATH || "/usr/bin/chromium" });
const origin = "https://appassets.androidplatform.net";
const read = name => execFileSync("unzip", ["-p",fcm ? "outputs/Kaizen-Sync-FCM.apk" : "outputs/Kaizen-Sync.apk","assets/"+name]);
async function openContext(phone) {
  const profile = devices["Pixel 7"];
  const context = await browser.newContext({serviceWorkers:"block", timezoneId:"Europe/Rome",
    ...phone ? {...profile,userAgent:profile.userAgent+" KaizenAndroid/1"+(fcm?" KaizenFCM/1":"")} : {} });
  context.setDefaultTimeout(11000);
  await context.routeWebSocket("**/*", socket => socket.close());
  await context.route("**/*", async route => {
    const u = new URL(route.request().url());
    if (u.origin === origin) {
      const path = u.pathname.slice(1) || "index.html";
      const type = {html:"text/html",js:"application/javascript",css:"text/css",svg:"image/svg+xml",
        png:"image/png",webmanifest:"application/manifest+json"}[path.split(".").pop()];
      return route.fulfill({body:read(path),contentType:type});
    }
    if (u.origin !== "https://botimqgumvrmpvfdtaqj.supabase.co") return route.abort();
    if (u.pathname.endsWith("/kaizen-fcm/config")) return route.fulfill({json:{app:"fixture",senderConfigured:true}});
    if (u.pathname.startsWith("/functions/")) return route.fulfill({json:{}});
    const req = route.request();
    const headers = {...req.headers(), apikey:"local-only"};
    delete headers.host;
    const response = await route.fetch({url:local+u.pathname+u.search,headers,maxRedirects:0});
    if (!response.ok()) console.log("HTTP",response.status(),u.pathname);
    return route.fulfill({response});
  });
  return context;
}
async function connect(page) {
  await page.evaluate(() => {
    const pair = new MessageChannel();
    window.plans = [];
    pair.port1.onmessage = e => {
      if (!e.data.startsWith("fcm:")) return window.plans.push(JSON.parse(e.data));
      const { op, request } = JSON.parse(e.data.slice(4));
      // Stub only the Android/Google transport. Authentication, ACLs and RPC are real localhost.
      pair.port1.postMessage("fcm:"+request+":"+(op==="register"?"fixture_"+crypto.randomUUID():"ok"));
    };
    window.dispatchEvent(new MessageEvent("message",{data:"kaizen:schedules:v1",ports:[pair.port2]}));
  });
  await page.waitForFunction(() => window.plans.length > 0);
}
async function login(context) {
  const page = await context.newPage();
  page.on("pageerror",e=>console.log("UI error",e.message.slice(0,110)));
  await page.goto(origin);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button",{name:"Entra"}).click();
  await page.getByLabel("Aggiungi cose alla Inbox").waitFor();
  return page;
}
const label="Acquisizione sintetica";
const inbox = p=>p.locator(".focus-inbox").getByText(label,{exact:true});
async function verify() {
  const mobile=await openContext(true);
  const page=await login(mobile);
  await connect(page);
  const capture=page.getByLabel("Aggiungi cose alla Inbox");
  await capture.fill(label);
  await capture.press("Enter");
  await inbox(page).waitFor();
  assert.equal(await inbox(page).count(),1);
  console.log("PASS mobile login + single Inbox capture");
  await page.getByRole("button",{name:/^Promemoria(,|$)/}).click();
  const dialog=page.getByRole("dialog");
  await dialog.getByRole("button",{name:"Impostazioni"}).click();
  for (const name of [/^Promemoria attivi/,/Controlla modifiche/,/Eventi con orario/]) {
    await dialog.getByRole("checkbox",{name}).check();
  }
  await page.waitForFunction(t=>window.plans.at(-1).times.includes(t)&&window.plans.at(-1).remote,date+"T11:30");
  const desktop=await login(await openContext(false));
  await inbox(desktop).waitFor();
  if (fcm) {
    const desk=desktop.getByRole("dialog");
    await desktop.getByRole("button",{name:/^Promemoria(,|$)/}).click();
    await desk.getByRole("button",{name:"Impostazioni"}).click();
    await desk.getByRole("checkbox",{name:/Condividi regole/}).check();
    await desk.getByText("Regole condivise salvate.").waitFor();
    await desk.getByText("Torna ai promemoria").click();
    await desk.getByText("Nuovo promemoria").click();
    await desk.locator("select").first().selectOption({label:event.title});
    await desk.locator("select").last().selectOption("30");
    await Promise.all([desktop.waitForResponse(r=>r.url().endsWith("kaizen_fcm_rules") && r.request().postData()?.includes(event.id)),desk.getByText("Salva promemoria").click()]);
    await desk.getByText("Regole condivise salvate.").waitFor();
    const shared=await remote.rpc("kaizen_fcm_rules",{p_patch:{}});
    assert.equal(shared.data["calendarItems:"+event.id].lead,30);
    await dialog.getByRole("checkbox",{name:/Push Android/}).check();
    await dialog.getByText("Push Android registrato.").waitFor();
    await page.waitForFunction(()=>window.plans.at(-1).times.length===0 && !window.plans.at(-1).remote);
    await dialog.getByText("Torna ai promemoria").click();
    await dialog.getByText(event.title,{exact:true}).waitFor();
    console.log("PASS desktop 30-minute rule → Android account, mock token registered, stale local alarm removed");
  }
  await page.reload();
  await inbox(page).waitFor();
  assert.equal(await inbox(page).count(),1);
  if (fcm) {
    await connect(page);
    await page.getByRole("button",{name:/^Promemoria(,|$)/}).click();
    await dialog.getByText("Push Android registrato.").waitFor();
    await dialog.getByRole("button",{name:"Impostazioni"}).click();
    await dialog.getByRole("checkbox",{name:/Push Android/}).uncheck();
    await page.waitForFunction(t=>window.plans.at(-1).times[0]===t,date+"T11:00");
    console.log("PASS reload + revoke, 30-minute local rule restored");
    return;
  }
  await page.close();
  console.log("PASS desktop sync, mobile reload and close, initial time 11:30");
  async function change(version, patch, times) {
    const saved=await records().update({...patch,version}).eq("user_id",owner).eq("id",event.id)
      .eq("version",version-1).select("version");
    assert.deepEqual(saved.data,[{version}]);
    const job=await mobile.newPage();
    await job.goto(origin+"/?androidJob=1");
    await connect(job);
    const plan=await job.evaluate(()=>window.plans.at(-1));
    assert.deepEqual(plan.times,times);
    assert.equal(plan.remote,true);
    await job.close();
    console.log("PASS authenticated headless schedule v"+version, times.length?times[0]:"cancelled");
  }
  await change(2,{data:{...event,startTime:"12:00"}},[date+"T12:00"]);
  await change(3,{data:{...event,completed:true}},[]);
  await change(4,{deleted_at:new Date().toISOString()},[]);
}
try { await verify(); } finally { await browser.close(); }
