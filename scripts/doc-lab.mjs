import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { writeRecord } from "../src/lib/recordTransport.js";

export const labUrl = process.env.KAIZEN_LAB_URL || "http://127.0.0.1:55435";
const publicKey = process.env.KAIZEN_LAB_PUBLIC_KEY;
const auth = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false };

export function labClient() {
  assert.match(labUrl, /^http:\/\/127\.0\.0\.1:\d+$/,
    "Usare soltanto il laboratorio isolato su loopback.");
  const legacyAnon = publicKey?.startsWith("eyJ") &&
    JSON.parse(Buffer.from(publicKey.split(".")[1], "base64url")).role === "anon";
  assert.ok(publicKey?.startsWith("sb_publishable_") || legacyAnon,
    "KAIZEN_LAB_PUBLIC_KEY deve essere una chiave pubblicabile o anon.");
  return createClient(labUrl, publicKey, { auth });
}

export async function newLabUser() {
  const login = {
    email: randomUUID() + "@example.test",
    password: randomBytes(24).toString("base64url"),
  };
  const provision = labClient();
  assert.ifError((await provision.auth.signUp(login)).error);
  const client = labClient();
  assert.ifError((await client.auth.signInWithPassword(login)).error);
  const { data, error } = await client.auth.getUser();
  assert.ifError(error);
  assert.equal(data.user.email, login.email);
  return { client, login, owner: data.user.id };
}

export async function readOne(client, owner, collection, id) {
  const { data, error } = await client.from("kaizen_records")
    .select("user_id,collection,id,data,version,deleted_at")
    .eq("user_id", owner).eq("collection", collection).eq("id", id).maybeSingle();
  assert.ifError(error);
  return data;
}

function watch(client, owner, id) {
  let ready, arrived, rejectReady;
  const subscribed = new Promise((resolve, reject) => {
    ready = resolve;
    rejectReady = reject;
  });
  const change = new Promise(resolve => { arrived = resolve; });
  client.channel("doc-" + id)
    .on("postgres_changes", {
      event: "INSERT", schema: "public", table: "kaizen_records",
      filter: `user_id=eq.${owner}`,
    }, ({ new: row }) => { if (row.id === id) arrived(row); })
    .subscribe(status => {
      if (status === "SUBSCRIBED") ready();
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        rejectReady(Error("Realtime " + status));
      }
    });
  return { subscribed, change };
}

function within(promise, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Error("Timeout: " + label)), 15000);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function checkAttachment(client, other, owner) {
  const path = `${owner}/${randomUUID()}/fixture.bin`;
  const file = Buffer.from([0, 9, 13, 200, 255, 48]);
  const bucket = client.storage.from("archive-attachments");
  const upload = async bytes => {
    assert.ifError((await bucket.upload(path, bytes, {
      contentType: "application/octet-stream", upsert: false,
    })).error);
  };
  const download = async () => {
    const { data, error } = await bucket.download(path);
    assert.ifError(error);
    return Buffer.from(await data.arrayBuffer());
  };
  await upload(file);
  try {
    const copy = await download();
    const hash = bytes => createHash("sha256").update(bytes).digest("hex");
    assert.deepEqual(copy, file);
    assert.ok((await other.storage.from("archive-attachments").download(path)).error);
    assert.ifError((await bucket.remove([path])).error);
    assert.ok((await bucket.download(path)).error);
    await upload(copy);
    const restored = await download();
    assert.deepEqual(restored, file);
    assert.equal(hash(restored), hash(file));
    assert.ok((await other.storage.from("archive-attachments").download(path)).error);
    console.log("PASS Storage privato, copia e ripristino byte/SHA-256");
  } finally {
    assert.ifError((await bucket.remove([path])).error);
  }
}

