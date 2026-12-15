import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright-core";
import { newLabUser } from "./doc-lab.mjs";
import { writeRecord } from "../src/lib/recordTransport.js";

const [previous, current] = process.argv.slice(2, 4).map(path => resolve(path));
assert.ok(previous && current, "Specify the previous and current build directories.");
const realtime = !process.argv.includes("--without-realtime");
const origin = "http://127.0.0.1:4177";
const profile = await mkdtemp(join(tmpdir(), "kaizen-pwa-validation-"));
const accounts = await Promise.all([newLabUser(), newLabUser()]);
const [owner, other] = accounts;
let dist = previous;
let context;
const types = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json",
};
const server = createServer(async (request, response) => {
  const route = new URL(request.url, origin).pathname;
  const path = resolve(dist, "." + (route === "/" ? "/index.html" : route));
  try {
    assert.ok(path.startsWith(dist + "/"));
    response.setHeader("content-type", types[extname(path)] || "application/octet-stream");
    response.setHeader("cache-control", "no-cache");
    response.end(await readFile(path));
  } catch {
    response.writeHead(404).end();
  }
});
await new Promise((resolve, reject) => server.once("error", reject).listen(4177, "127.0.0.1", resolve));

const queueKey = "kaizen:v1:sync:queue";
const cacheKey = "kaizen:v1:sync:cache";
const legacyItem = { id: randomUUID(), title: "Legacy senza proprietario" };
const legacyKey = "kaizen:v1:gtd:nextActions";
const pending = "Fixture offline client precedente";
const inbox = page => page.getByLabel("Aggiungi cose alla Inbox");
const openSync = page => page.locator(".sync-status").click();
const waitSync = page => page.getByRole("button", { name: "Sincronizzato", exact: true }).waitFor();

async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: process.env.CHROME_PATH,
    headless: true,
    acceptDownloads: true,
  });
  return context.pages()[0];
}

async function login(page, account) {
  await page.locator("input[type=email]").fill(account.login.email);
  await page.locator("input[type=password]").fill(account.login.password);
  await page.getByRole("button", { name: "Entra" }).click();
  await inbox(page).waitFor();
}
async function logout(page) {
  await openSync(page);
  await page.getByRole("button", { name: "Logout", exact: true }).click();
  await page.locator("input[type=email]").waitFor();
}
async function add(page, title) {
  await inbox(page).fill(title);
  await inbox(page).press("Enter");
}

async function remote(account) {
  const { data, error } = await account.client.from("kaizen_records").select("id,collection,data");
  assert.ifError(error);
  return data;
}
async function until(test) {
  for (let i = 0; i < 100; i++) {
    if (await test()) return;
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw Error("Fixture not confirmed in the database");
}
async function saveLegacy(page) {
  await openSync(page);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Esporta backup legacy del dispositivo" }).click();
  const file = await download;
  const bytes = await readFile(await file.path());
  await page.getByRole("button", { name: "Chiudi", exact: true }).click();
  return bytes;
}
async function restore(page, buffer, account, approved) {
  await openSync(page);
  const accepted = page.waitForEvent("dialog").then(async dialog => {
    await (approved ? dialog.accept() : dialog.dismiss());
    assert.ok(dialog.message().includes(account.login.email));
  });
  await page.locator("input[type=file]").setInputFiles({
    name: "kaizen-backup-legacy.json", mimeType: "application/json", buffer,
  });
  await accepted;
  await page.getByText(approved ? /Import completato/ : "Import legacy annullato").waitFor();
  await page.getByRole("button", { name: "Chiudi", exact: true }).click();
}
async function shell(page) {
  return page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    return (await caches.keys()).filter(key => key.startsWith("kaizen-app-shell-"));
  });
}
function watchPageRealtime(page) {
  const wait = page.waitForEvent("websocket", { predicate: ws => ws.url().includes("/realtime/v1/") });
  return wait.then(socket => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Browser Realtime channel was not ready")), 15000);
    socket.on("framereceived", ({ payload }) => {
      if (String(payload).includes('"postgres_changes"') && String(payload).includes('"status":"ok"')) {
        clearTimeout(timer);
        resolve();
      }
    });
  }));
}

