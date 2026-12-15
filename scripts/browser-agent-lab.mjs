import { chromium } from "playwright-core";
import { createClient } from "@supabase/supabase-js";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const origin = "http://127.0.0.1:4177",
  api = "http://127.0.0.1:55435";
async function user() {
  let login = { email: randomUUID() + "@example.test", password: randomUUID() };
  let cli = createClient(api, "synthetic-public-lab", {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  assert.ifError((await cli.auth.signUp(login)).error);
  return { login, cli };
}
const A = await user(),
  B = await user();
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  headless: true,
});
async function signin(p, u) {
  await p.locator("input[type=email]").fill(u.login.email);
  await p.locator("input[type=password]").fill(u.login.password);
  await p.getByRole("button", { name: "Entra" }).click();
  await p.locator('input[aria-label="Aggiungi cose alla Inbox"]').waitFor();
}
async function add(p, t) {
  let input = p.getByLabel("Aggiungi cose alla Inbox");
  await input.fill(t);
  await input.press("Enter");
}
async function poll(fn) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw Error("Timed out checking database fixture");
}
async function rows(u) {
  let r = await u.cli.from("kaizen_records").select("*");
  assert.ifError(r.error);
  return r.data;
}
try {
  let a = await browser.newContext(),
    m = await browser.newContext({
      viewport: { width: 390, height: 844 },
      isMobile: true,
    });
  let p = await a.newPage(),
    q = await m.newPage();
  await Promise.all([p.goto(origin), q.goto(origin)]);
  await Promise.all([signin(p, A), signin(q, A)]);
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await add(p, "desktop-fx");
  await add(q, "mobile-fx");
  await poll(
    async () =>
      (await rows(A)).filter((r) => r.collection === "inboxItems").length === 2,
  );
  console.log(
    "PASS two signed-in browser contexts, concurrent desktop/mobile create",
  );
  let lostReply = false;
  await p.route("**/rest/v1/kaizen_records?**", async route => {
    if (route.request().method() !== "POST" || lostReply) return route.continue();
    const reply = await route.fetch();
    assert.ok(reply.ok());
    lostReply = true;
    await route.abort("timedout");
  });
  await add(p, "timeout-fx");
  await poll(async () => lostReply);
  await p.waitForFunction(() => {
    const key = Object.keys(localStorage).find(k=>k.startsWith("kaizen:account:") && localStorage[k].includes("timeout-fx"));
    return key && JSON.parse(JSON.parse(localStorage[key])["kaizen:v1:sync:queue"]).length === 0;
  });
  assert.equal((await rows(A)).filter(r=>r.data.originalText==="timeout-fx").length, 1);
  await p.unrouteAll({behavior:"wait"});
  console.log("PASS lost acknowledgement after database commit and automatic replay");
  await a.setOffline(true);
  await add(p, "offline-fx");
  await p.close();
  p = await a.newPage();
  await p.goto(origin);
  await p.getByText("offline-fx", { exact: true }).first().waitFor();
  await a.setOffline(false);
  await poll(async () =>
    (await rows(A)).some((r) => r.data.originalText === "offline-fx"),
  );
  console.log(
    "PASS offline create, close/reopen with verified identity, reconnect",
  );
  await p.locator(".sync-status").click();
  await p
    .locator("input[type=file]")
    .setInputFiles({
      name: "fixture.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          data: {
            inboxItems: [{ id: "restored", originalText: "restored-fx" }],
          },
        }),
      ),
    });
  await poll(async () => (await rows(A)).some((r) => r.id === "restored"));
  console.log("PASS file restore queued and confirmed");
  const downloadEvent = p.waitForEvent("download");
  await p.getByRole("button", { name: "Esporta backup Kaizen" }).click();
  const download = await downloadEvent;
  let exported = "";
  for await (const chunk of await download.createReadStream())
    exported += chunk;
  const backup = JSON.parse(exported);
  assert.ok(backup.syncCache.records.some((r) => r.id === "restored"));
  await p
    .locator("input[type=file]")
    .setInputFiles({
      name: "export.json",
      mimeType: "application/json",
      buffer: Buffer.from(exported),
    });
  await p.getByText(/Import completato/).waitFor();
  await a.setOffline(true);
  const localText = "offline concurrent fixture";
  await p
    .locator("input[type=file]")
    .setInputFiles({
      name: "pending.json",
      mimeType: "application/json",
      buffer: Buffer.from(
        JSON.stringify({
          data: { inboxItems: [{ id: "conflict", originalText: localText }] },
        }),
      ),
    });
  await p.waitForFunction(() =>
    Object.keys(localStorage)
      .filter((k) => k.startsWith("kaizen:account:"))
      .some((k) => localStorage[k].includes("offline concurrent fixture")),
  );
  const owner = (await A.cli.auth.getUser()).data.user.id;
  assert.ifError(
    (
      await A.cli
        .from("kaizen_records")
        .insert({
          user_id: owner,
          collection: "inboxItems",
          id: "conflict",
          data: { id: "conflict", originalText: "agent concurrent fixture" },
          version: 1,
        })
    ).error,
  );
  await a.setOffline(false);
  await poll(async () => {
    const records = await rows(A);
    return (
      records.some(
        (r) =>
          r.id === "conflict" &&
          r.data.originalText === "agent concurrent fixture",
      ) &&
      records.some(
        (r) =>
          r.data.conflictOf === "conflict" && r.data.originalText === localText,
      )
    );
  });
  console.log(
    "PASS exported snapshot and browser/agent divergence through reconnect",
  );
  await p.getByRole("button", { name: "Logout" }).click();
  await signin(p, B);
  assert.equal(await p.getByText("offline-fx", { exact: true }).count(), 0);
  await add(p, "only-b");
  await poll(async () => (await rows(B)).length === 1);
  assert.ok((await rows(A)).every((r) => r.data.originalText !== "only-b"));
  console.log("PASS account switch and owner-isolated queue");
  const bOwner = (await B.cli.auth.getUser()).data.user.id;
  const bulk = Array.from({ length: 525 }, (_, i) => ({
    user_id: bOwner,
    collection: "archiveItems",
    id: "page-" + i,
    data: { id: "page-" + i, title: "fixture " + i },
    version: 1,
    deleted_at: i % 3 ? null : new Date().toISOString(),
  }));
  assert.ifError((await B.cli.from("kaizen_records").insert(bulk)).error);
  await p.reload();
  await p.waitForFunction((id) => {
    const state = JSON.parse(
      localStorage.getItem("kaizen:account:" + id + ":state") || "{}",
    );
    const cache = JSON.parse(state["kaizen:v1:sync:cache"] || "{}");
    return (
      cache.records?.filter((r) => r.collection === "archiveItems").length ===
        525 &&
      cache.records.filter(
        (r) => r.collection === "archiveItems" && r.deleted_at,
      ).length === 175
    );
  }, bOwner);
  console.log("PASS browser read three pages including 175 tombstones");
  let release, requested;
  const arrived = new Promise((done) => {
    requested = done;
  });
  const hold = new Promise((done) => {
    release = done;
  });
  await p.route("**/rest/v1/kaizen_records?**", async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    const response = await route.fetch();
    requested();
    await hold;
    await route.fulfill({ response }).catch(() => {});
  });
  await p.reload({ waitUntil: "domcontentloaded" });
  await Promise.race([
    arrived,
    new Promise((_, reject) =>
      setTimeout(() => reject(Error("No pull observed")), 10000),
    ),
  ]);
  await p.locator(".sync-status").click();
  await p.getByRole("button", { name: "Logout" }).click();
  await p.locator("input[type=email]").waitFor();
  release();
  await p.unrouteAll({ behavior: "wait" });
  await signin(p, A);
  await p.waitForFunction((id) => {
    let state = JSON.parse(
      localStorage.getItem("kaizen:account:" + id + ":state") || "{}",
    );
    return JSON.parse(state["kaizen:v1:sync:cache"] || "{}").records?.some(
      (r) => r.id === "restored",
    );
  }, owner);
  assert.equal(await p.getByText("only-b", { exact: true }).count(), 0);
  console.log("PASS account switch with a held in-flight pull");
} finally {
  await browser.close();
}
