import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { createServer } from "node:http";
import { extname } from "node:path";
import { chromium } from "playwright-core";
import { STORAGE_KEYS } from "../src/lib/kaizenData.js";
import { recordsFromData } from "../src/lib/syncCore.js";

const timestamp = "2026-01-01T10:00:00.000Z";
const row = (id, fields) => ({ id, createdAt: timestamp, updatedAt: timestamp, ...fields });
const fixture = {
  areas: [
    row("a", { name: "Area A", color: "#741b34", status: "active" }),
    row("b", { name: "Area B", color: "#35705b", status: "active" }),
  ],
  projects: [
    row("p", { title: "Progetto legacy", areaId: "a", status: "active", progressTracking: "quantitative", currentValue: 3, targetValue: 10 }),
    row("other", { title: "Altro progetto", status: "active" }),
    row("missing", { title: "Progetto con area mancante", areaId: "missing-area", additionalAreaIds: ["b"], status: "active", progressTracking: "quantitative", currentValue: 4, targetValue: 10 }),
  ],
  projectActions: [
    row("third", { projectId: "p", title: "Terza", order: 8, completed: false }),
    row("first", { projectId: "p", title: "Prima", order: 2, completed: true, completedAt: timestamp, description: "Dettaglio", showInNextActions: true }),
    row("second", { projectId: "p", title: "Seconda", order: 2, completed: false }),
    row("other-action", { projectId: "other", title: "Azione esterna", order: 0, completed: false }),
  ],
  calendarItems: [
    row("calendar", { title: "Evento collegato", date: "2026-01-01", allDay: true, sourceCollection: "projectActions", sourceProjectId: "p", sourceTaskId: "first" }),
  ],
  habits: [
    row("habit", { name: "Abitudine collegata", areaId: "a", projectId: "p", status: "active", type: "quantitative", frequency: "daily", startDate: "2026-01-01", minimum: 1, target: 2, updateProjectProgress: true }),
  ],
};

// Serve the preview artifacts directly so Vite's development CORS headers
// don't affect the service worker's cache matching during an offline reload.
const dist = new URL("../dist/", import.meta.url);
const contentTypes = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webmanifest": "application/manifest+json",
};
const assetPaths = (await readdir(new URL("assets/", dist))).map((name) => `/assets/${name}`);
const files = new Map(await Promise.all([
  "/index.html", "/icon-192.png", "/icon-512.png", "/kaizen-sw.js", "/kaizen-icon.svg", "/manifest.webmanifest", ...assetPaths,
].map(async (path) => [path, await readFile(new URL(`.${path}`, dist))])));
const server = createServer((request, response) => {
  const path = request.url === "/" ? "/index.html" : request.url;
  if (!files.has(path)) return response.writeHead(404).end();
  response.writeHead(200, { "Content-Type": contentTypes[extname(path)] });
  response.end(files.get(path));
});
await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
const target = new URL(`http://127.0.0.1:${server.address().port}/`);

