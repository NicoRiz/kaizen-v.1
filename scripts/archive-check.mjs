// Serve an isolated Vercel preview build with a static server, e.g.
// python3 -m http.server 4188 --bind 127.0.0.1 --directory dist
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { STORAGE_KEYS } from "../src/lib/kaizenData.js";
import { recordsFromData } from "../src/lib/syncCore.js";

const origin = new URL(process.env.TARGET_URL || "http://127.0.0.1:4188/").origin;
assert.match(origin, /^http:\/\/(localhost|127\.0\.0\.1):\d+$/);
assert.match(await (await fetch(origin)).text(), /connect-src (?:&#39;|')self(?:&#39;|')"/);
const stamp = "2026-11-01T10:00:00Z";
const old = { id: "legacy", title: "Ricevuta", content: "Dati sintetici", createdAt: stamp, updatedAt: stamp,
  sourceInboxItemId: "inbox-old", attachments: [{ id: "a", name: "esempio.pdf", size: 1234 }] };
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium" });
try {
  for (const width of [360, 390, 430, 1280]) {
    const mobile = width < 500;
    const context = await browser.newContext({ viewport: { width, height: mobile ? 800 : 900 },
      isMobile: mobile, hasTouch: mobile, locale: "it-IT" });
    const page = await context.newPage();
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("request", request => { if (!request.url().startsWith(origin)) errors.push("nonlocal request"); });
    await page.addInitScript(({ keys, old, records }) => {
      if (localStorage.getItem(keys.archiveItems)) return;
      localStorage.setItem(keys.archiveItems, JSON.stringify([old]));
      localStorage.setItem(keys.syncCache, JSON.stringify({ records, savedAt: old.createdAt }));
    }, { keys: STORAGE_KEYS, old, records: recordsFromData({ archiveItems: [old] }, stamp) });
    const button = name => page.getByRole("button", { name, exact: true });
    const form = page.getByRole("dialog");
    const filter = page.getByLabel("Filtra per cartella");
    const read = key => page.evaluate(key => JSON.parse(localStorage.getItem(key)), STORAGE_KEYS[key]);
    const bounds = async () => assert.ok(await page.evaluate(() =>
      document.documentElement.scrollWidth <= innerWidth &&
      [...document.querySelectorAll(".gtd-tabs, .archive-editor, .archive-panel, .archive-actions, .archive-folders")]
        .every(el => el.scrollWidth <= el.clientWidth + 1)), "overflow at " + width);
    const shot = async name => {
      if (process.env.OUT_DIR) await page.screenshot({ path: process.env.OUT_DIR + "/" + name + "-" + width + ".png" });
    };
    await page.goto(origin + "/#/home/focus");
    const shortcut = button("Archivio");
    await shortcut.waitFor();
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
    const link = await shortcut.boundingBox(), heading = await page.getByRole("heading", { name: "Focus", exact: true }).boundingBox();
    assert.ok(link.height >= 44 && link.width >= 44 && link.x >= heading.x + heading.width &&
      link.y < heading.y + heading.height && link.y + link.height <= 240 && link.x + link.width <= width);
    await bounds();
    await shot("focus");
    if (mobile) await shortcut.tap();
    else await shortcut.press("Enter");
    await filter.waitFor();
    assert.equal(new URL(page.url()).hash, "#/gtd/archive");
    assert.ok(await page.getByRole("tab", { name: "Archivio", selected: true }).isVisible());
    await filter.selectOption("");
    await page.getByText("Ricevuta", { exact: true }).waitFor();
    await bounds();
    await context.setOffline(true);
    await button("Nuova cartella").click();
    await form.getByLabel("Nome cartella").fill("Viaggi");
    await button("Crea").click();
    await form.waitFor({ state: "detached" });
    const id = await filter.inputValue();
    assert.equal(id, (await read("archiveFolders"))[0].id);
    await page.reload();
    await filter.selectOption(id);
    await button("Rinomina cartella").click();
    await form.getByLabel("Nome cartella").fill("Viaggi e itinerari");
    await button("Salva").click();
    await form.waitFor({ state: "detached" });
    await button("Nuova voce").click();
    assert.equal(await form.getByRole("combobox").inputValue(), id);
    assert.ok(await form.locator("input[type=file]").isDisabled());
    await form.getByLabel("Titolo").fill("Percorso sul lago");
    await form.getByLabel("Contenuto").fill("Partenza dal molo");
    await bounds();
    await shot("entry");
    await button("Salva").click();
    const entry = page.getByText("Percorso sul lago", { exact: true });
    await entry.waitFor();
    assert.equal((await read("archiveItems")).length, 2);
    assert.deepEqual((await read("archiveItems")).find(x => x.id === old.id), old);
    await bounds();
    await shot("archive");
    await entry.click();
    await form.getByRole("combobox").selectOption("");
    await button("Salva").click();
    await form.waitFor({ state: "detached" });
    assert.equal(await filter.inputValue(), "");
    await page.getByLabel("Cerca archivio").fill("molo");
    assert.equal(await page.locator(".note-card").count(), 1);
    await page.getByLabel("Cerca archivio").fill("");
    await page.getByText("Ricevuta", { exact: true }).click();
    await form.getByText("esempio.pdf").waitFor();
    await form.getByRole("combobox").selectOption(id);
    await button("Salva").click();
    await form.waitFor({ state: "detached" });
    await page.reload();
    await filter.selectOption(id);
    await page.getByText("Ricevuta", { exact: true }).waitFor();
    assert.equal(await entry.count(), 0);
    const saved = await read("archiveItems");
    assert.equal(saved.length, 2);
    assert.deepEqual(saved.find(x => x.id === old.id).attachments, old.attachments);
    assert.equal(saved.find(x => x.id === old.id).sourceInboxItemId, old.sourceInboxItemId);
    assert.equal((await read("archiveFolders"))[0].name, "Viaggi e itinerari");
    assert.ok((await read("syncQueue")).every(x => ["archiveFolders", "archiveItems"].includes(x.collection)));
    await button("Nuova voce").click();
    await form.getByLabel("Titolo").press("Escape");
    await form.waitFor({ state: "detached" });
    assert.ok(await button("Nuova voce").evaluate(el => document.activeElement === el));
    await page.getByRole("tab", { name: "Progetti", exact: true }).click();
    await button("Nuovo Project").waitFor();
    await page.getByRole("tab", { name: "Archivio", exact: true }).click();
    await filter.waitFor();
    assert.deepEqual(errors, []);
    await context.close();
    console.log("PASS", width, "Focus → Archivio, cartelle, creazione, spostamenti, allegato storico, offline, reload, tastiera");
  }
} finally {
  await browser.close();
}
