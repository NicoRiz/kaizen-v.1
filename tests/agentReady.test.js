import test from "node:test";
import assert from "node:assert/strict";
import { writeRecord, pullRecords } from "../src/lib/recordTransport.js";
import {
  mergeQueuedRecords,
  reconcileSyncRecords,
} from "../src/lib/syncCore.js";
import {
  bindAccountStorage,
  getBrowserStorage,
} from "../src/utils/accountStorage.js";

const row = (title, version, deleted_at = null) => ({
  collection: "nextActions",
  id: "fixture",
  version,
  data: { title },
  deleted_at,
  updated_at: "2026-01-01T00:00:00Z",
});

test("collapsed local edits retain the version actually read", () => {
  let queue = mergeQueuedRecords([], [row("first edit", 2)]);
  queue = mergeQueuedRecords(queue, [row("second edit", 3)]);
  const plan = reconcileSyncRecords({
    queue,
    remoteRecords: [row("agent edit", 2)],
  });
  assert.equal(queue[0].expectedVersion, 1);
  assert.deepEqual(
    plan.records.map((r) => r.data.title),
    ["agent edit", "second edit (conflitto conservato)"],
  );
});

test("concurrent soft delete preserves the live edit before conditional tombstone", () => {
  const queue = mergeQueuedRecords([], [row("old", 2, "2026-01-02")]);
  const plan = reconcileSyncRecords({ queue, remoteRecords: [row("new", 2)] });
  assert.deepEqual(
    plan.queue.map((op) => [!!op.record.deleted_at, op.expectedVersion]),
    [
      [false, 0],
      [true, 2],
    ],
  );
  const replay = reconcileSyncRecords({
    queue: plan.queue,
    remoteRecords: plan.records,
  });
  assert.equal(replay.queue.length, 0);
});

test("commit followed by timeout acknowledges equivalent JSONB on reread", () => {
  const local = { ...row("a", 2), data: { title: "x", completed: true } };
  const remote = { ...local, data: { completed: true, title: "x" } };
  assert.deepEqual(
    reconcileSyncRecords({
      queue: mergeQueuedRecords([], [local]),
      remoteRecords: [remote],
    }).queue,
    [],
  );
});

test("mutations select affected row and qualify updates by owner, key and version", async () => {
  const calls = [];
  const query = {
    update() {
      calls.push("update");
      return this;
    },
    eq(k, v) {
      calls.push([k, v]);
      return this;
    },
    select() {
      return { data: [], error: null };
    },
    insert() {
      calls.push("insert");
      return this;
    },
  };
  const client = { from: () => query };
  const item = { ...row("edit", 2), user_id: "user-a" };
  await assert.rejects(writeRecord(client, item, 1), /Versione/);
  assert.deepEqual(calls, [
    "update",
    ["user_id", "user-a"],
    ["collection", "nextActions"],
    ["id", "fixture"],
    ["version", 1],
  ]);
  calls.length = 0;
  await assert.rejects(writeRecord(client, item, 0));
  assert.deepEqual(calls, ["insert"]);
});

test("paged pull includes tombstones, tolerates server page caps and rejects partial results", async () => {
  const fixture = Array.from({ length: 31 }, (_, i) => ({
    ...row("fixture", 1, i % 2 ? null : "2026-01-01"),
    id: String(i),
  }));
  let fail = false;
  const query = {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    order() {
      return this;
    },
    range(start) {
      return {
        data: fail && start > 2 ? [] : fixture.slice(start, start + 2),
        count: fixture.length,
      };
    },
  };
  const client = { from: () => query };
  assert.deepEqual(await pullRecords(client, "a", () => {}, 8), fixture);
  fail = true;
  await assert.rejects(
    pullRecords(client, "a", () => {}, 8),
    /incompleto/,
  );
});

test("account storage keeps private notes, backup and queue separate from legacy", () => {
  const raw = new Map([["legacy", "unattributed"]]);
  const storage = {
    getItem: (k) => raw.get(k) ?? null,
    setItem: (k, v) => raw.set(k, v),
  };
  bindAccountStorage("a", storage);
  const a = getBrowserStorage();
  a.commit([
    ["notes", "A"],
    ["backup", "A"],
    ["queue", "A"],
  ]);
  bindAccountStorage("b", storage);
  const b = getBrowserStorage();
  for (const key of ["legacy", "notes", "backup", "queue"])
    assert.equal(b.getItem(key), null);
  a.setItem("queue", "late A");
  assert.equal(b.getItem("queue"), null);
  assert.equal(raw.get("legacy"), "unattributed");
});

test("guard-aware transport falls back only when the proposed column is absent", async () => {
  const row = { user_id: "a", collection: "nextActions", id: "fixture", data: {}, version: 3 };
  const missingColumn = {
    code: "PGRST204",
    message: "Could not find the 'expected_version' column of 'kaizen_records' in the schema cache",
  };
  const conflict = { code: "PT409", message: "Versione Kaizen in conflitto" };
  const updates = [];
  let response;
  const query = {
    update(data) { updates.push(data); return this; },
    eq() { return this; },
    select() {
      return updates.length === 1 ? { error: response } : { data: [{ id: row.id }] };
    },
  };
  const client = { from: () => query };
  response = missingColumn;
  await writeRecord(client, row, 2);
  assert.equal(updates.length, 2);
  assert.equal(updates[0].expected_version, 2);
  assert.equal(Object.hasOwn(updates[1], "expected_version"), false);
  updates.length = 0;
  response = conflict;
  await assert.rejects(writeRecord(client, row, 2), error => error === conflict);
  assert.equal(updates.length, 1);
});
