import assert from "node:assert/strict";
import { chromium, devices } from "playwright-core";
import { resolve } from "node:path";

const origin = "http://127.0.0.1:4176/";
assert.match(await (await fetch(origin)).text(), /connect-src (?:&#39;|')self/);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium" });
try {
  for (const [name, options] of [["desktop", { viewport: { width: 1280, height: 900 } }], ["mobile", devices["Pixel 7"]]]) {
    const ctx = await browser.newContext({ ...options, timezoneId: "Europe/Rome" });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const click = label => page.getByRole("button", { name: label, exact: true }).click();
    const fits = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    await page.goto(origin);
    await click("Calendario");
    const date = page.getByLabel("Vai alla data");
    await date.fill("2028-03-24");
    await click("Nuovo evento");
    const dialog = page.getByRole("dialog");
    assert.equal(await dialog.getByLabel("Data", { exact: true }).inputValue(), "2028-03-24");
    await dialog.getByLabel("Titolo").fill("Riunione di prova");
    await dialog.getByLabel("Ora inizio").fill("10:30");
    await click("30 min");
    assert.equal(await dialog.getByLabel("Ora fine").inputValue(), "11:00");
    await dialog.getByLabel("Ripeti").selectOption("4");
    await dialog.getByRole("checkbox").check();
    await click("Salva");
    await page.getByRole("heading", { name: "Configura promemoria" }).waitFor();
    await dialog.getByLabel("Quando").selectOption("30");
    await click("Salva promemoria");
    await click("Chiudi promemoria");
    const dates = await page.evaluate(() => JSON.parse(localStorage.getItem("kaizen:v1:gtd:calendarItems")).map(row => row.date));
    assert.deepEqual(dates, ["2028-03-24", "2028-03-31", "2028-04-07", "2028-04-14"]);
    await fits();
    await page.getByRole("button", { name: /^Apri .*24, eventi: 1/ }).click();
    await page.locator(".calendar-grid--day").waitFor();
    await page.getByRole("button", { name: /Riunione di prova/ }).click();
    await dialog.getByLabel("Titolo").fill("Riunione aggiornata");
    await click("Salva");
    await click("Settimana");
    await fits();
    await click("Agenda");
    await page.getByText("Riunione aggiornata", { exact: true }).waitFor();
    assert.equal(await page.locator(".calendar-grid--agenda .calendar-event").count(), 4);
    await click("Periodo successivo");
    assert.equal(await date.inputValue(), "2028-04-23");
    await click("Periodo precedente");
    assert.equal(await date.inputValue(), "2028-03-24");
    await click("Mese");
    if (process.env.OUT_DIR) await page.screenshot({ path: resolve(process.env.OUT_DIR, "calendar-" + name + ".png"), fullPage: true });
    await click("Oggi");
    await page.reload();
    await date.fill("2028-03-24");
    await page.getByRole("button", { name: /Riunione aggiornata/ }).waitFor();
    await click("Note");
    for (const section of ["Journal", "Oneiros"]) {
      await page.locator(".note-hub-card").filter({ hasText: section }).click();
      await click("Aggiungi nota " + section);
      await dialog.getByLabel("Titolo").fill("Prova " + section);
      await dialog.getByLabel("Testo").fill("Esempio isolato");
      await click("Salva");
      await page.reload();
      const search = page.getByRole("searchbox");
      await search.fill("sconosciuto");
      await page.getByText("Nessuna nota trovata.").waitFor();
      await search.fill("ISOLATO");
      await page.getByText("Prova " + section).waitFor();
      await fits();
      await click("Torna alle Note");
    }
    await page.getByRole("button", { name: "Promemoria", exact: true }).click();
    await click("Impostazioni");
    await page.evaluate(() => { Notification.requestPermission = async () => "denied"; });
    await click("Consenti avvisi di sistema");
    await page.getByText(/consenti le notifiche nelle impostazioni/).waitFor();
    assert.deepEqual(errors, []);
    console.log(name, "PASS calendar, weekly copies, reminders, duration, navigation, notes and denied permission");
    await ctx.close();
  }
} finally {
  await browser.close();
}
