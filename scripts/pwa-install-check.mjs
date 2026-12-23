import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

const profile = await mkdtemp(join(tmpdir(), "kaizen-pwa-"));
const origin = "http://127.0.0.1:4176/";
const context = await chromium.launchPersistentContext(profile, {
  executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
  headless: true,
  ignoreDefaultArgs: ["--disable-extensions", "--disable-component-extensions-with-background-pages", "--disable-default-apps"],
  env: { ...process.env, XDG_DATA_HOME: profile, XDG_CONFIG_HOME: profile, XDG_CACHE_HOME: profile },
});
try {
  const page = context.pages()[0];
  await page.goto(origin);
  await page.evaluate(() => navigator.serviceWorker.ready);
  const session = await context.newCDPSession(page);
  const { data, url } = await session.send("Page.getAppManifest");
  const manifestId = new URL(JSON.parse(data).id, url).href;
  assert.equal(manifestId, origin);
  await session.send("PWA.install", { manifestId, installUrlOrBundleUrl: origin });
  await page.goto("about:blank");
  const launched = context.waitForEvent("page");
  await session.send("PWA.launch", { manifestId });
  const app = await launched;
  await session.send("PWA.getOsAppState", { manifestId });
  await app.getByRole("heading", { name: "Focus", exact: true }).waitFor();
  assert.equal(app.url(), origin + "#/home/focus");
  console.log("Installed and launched in Chromium. Standalone media query:", await app.evaluate(() => matchMedia("(display-mode: standalone)").matches));
  await session.send("PWA.uninstall", { manifestId });
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}
