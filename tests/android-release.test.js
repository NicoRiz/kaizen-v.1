import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

test("Release assembly rejects the lab package and any unretired shared sender", () => {
  const dir = mkdtempSync(join(tmpdir(), "kaizen-rc-"));
  const client = join(dir, "client.json");
  const output = join(dir, "out");
  const assemble = (...args) => spawnSync("python3", [
    "scripts/prepare-android-release.py", output, "--project", "kaizen-sync-demo", "--client", client, ...args,
  ], { encoding: "utf8" });
  function fixture(packageName) {
    writeFileSync(client, JSON.stringify({
      project_info: { project_id: "kaizen-sync-demo", project_number: "123456" },
      client: [{
        client_info: { android_client_info: { package_name: packageName }, mobilesdk_app_id: "1:123456:android:abcdef" },
        api_key: [{ current_key: "AIza" + "X".repeat(35) }],
      }],
    }));
  }
  fixture("it.kaizen.syncdemo");
  assert.notEqual(assemble("--lab-retired").status, 0);
  fixture("it.kaizen.android");
  assert.notEqual(assemble().status, 0);
  assert.equal(existsSync(output), false);
  const rc = assemble("--lab-retired");
  assert.equal(rc.status, 0);
  assert.doesNotMatch(rc.stdout + rc.stderr, /AIza/);
  const read = name => readFileSync(join(output, name), "utf8");
  const sql = read("setup.sql");
  assert.match(sql, /pflxqxkevdgflcvlebgy\.supabase\.co\/functions\/v1\/kaizen-fcm\/send/);
  assert.doesNotMatch(sql, /\b(drop|delete|truncate)\b|cron\.schedule|botimqgumvrmpvfdtaqj/i);
  assert.equal(sql.match(/enable row level security/g).length, 2);
  assert.match(sql, /revoked_at=now\(\), token=null/);
  assert.match(sql, /create extension http with schema extensions/i);
  assert.doesNotMatch(sql, /\bnet\.|service_role|kaizen_fcm\.tick\(/i);
  assert.match(sql, /extensions\.http_header\('Authorization'/);
  assert.match(sql, /create procedure kaizen_fcm\.dispatch\(\)/);
  assert.doesNotMatch(sql, /create (?:table|procedure|function) extensions\./i);
  assert.match(read("enable.sql"), /kaizen-fcm-prod-minute/);
  assert.match(read("enable.sql"), /has_schema_privilege/);
  for (const script of ["enable.sql", "pause.sql"]) {
    assert.match(read(script), /call kaizen_fcm\.dispatch\(\)/);
  }
  assert.match(read("pause.sql"), /active := false/);
  const worker = ["profile.js","index.ts","worker.js"].map(n => read("supabase/functions/kaizen-fcm/" + n)).join("");
  assert.match(worker, /it\.kaizen\.android/);
  assert.match(worker, /kaizen-fcm-prod/);
  assert.match(worker, /restricted_package_name:packageName/);
  assert.doesNotMatch(worker, /KAIZEN_FCM_TEST|kaizen-fcm-test|syncdemo|botimqgumvrmpvfdtaqj/);
});

test("Preview and test API cannot produce a production Android page", () => {
  for (const VERCEL_ENV of ["preview", "production"]) {
    const result = spawnSync(process.execPath, ["vite.config.js"], {
      env: { ...process.env, VERCEL_ENV, KAIZEN_NATIVE_PUSH: "1",
        VITE_SUPABASE_URL: "https://botimqgumvrmpvfdtaqj.supabase.co",
        VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fake" },
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /Android release requires/);
  }
});
