// Disposable loopback GoTrue + PostgREST + PostgreSQL, with the repository's RLS policies.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { pullRecords, writeRecord } from "../src/lib/recordTransport.js";
import {
  mergeQueuedRecords,
  reconcileSyncRecords,
} from "../src/lib/syncCore.js";

const url = "http://127.0.0.1:55435";
const client = () =>
  createClient(url, "synthetic-public-lab", {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
const app = client(),
  agent = client(),
  other = client();
const credentials = () => ({
  email: randomUUID() + "@example.test",
  password: randomUUID(),
});
const login = credentials();
const signup = await app.auth.signUp(login);
assert.ifError(signup.error);
assert.ifError((await agent.auth.signInWithPassword(login)).error);
assert.ifError((await other.auth.signUp(credentials())).error);
const user = (await app.auth.getUser()).data.user.id;
const userB = (await other.auth.getUser()).data.user.id;
const base = {
  user_id: user,
  collection: "nextActions",
  id: "shared",
  data: { title: "base" },
  version: 1,
};
await writeRecord(app, base, 0);
const edit = (title) => ({ ...base, version: 2, data: { title } });
const results = await Promise.allSettled([
  writeRecord(agent, edit("agent"), 1),
  writeRecord(app, edit("app"), 1),
]);
assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
const remote = await pullRecords(app, user, () => {}, 2);
const loser = results[0].status === "rejected" ? "agent" : "app";
const reconcile = (intent, rows) =>
  reconcileSyncRecords({
    queue: mergeQueuedRecords([], [intent]),
    remoteRecords: rows,
  });
const plan = reconcile(edit(loser), remote);
assert.equal(plan.conflicts.length, 1);
for (const op of plan.queue)
  await writeRecord(app, { ...op.record, user_id: user }, op.expectedVersion);
const done = {
  ...base,
  version: 3,
  data: { title: remote[0].data.title, completed: true },
};
await writeRecord(app, done, 2);
assert.equal(
  reconcile(done, await pullRecords(app, user, () => {})).queue.length,
  0,
);
await writeRecord(
  app,
  { ...done, deleted_at: new Date().toISOString(), version: 4 },
  3,
);
for (let i = 0; i < 19; i++)
  await writeRecord(app, { ...base, id: "fixture-" + i }, 0);
const pages = await pullRecords(agent, user, () => {}, 2);
assert.equal(pages.length, 21);
assert.ok(pages.find((row) => row.id === "shared").deleted_at);
await writeRecord(other, { ...base, user_id: userB, collection: "journalAnalyses", id: "private-b", data: { summary: "synthetic private journal" } }, 0);
const own = await other.from("kaizen_records").select("id");
assert.ifError(own.error);
assert.deepEqual(own.data, [{ id: "private-b" }]);
assert.equal((await pullRecords(app, user, () => {})).length, 21);
console.log(
  "PASS: authenticated concurrent CAS, conflict copy, confirmation replay, complete, soft delete, eleven pages and RLS owner visibility.",
);