async function check(browser, viewport, isMobile) {
  const context = await browser.newContext({ viewport, isMobile, hasTouch: isMobile });
  const nonlocalRequests = [];
  context.on("request", (request) => {
    const url = request.url();
    if (new URL(url).origin !== target.origin) nonlocalRequests.push(url);
  });

  try {
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(({ fixture, records, keys, timestamp }) => {
      if (localStorage.getItem("projects-fixture")) return;
      for (const [name, data] of Object.entries(fixture)) {
        localStorage.setItem(keys[name], JSON.stringify(data));
      }
      localStorage.setItem(keys.syncCache, JSON.stringify({ records, savedAt: timestamp }));
      localStorage.setItem("projects-fixture", "1");
    }, { fixture, records: recordsFromData(fixture, timestamp), keys: STORAGE_KEYS, timestamp });
    await page.goto(target.href);
    assert.match(await page.locator("meta[http-equiv='Content-Security-Policy']").getAttribute("content"), /connect-src 'self'/);
    await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));

    const read = (key) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), STORAGE_KEYS[key]);
    const savedProject = async () => (await read("projects")).find((project) => project.id === "p");
    const card = page.locator(".project-card").filter({ has: page.getByRole("button", { name: "Progetto legacy", exact: true }) });
    const open = () => card.getByRole("button", { name: "Progetto legacy", exact: true }).click();
    const checkAction = (title) => card.locator(".task-item").filter({ hasText: title }).getByRole("checkbox");
    const titles = () => card.locator(".task-list .task-content strong").allTextContents();
    const edit = () => card.getByRole("button", { name: "Modifica Progetto legacy", exact: true }).click();
    const modal = page.getByRole("dialog");
    const save = () => modal.getByRole("button", { name: "Salva", exact: true }).click();
    const gtd = () => page.getByRole("button", { name: "GTD", exact: true }).click();
    const home = () => page.getByRole("button", { name: "Home", exact: true }).click();
    const bounds = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

    await gtd();
    await open();
    const original = ["Prima", "Seconda", "Terza"];
    const grouped = ["Seconda", "Terza", "Prima"];
    const calendarRecords = await read("calendarItems");
    const habitRecords = await read("habits");
    assert.deepEqual(await titles(), grouped);
    assert.equal(await card.getByRole("button", { name: "Inverti ordine", exact: true }).count(), 0);

    await context.setOffline(true);
    await checkAction("Seconda").check();
    assert.deepEqual(await titles(), ["Terza", "Prima", "Seconda"]);
    const actionRecords = await read("projectActions");
    assert.deepEqual(actionRecords.map(({ id, order }) => [id, order]), fixture.projectActions.map(({ id, order }) => [id, order]));
    const queue = await read("syncQueue");
    assert.deepEqual(queue.map(({ collection, recordId }) => [collection, recordId]), [["projectActions", "second"]]);

    await page.reload();
    await page.getByRole("heading", { name: "GTD", exact: true }).waitFor();
    await open();
    assert.deepEqual(await titles(), ["Terza", "Prima", "Seconda"]);
    await checkAction("Seconda").uncheck();
    assert.deepEqual(await titles(), grouped);
    const reopenedRecords = await read("projectActions");
    assert.equal(await bounds(), true);

    await edit();
    assert.equal(await modal.getByRole("checkbox", { name: "Area A", exact: true }).isChecked(), true);
    await modal.getByRole("checkbox", { name: "Area B", exact: true }).check();
    assert.equal(await modal.getByLabel("Area primaria").inputValue(), "a");
    assert.deepEqual(await modal.getByRole("textbox", { name: "Titolo azione" }).evaluateAll((inputs) => inputs.map((input) => input.value)), original);
    assert.equal(await bounds(), true);
    await save();
    assert.deepEqual(await card.locator(".area-badge").allTextContents(), ["Area A", "Area B"]);
    assert.equal((await savedProject()).areaId, "a");
    assert.deepEqual((await savedProject()).additionalAreaIds, ["b"]);

    await page.reload();
    await open();
    assert.deepEqual(await titles(), grouped);
    assert.deepEqual(await card.locator(".area-badge").allTextContents(), ["Area A", "Area B"]);

    await home();
    await page.getByRole("button", { name: "Progressi", exact: true }).click();
    const rhythm = await page.locator(".rhythm-score-card").allTextContents();
    await page.getByRole("tab", { name: "Avanzamento" }).click();
    const progress = page.getByRole("heading", { name: "Progetto legacy", exact: true });
    assert.equal(await progress.count(), 1);
    await page.getByLabel("Filtra per Area").selectOption("b");
    assert.equal(await progress.count(), 1);
    assert.equal(await page.getByRole("heading", { name: "Progetto con area mancante", exact: true }).count(), 1);
    await page.getByLabel("Filtra per Area").selectOption("a");
    assert.equal(await progress.count(), 1);

    await page.evaluate(() => { location.hash = "#/home/areas"; });
    for (const area of ["Area A", "Area B"]) {
      await page.locator(".area-card-main").filter({ hasText: area }).click();
      assert.equal(await page.locator(".dashboard-list").getByText("Progetto legacy", { exact: true }).count(), 1);
      assert.equal(await page.locator(".dashboard-list").getByText("Seconda", { exact: true }).count(), 1);
      await page.getByRole("button", { name: "Tutte le Areas" }).click();
    }

    await gtd();
    await edit();
    await modal.getByLabel("Area primaria").selectOption("b");
    await save();
    assert.deepEqual(await card.locator(".area-badge").allTextContents(), ["Area B", "Area A"]);
    assert.equal((await savedProject()).areaId, "b");
    await edit();
    await modal.getByRole("checkbox", { name: "Area B", exact: true }).uncheck();
    await save();
    assert.equal((await savedProject()).areaId, "a");
    assert.deepEqual((await savedProject()).additionalAreaIds, []);
    await edit();
    await modal.getByRole("checkbox", { name: "Area A", exact: true }).uncheck();
    await save();
    assert.equal((await savedProject()).areaId, null);

    assert.deepEqual(await read("projectActions"), reopenedRecords);
    assert.deepEqual(await read("calendarItems"), calendarRecords);
    assert.deepEqual(await read("habits"), habitRecords);
    assert.equal((await savedProject()).currentValue, 3);
    assert.deepEqual((await read("projects")).find(({ id }) => id === "other"), fixture.projects[1]);
    assert.deepEqual((await read("syncQueue")).map(({ collection, recordId }) => [collection, recordId]).sort(), [["projectActions", "second"], ["projects", "p"]]);

    await page.getByRole("button", { name: "Nuovo Project" }).click();
    await modal.getByLabel("Titolo progetto").fill("Nuovo progetto di prova");
    await modal.getByRole("checkbox", { name: "Area B", exact: true }).check();
    await modal.getByRole("checkbox", { name: "Area A", exact: true }).check();
    await save();
    const created = (await read("projects")).find((project) => project.title === "Nuovo progetto di prova");
    assert.equal(created.areaId, "b");
    assert.deepEqual(created.additionalAreaIds, ["a"]);

    await home();
    await page.getByRole("button", { name: "Progressi", exact: true }).click();
    assert.deepEqual(await page.locator(".rhythm-score-card").allTextContents(), rhythm);
    await page.getByRole("tab", { name: "Avanzamento" }).click();
    const unassigned = page.locator(".advancement-groups > section").filter({ has: page.getByRole("heading", { name: "Senza Area", exact: true }) });
    assert.equal(await unassigned.getByRole("heading", { name: "Progetto legacy", exact: true }).count(), 1);

    await gtd();
    await edit();
    await modal.locator(".project-action-row").nth(1).getByRole("button", { name: "Sposta su" }).click();
    await save();
    await open();
    assert.deepEqual(await titles(), ["Seconda", "Terza", "Prima"]);
    await checkAction("Seconda").check();
    assert.deepEqual(await titles(), ["Terza", "Seconda", "Prima"]);

    const focus = card.getByLabel("Focus per Terza");
    const today = page.locator("#today-next-actions li").filter({ hasText: "Terza" });
    await focus.selectOption("pending");
    await home();
    await page.locator("#pending-next-actions").getByText("Terza", { exact: true }).waitFor();
    await gtd();
    await open();
    await focus.selectOption("today");
    assert.equal(await bounds(), true);
    await page.reload();
    await open();
    assert.equal(await focus.inputValue(), "today");
    await home();
    await today.waitFor();
    assert.equal(await today.count(), 1);
    await today.getByRole("checkbox").click();
    await gtd();
    await open();
    assert.equal(await checkAction("Terza").isChecked(), true);
    await checkAction("Terza").click();
    assert.equal(await focus.inputValue(), "today");
    await checkAction("Terza").click();
    await home();
    await page.locator(".completed-toggle").click();
    await page.getByLabel("Riapri azione Terza").click();
    await today.waitFor();
    assert.equal(await today.count(), 1);
    await gtd();
    await open();
    assert.equal(await checkAction("Terza").isChecked(), false);
    await focus.selectOption("none");
    assert.equal((await read("projectActions")).length, fixture.projectActions.length);
    assert.deepEqual(await read("calendarItems"), calendarRecords);
    assert.equal((await read("syncQueue")).some(item => item.collection === "nextActions"), false);
    await home();
    await page.locator("[data-next-actions-panel]").waitFor();
    assert.equal(await today.count(), 0);
    assert.deepEqual(errors, []);
    assert.deepEqual(nonlocalRequests, []);
  } finally {
    await context.close();
  }
}

let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium" });
  await check(browser, { width: 1280, height: 900 }, false);
  console.log("PASS progetti, associazioni e ordine offline — desktop 1280×900");
  await check(browser, { width: 390, height: 844 }, true);
  console.log("PASS progetti, associazioni e ordine offline — mobile 390×844");
} finally {
  await browser?.close();
  server.close();
}