async function run() {
  const { client, owner, login } = await newLabUser();
  const { client: other } = await newLabUser();
  const services = process.argv.includes("--services");
  const realtime = services || process.argv.includes("--realtime");
  const storage = services || process.argv.includes("--storage");
  const guard = process.argv.includes("--guard");
  const collections = ["nextActions", "calendarItems"];
  for (const collection of collections) {
    const id = randomUUID();
    const read = () => readOne(client, owner, collection, id);
    const belongsToOther = () => readOne(other, owner, collection, id);
    const normalize = row => row?.deleted_at
      ? { ...row, deleted_at: new Date(row.deleted_at).toISOString() }
      : row;
    const check = async expected => {
      assert.deepEqual(normalize(await read()), normalize(expected));
      assert.equal(await belongsToOther(), null);
    };
    const timestamp = new Date().toISOString();
    const data = {
      id, title: "Fixture Doc", description: "", createdAt: timestamp, updatedAt: timestamp,
      ...(collection === "nextActions"
        ? { completed: false, completedAt: null }
        : { date: timestamp.slice(0, 10), allDay: true, startTime: null, endTime: null }),
    };
    const base = { user_id: owner, collection, id, version: 1, data, deleted_at: null };
    await check(null);
    const listener = realtime && collection === "nextActions" ? labClient() : null;
    try {
      let stream;
      if (listener) {
        assert.ifError((await listener.auth.signInWithPassword(login)).error);
        stream = watch(listener, owner, id);
        await within(stream.subscribed, "join WebSocket");
      }
      await writeRecord(client, base, 0);
      await check(base);
      if (stream) {
        const event = await within(stream.change, "evento INSERT WebSocket");
        assert.equal(event.data.title, base.data.title);
        assert.equal(event.user_id, owner);
        assert.equal(event.version, 1);
        console.log("PASS Supabase Realtime PostgreSQL INSERT via WebSocket");
      }
    } finally {
      if (listener) await listener.removeAllChannels();
    }
    let current = await read();
    async function update(changes) {
      const expected = current.version;
      const next = { ...current, ...changes, version: expected + 1 };
      await writeRecord(client, next, expected);
      await check(next);
      current = await read();
    }
    await update({ data: { ...current.data, title: "Fixture Doc aggiornata" } });
    await assert.rejects(
      writeRecord(client, { ...base, version: 3 }, 1),
      error => error.code === "KAIZEN_VERSION_CONFLICT",
    );
    await check(current);
    await assert.rejects(
      writeRecord(other, { ...current, version: current.version + 1 }, current.version),
      error => error.code === "KAIZEN_VERSION_CONFLICT",
    );
    await check(current);
    if (guard) {
      const equal = await client.from("kaizen_records")
        .update({ version: current.version, expected_version: current.version })
        .eq("user_id", owner).eq("collection", collection).eq("id", id);
      assert.equal(equal.error?.code, "PT409");
      await check(current);
      for (const version of [current.version, current.version + 1]) {
        const result = await client.from("kaizen_records").update({ version })
          .eq("user_id", owner).eq("collection", collection).eq("id", id);
        assert.equal(result.error?.code, "PT409");
        await check(current);
      }
      const oldUpsert = await client.from("kaizen_records").upsert(
        { ...current, version: current.version + 1 },
        { onConflict: "user_id,collection,id" },
      );
      assert.equal(oldUpsert.error?.code, "PT409");
      await check(current);
      if (collection === "nextActions") {
        const siblingId = randomUUID();
        const sibling = { ...base, id: siblingId, data: { ...base.data, id: siblingId } };
        await writeRecord(client, sibling, 0);
        const batch = await client.from("kaizen_records")
          .update({ version: current.version + 1, expected_version: current.version })
          .eq("user_id", owner).eq("collection", collection).in("id", [id, siblingId]);
        assert.equal(batch.error?.code, "PT409");
        await check(current);
        assert.deepEqual(await readOne(client, owner, collection, siblingId), sibling);
        await writeRecord(client, { ...sibling, version: 2, deleted_at: timestamp }, 1);
      }
    }
    if (collection === "nextActions") {
      await update({ data: { ...current.data, completed: true, completedAt: timestamp } });
    }
    await update({ deleted_at: new Date().toISOString() });
    const active = await client.from("kaizen_records").select("id")
      .eq("user_id", owner).eq("collection", collection).eq("id", id).is("deleted_at", null);
    assert.ifError(active.error);
    assert.deepEqual(active.data, []);
    await check(current);
    console.log(`PASS ${collection} lettura/creazione/modifica/${collection === "nextActions" ? "completamento/" : ""}tombstone, CAS e RLS`);
  }
  if (guard) console.log("PASS barriera versioni, update senza base, upsert precedente e rollback del batch");
  const journal = {
    user_id: owner, collection: "journalAnalyses", id: randomUUID(), version: 1,
    data: { summary: "Journal sintetico senza chiamate AI" }, deleted_at: null,
  };
  await writeRecord(client, journal, 0);
  assert.deepEqual(await readOne(client, owner, journal.collection, journal.id), journal);
  assert.equal(await readOne(other, owner, journal.collection, journal.id), null);
  console.log("PASS Journal sintetico privato");
  if (storage) await checkAttachment(client, other, owner);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run().catch(error => {
    console.error("FAIL", error.code || error.name || "Kaizen", error.message);
    process.exitCode = 1;
  });
}