try {
  let page = await launch();
  await page.goto(origin);
  await login(page, owner);
  await waitSync(page);
  const oldShell = await shell(page);
  assert.equal(oldShell.length, 1);
  await context.setOffline(true);
  await add(page, pending);
  await page.waitForFunction(({ key, name }) => localStorage.getItem(key)?.includes(name), { key: queueKey, name: pending });
  await page.evaluate(({ key, record }) =>
    localStorage.setItem(key, JSON.stringify([record])), { key: legacyKey, record: legacyItem });
  await page.close();
  await context.close();
  assert.ok(!(await remote(owner)).some(row => row.data.originalText === pending));

  dist = current;
  page = await launch();
  await page.goto(origin);
  await inbox(page).waitFor();
  await waitSync(page);
  await page.waitForFunction(async old =>
    (await caches.keys()).filter(key => key.startsWith("kaizen-app-shell-")).some(key => !old.includes(key)), oldShell);
  assert.ok(!(await remote(owner)).some(row => row.id === legacyItem.id || row.data.originalText === pending));
  const backup = await saveLegacy(page);
  const legacy = JSON.parse(backup);
  assert.equal(legacy.owner, null);
  assert.ok(JSON.stringify(legacy.syncQueue).includes(pending));
  assert.ok(JSON.stringify(legacy.syncCache).includes(pending));
  assert.ok(legacy.data.nextActions.some(item => item.id === legacyItem.id));
  assert.ok(!backup.includes("access_token") && !backup.includes("refresh_token"));
  await logout(page);
  await login(page, other);
  await restore(page, backup, other, false);
  assert.deepEqual(await remote(other), []);
  await logout(page);
  const subscribed = realtime ? watchPageRealtime(page) : null;
  await login(page, owner);
  await subscribed;
  await restore(page, backup, owner, true);
  await until(async () => {
    const rows = await remote(owner);
    return rows.some(row => row.id === legacyItem.id) &&
      rows.filter(row => row.data.originalText === pending).length === 1;
  });
  assert.ok((await page.evaluate(key => localStorage.getItem(key), cacheKey)).includes(pending));
  assert.deepEqual(await remote(other), []);
  console.log("PASS aggiornamento cache PWA, riavvio profilo, export legacy e attribuzione esplicita");

  await waitSync(page);
  const second = await context.newPage();
  await second.goto(origin);
  await second.getByRole("status").filter({ hasText: "altra scheda" }).waitFor();
  assert.equal(await inbox(second).count(), 0);
  await context.setOffline(true);
  const interrupted = "Fixture prima scheda offline";
  await add(page, interrupted);
  await page.close();
  await inbox(second).waitFor();
  await second.getByText(interrupted, { exact: true }).first().waitFor();
  const secondChange = "Fixture seconda scheda offline";
  await add(second, secondChange);
  await second.getByText(secondChange, { exact: true }).first().waitFor();
  await second.waitForFunction(({ key, title, uid }) => {
    const ledger = JSON.parse(localStorage.getItem(`kaizen:account:${uid}:state`) || "{}");
    return ledger[key]?.includes(title);
  }, { key: queueKey, title: secondChange, uid: owner.owner });
  await second.close();
  await context.close();

  page = await launch();
  await context.setOffline(true);
  await page.goto(origin);
  await page.getByText(secondChange, { exact: true }).first().waitFor();
  const dropped = { count: 0 };
  await page.route("**/rest/v1/kaizen_records?**", async route => {
    if (route.request().method() !== "POST" || dropped.count) return route.continue();
    const response = await route.fetch();
    assert.ok(response.ok());
    dropped.count++;
    await route.abort("timedout");
  });
  const rejoined = realtime ? watchPageRealtime(page) : null;
  await context.setOffline(false);
  await rejoined;
  await until(async () => {
    const rows = await remote(owner);
    return dropped.count === 1 && [interrupted, secondChange].every(
      title => rows.filter(row => row.data.originalText === title).length === 1,
    );
  });
  await waitSync(page);
  await page.unrouteAll({ behavior: "wait" });
  console.log("PASS lock tra schede, passaggio di controllo offline, riavvio e retry dopo perdita della risposta");

  if (realtime) {
    const eventText = "Fixture aggiornamento Realtime";
    const id = randomUUID();
    await page.route("**/rest/v1/kaizen_records?**", route =>
      route.request().method() === "GET" ? route.abort() : route.continue());
    const timestamp = new Date().toISOString();
    await writeRecord(owner.client, {
      user_id: owner.owner, collection: "inboxItems", id, version: 1,
      data: { id, originalText: eventText, status: "open", clarifiedText: "",
        createdAt: timestamp, updatedAt: timestamp },
      deleted_at: null,
    }, 0);
    await page.getByText(eventText, { exact: true }).first().waitFor();
    console.log("PASS evento Supabase Realtime visibile nella UI con pull REST bloccato");
  } else {
    console.log("SKIP Realtime (laboratorio parziale)");
  }
} finally {
  await context?.close();
  server.closeAllConnections();
  server.close();
  await rm(profile, { recursive: true, force: true });
}
