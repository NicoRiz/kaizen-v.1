import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { chromium, devices } from "playwright-core";

const origin = new URL(process.env.TARGET_URL || "http://127.0.0.1:4176/");
assert(["localhost", "127.0.0.1"].includes(origin.hostname), "Use a local isolated preview");
const shell = await (await fetch(origin)).text();
assert.match(shell, /connect-src (?:&#39;|')self(?:&#39;|')/, "Build the isolated Vercel preview");
const day = "2026-12-22";
const stamp = `${day}T20:55:00.000Z`;
const clockAt = time => new Date(`${day}T${time}:00+01:00`);
const storageKey = "kaizen:v1:device-reminders";
const action = (id, title, order, focusDate = null) => ({ id, title, order, focusDate, completed: false, createdAt: stamp, updatedAt: stamp });
const fixture = {
  "gtd:nextActions": [action("open1", "Rivedi il progetto", 0, day), action("open2", "Riordina gli appunti", 1, day),
    action("open3", "Prepara la riunione", 2, day), action("backlog", "Scrivi il riepilogo", 3)],
  "gtd:calendarItems": [{ id: "event", title: "Appuntamento di prova", date: day, allDay: true, createdAt: stamp, updatedAt: stamp }],
  areas: [{ id: "area", name: "Personale", color: "#24503e", status: "active", createdAt: stamp, updatedAt: stamp }],
  habits: [{ id: "habit", name: "Leggere", areaId: "area", type: "boolean", frequency: "daily", status: "active", startDate: day, createdAt: stamp, updatedAt: stamp }],
};
const cases = [
  ["desktop", { viewport: { width: 1280, height: 900 } }],
  ["android-emulato", devices["Pixel 7"]],
];

for (const [name, device] of cases) {
  const profile = await mkdtemp(resolve(tmpdir(), "kaizen-focus-"));
  const context = await chromium.launchPersistentContext(profile, {
    ...device, executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
    timezoneId: "Europe/Rome", locale: "it-IT", headless: true,
  });
  try {
    const page = context.pages()[0];
    page.setDefaultTimeout(5000);
    const pageErrors = [];
    page.on("pageerror", error => pageErrors.push(error.message));
    await context.addInitScript(({ origin, fixture }) => {
      if (location.origin !== origin || localStorage.getItem("kaizen:focus-fixture")) return;
      for (const [key, value] of Object.entries(fixture)) localStorage.setItem("kaizen:v1:" + key, JSON.stringify(value));
      localStorage.setItem("kaizen:focus-fixture", "1");
    }, { origin: origin.origin, fixture });
    await page.clock.install({ time: clockAt("21:55") });
    await page.goto(new URL("#/home/focus", origin).href);
    const today = page.getByRole("region", { name: "Oggi", exact: true });
    const pending = page.getByRole("region", { name: "Da fare", exact: true });
    const notice = page.locator(".completion-notice");
    const reminders = page.getByRole("dialog", { name: /promemoria/i });
    const reminderButton = page.getByRole("button", { name: /^Promemoria(,|$)/ });
    const closeReminders = () => reminders.getByRole("button", { name: "Chiudi promemoria" }).click();
    const readSettings = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) || "{}"), storageKey);

    await today.getByText("Rivedi il progetto", { exact: true }).waitFor();
    const capture = page.getByLabel("Aggiungi cose alla Inbox");
    const inbox = page.locator(".capture-panel .focus-inbox");
    for (const title of ["Prima", "Seconda", "Terza", "Prova Inbox"]) {
      await capture.fill(title);
      await capture.press("Enter");
      await inbox.getByRole("button", { name: title, exact: true }).waitFor();
    }
    assert.equal(await page.locator(".focus-inbox").count(), 1);
    assert.ok((await capture.boundingBox()).y < (await inbox.boundingBox()).y);
    await inbox.getByText("Mostra altre 1").click();
    await inbox.getByText("Prima", { exact: true }).waitFor();
    await inbox.getByText("Prova Inbox").click();
    await page.getByRole("button", { name: "Salva", exact: true }).click();
    await pending.getByText("Prova Inbox", { exact: true }).waitFor();
    await page.reload();
    await inbox.getByText("Terza", { exact: true }).waitFor();
    assert.equal(await inbox.getByText("Prova Inbox").count(), 0);
    assert.equal(await pending.getByText("Prova Inbox", { exact: true }).count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await pending.getByRole("button", { name: "Metti in Oggi: Scrivi il riepilogo" }).click();
    await today.getByText("Scrivi il riepilogo", { exact: true }).waitFor();
    assert.equal(await today.getByRole("checkbox").count(), 4);
    assert.equal(await today.locator(".priority-slots").textContent(), "4");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await today.getByRole("checkbox", { name: "Completa azione Rivedi il progetto" }).press("Space");
    await notice.getByText("Azione completata").waitFor();
    await notice.getByRole("button", { name: "Annulla" }).click();
    await today.getByRole("checkbox", { name: "Completa azione Rivedi il progetto" }).waitFor();
    await notice.getByRole("button", { name: "Chiudi conferma" }).click();
    assert.equal(await today.getByRole("checkbox").count(), 4);
    if (process.env.OUT_DIR) await page.screenshot({ path: resolve(process.env.OUT_DIR, `focus-${name}.png`) });
    const completionLabel = today.getByRole("checkbox", { name: "Completa azione Rivedi il progetto" }).locator("..");
    if (device.hasTouch) await completionLabel.tap();
    else await completionLabel.click();
    await notice.getByRole("button", { name: "Chiudi conferma" }).click();
    await page.reload();
    await page.getByRole("button", { name: "Completate (1)" }).click();
    await page.getByRole("checkbox", { name: "Riapri azione Rivedi il progetto" }).waitFor();

    await today.getByRole("button", { name: "Rimetti in Da fare: Scrivi il riepilogo" }).click();
    await pending.getByRole("button", { name: "Opzioni per Scrivi il riepilogo" }).click();
    await page.getByRole("menuitem", { name: "Configura promemoria" }).click();
    await reminders.getByLabel("Tipo").selectOption("deadline");
    await reminders.getByLabel("Data della scadenza").fill(day);
    await reminders.getByLabel("Ora locale").fill("22:10");
    await reminders.getByRole("button", { name: "Salva promemoria" }).click();
    assert.equal((await readSettings()).enabled, false);
    assert.equal((await readSettings()).system, false);
    await closeReminders();

    await page.getByRole("button", { name: "Calendario", exact: true }).click();
    await page.getByRole("button", { name: /Appuntamento di prova/ }).click();
    await page.getByRole("dialog", { name: "Modifica evento" }).getByRole("button", { name: "Configura promemoria" }).click();
    await reminders.getByLabel("Ora locale").fill("22:10");
    await reminders.getByRole("button", { name: "Salva promemoria" }).click();
    await closeReminders();
    await page.getByRole("dialog", { name: "Modifica evento" }).getByRole("button", { name: "Annulla" }).click();

    await page.getByRole("button", { name: "Focus", exact: true }).click();
    await page.getByRole("button", { name: "Vai alle abitudini" }).click();
    await page.getByRole("button", { name: "Configura promemoria" }).click();
    await reminders.getByLabel("Ora locale").fill("22:10");
    await reminders.getByRole("button", { name: "Salva promemoria" }).click();
    assert.equal(Object.keys((await readSettings()).rules).length, 3);
    const configured = reminders.getByRole("region", { name: "Promemoria configurati" });
    const deadline = configured.getByRole("listitem").filter({ hasText: "Scrivi il riepilogo" });
    await deadline.getByRole("button", { name: "Sospendi" }).click();
    assert.equal((await readSettings()).rules["nextActions:backlog"].paused, true);
    await deadline.getByRole("button", { name: "Riattiva" }).click();
    await reminders.getByRole("button", { name: "Impostazioni" }).click();
    await reminders.getByLabel("Promemoria attivi").check();
    await reminders.getByLabel("A", { exact: true }).fill("22:12");
    await reminders.getByRole("button", { name: "Salva orario" }).click();
    if (process.env.OUT_DIR) await page.screenshot({ path: resolve(process.env.OUT_DIR, `reminders-${name}.png`) });
    await closeReminders();

    await page.clock.fastForward(16 * 60_000);
    assert.equal(Object.keys((await readSettings()).delivered).length, 0);
    await page.clock.fastForward(61_000);
    await page.getByRole("button", { name: "Promemoria, 3 da leggere" }).waitFor();
    await page.reload();
    await reminderButton.click();
    assert.equal(await reminders.getByRole("region", { name: "Avvisi recenti" }).getByRole("listitem").count(), 3);
    await reminders.getByRole("button", { name: "Segna come letti" }).click();
    assert(Object.values((await readSettings()).delivered).every(entry => entry.read));
    await closeReminders();

    await page.getByRole("button", { name: "Kaizen, vai al Focus" }).click();
    await today.getByRole("checkbox", { name: "Completa azione Riordina gli appunti" }).waitFor();
    assert.equal(await today.getByRole("checkbox").count(), 2);
    await page.clock.fastForward(110 * 60_000);
    await pending.getByRole("checkbox", { name: "Completa azione Riordina gli appunti" }).waitFor();
    assert.equal(await today.getByRole("checkbox").count(), 0);
    await page.reload();
    await pending.getByRole("checkbox", { name: "Completa azione Riordina gli appunti" }).waitFor();
    assert.equal(await today.getByRole("checkbox").count(), 0);
    const state = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return {
        active: registration.active?.state,
        native: typeof registration.showNotification,
        push: Boolean(registration.pushManager),
        permission: Notification.permission,
        overflow: document.documentElement.scrollWidth > innerWidth,
      };
    });
    assert.equal(state.active, "activated");
    assert.equal(state.native, "function");
    assert.equal(state.push, true);
    assert.notEqual(state.permission, "granted");
    assert.equal(state.overflow, false);
    const cdp = await context.newCDPSession(page);
    const { installabilityErrors } = await cdp.send("Page.getInstallabilityErrors");
    assert.deepEqual(installabilityErrors, []);
    assert.deepEqual(pageErrors, []);
    console.log(`${name}: Focus, rollover, reload, opt-in, quiet hours, lifecycle, dedup and PWA eligibility passed`);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}
