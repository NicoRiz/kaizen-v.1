// Exercises the actual packaged web assets with a stand-in for the native port.
// System delivery requires a separate Android test.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chromium, devices } from "playwright-core";

const apk = process.argv[2] || "outputs/Kaizen-Prova.apk";
const origin = "https://appassets.androidplatform.net";
const read = name => execFileSync("unzip", ["-p", apk, "assets/" + name]);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || "/usr/bin/chromium" });
try {
  const profile = devices["Pixel 7"];
  const page = await browser.newPage({ ...profile, userAgent: profile.userAgent + " KaizenAndroid/1", timezoneId: "Europe/Rome" });
  page.setDefaultTimeout(7000);
  const unexpected = [];
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      unexpected.push(url.origin);
      return route.abort();
    }
    const path = url.pathname.slice(1) || "index.html";
    const type = { html: "text/html", js: "application/javascript", css: "text/css", svg: "image/svg+xml",
      webmanifest: "application/manifest+json", png: "image/png" }[path.split(".").pop()];
    return route.fulfill({ body: read(path), contentType: type });
  });
  await page.clock.install({ time: new Date("2027-01-04T07:00:00Z") });
  await page.goto(origin);
  await page.getByLabel("Aggiungi cose alla Inbox").waitFor();
  await page.evaluate(() => {
    const pair = new MessageChannel();
    window.plans = [];
    pair.port1.onmessage = event => window.plans.push(JSON.parse(event.data));
    window.dispatchEvent(new MessageEvent("message", { data: "kaizen:schedules:v1", ports: [pair.port2] }));
  });
  await page.waitForFunction(() => window.plans.length > 0);
  const capture = page.getByLabel("Aggiungi cose alla Inbox");
  await capture.fill("Riunione fittizia");
  await capture.press("Enter");
  await page.locator(".focus-inbox").getByText("Riunione fittizia").tap();
  await page.getByRole("button", { name: "Salva", exact: true }).tap();
  await page.getByRole("button", { name: "Opzioni per Riunione fittizia" }).tap();
  await page.getByRole("menuitem", { name: "Configura promemoria" }).tap();
  await page.getByLabel("Ora locale").fill("10:00");
  await page.getByRole("button", { name: "Salva promemoria" }).tap();
  const modal = page.getByRole("dialog");
  await modal.getByRole("button", { name: "Impostazioni" }).tap();
  await modal.getByRole("checkbox", { name: /Promemoria attivi/ }).check();
  await page.waitForFunction(() => window.plans.at(-1).times[0] === "2027-01-04T10:00");
  assert.equal(await page.evaluate(() => JSON.stringify(window.plans).includes("Riunione")), false);
  await page.getByRole("button", { name: "Chiudi promemoria" }).tap();
  await page.getByRole("checkbox", { name: "Completa azione Riunione fittizia" }).locator("..").tap();
  await page.waitForFunction(() => !window.plans.at(-1).times.length);
  assert.deepEqual(unexpected, []);
  console.log("PASS APK assets: Inbox > GTD > reminder > local schedule > completion cancels, no external requests");
} finally {
  await browser.close();
}
