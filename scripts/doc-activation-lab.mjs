import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { labClient, labUrl, newLabUser, readOne } from "./doc-lab.mjs";
import { writeRecord } from "../src/lib/recordTransport.js";

const cli = new URL("./doc-access.mjs", import.meta.url);
const marker = "Fixture attivazione Doc";
const failure = result => ({
  status: result.status,
  code: result.error?.code,
});

function runCli(account, command, args, expectSuccess = true) {
  const result = spawnSync(process.execPath, [cli.pathname, account.login.email, command, ...args], {
    input: account.login.password,
    encoding: "utf8",
    timeout: 20_000,
    env: {
      ...process.env,
      KAIZEN_API_URL: labUrl,
      KAIZEN_PUBLIC_KEY: process.env.KAIZEN_LAB_PUBLIC_KEY,
    },
  });
  if (!expectSuccess) {
    assert.equal(result.status, 1, "Il comando doveva essere rifiutato");
    return result.stderr.trim();
  }
  assert.equal(result.status, 0, result.stderr.trim() || "CLI Doc non completato");
  return JSON.parse(result.stdout);
}

async function enroll(owner, doc) {
  const container = process.argv.slice(2).find(arg => !arg.startsWith("--"));
  const statement = `insert into public.kaizen_doc_access (owner_id, doc_id)
    select o.id, d.id from auth.users o cross join auth.users d
    where o.id = '${owner.owner}' and d.id = '${doc.owner}'
      and o.email like '%@example.test' and d.email like '%@example.test';`;
  if (container) {
    assert.match(container, /^kaizen-activation-[a-z0-9-]+$/);
    const result = spawnSync("docker", ["exec", "-i", container, "psql",
      "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"], {
      input: statement,
      encoding: "utf8",
      timeout: 10_000,
    });
    assert.ok(result.status === 0 && result.stdout.includes("INSERT 0 1"),
      "Abbinamento sintetico non inserito nel container di laboratorio");
    return;
  }
  assert.ok(process.stdin.isTTY, "Per l’abbinamento manuale serve un terminale.");
  console.log("Eseguire sul PostgreSQL effimero:", statement);
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  try {
    await prompt.question("Premere Invio dopo INSERT 0 1. ");
  } finally {
    prompt.close();
  }
}

async function run(fixtures) {
  const [owner, doc, other] = await Promise.all(Array.from({ length: 3 }, () => newLabUser()));
  await enroll(owner, doc);
  const ownerId = owner.owner;
  const actionId = "doc-activation-" + randomUUID();
  const date = new Date().toISOString();
  const makeRow = (collection, id, fields = {}, user = owner) => ({
    user_id: user.owner, collection, id, version: 1, deleted_at: null,
    data: { id, createdAt: date, updatedAt: date, ...fields },
  });
  const seed = async (collection, id, fields, user = owner) => {
    const row = makeRow(collection, id, fields, user);
    await writeRecord(user.client, row, 0);
    return row;
  };
  const read = (client, collection, id, workspace = ownerId) => client.rpc("kaizen_doc_read", {
    p_owner: workspace, p_collection: collection, p_id: id,
  });
  const write = (client, collection, id, version, operation, payload, workspace = ownerId) =>
    client.rpc("kaizen_doc_write", {
      p_owner: workspace, p_collection: collection, p_id: id, p_expected_version: version,
      p_operation: operation, ...(payload === undefined ? {} : { p_data: payload }),
    });

  assert.deepEqual(runCli(doc, "identity", []), { userId: doc.owner });
  assert.deepEqual(runCli(doc, "access", []), [{ owner_id: ownerId, doc_id: doc.owner, enabled: false }]);
  for (const client of [owner.client, doc.client, other.client]) {
    assert.equal((await read(client, "nextActions", actionId)).error?.code, "42501");
  }
  assert.ok((await read(labClient(), "nextActions", actionId)).error);
  assert.match(runCli(other, "grant", [ownerId, doc.owner, "--confirm"], false), /login.*proprietario/i);
  const consent = [ownerId, doc.owner, "--confirm"];
  assert.equal(runCli(owner, "grant", consent).enabled, true);
  const token = (await doc.client.auth.getSession()).data.session.access_token;
  assert.equal((await read(doc.client, "nextActions", actionId, other.owner)).error?.code, "42501");
  assert.equal((await write(doc.client, "nextActions", actionId, 0, "put",
    { id: actionId }, other.owner)).error?.code, "42501");
  const managed = await doc.client.from("kaizen_doc_access").update({ enabled: false })
    .eq("doc_id", doc.owner).select("enabled");
  assert.ifError(managed.error);
  assert.deepEqual(managed.data, []);
  assert.ok((await doc.client.from("kaizen_doc_access").insert({
    owner_id: doc.owner, doc_id: other.owner, enabled: true,
  })).error);
  console.log("PASS consenso proprietario, identità ordinaria e isolamento workspace");

  const file = join(fixtures, "action.json");
  writeFileSync(file, JSON.stringify({
    id: actionId, title: marker, description: "", completed: false, completedAt: null,
  }));
  assert.deepEqual(runCli(doc, "put", [ownerId, "nextActions", actionId, "0", file]), { version: 1 });
  assert.equal(runCli(doc, "get", [ownerId, "nextActions", actionId])[0].data.title, marker);
  // Child process: password via pipe, a fresh ordinary login and one fixture read.
  assert.deepEqual(runCli(doc, "smoke-read", [ownerId, actionId]), { ok: true, check: "doc-read" });
  const owned = await readOne(owner.client, ownerId, "nextActions", actionId);
  assert.equal(owned.version, 1);
  assert.equal(await readOne(doc.client, ownerId, "nextActions", actionId), null);
  assert.equal(await readOne(other.client, ownerId, "nextActions", actionId), null);

  const ownerUpdate = { ...owned, data: { ...owned.data, description: "Modifica dall’app proprietaria" }, version: 2 };
  await writeRecord(owner.client, ownerUpdate, 1);
  assert.match(runCli(doc, "put", [ownerId, "nextActions", actionId, "1", file], false), /PT409/);
  assert.deepEqual(runCli(doc, "complete", [ownerId, "nextActions", actionId, "2"]), { version: 3 });
  const completed = await readOne(owner.client, ownerId, "nextActions", actionId);
  assert.equal(completed.data.completed, true);
  assert.ok(Number.isFinite(Date.parse(completed.data.completedAt)));
  assert.equal(completed.data.description, ownerUpdate.data.description);
  assert.deepEqual(runCli(doc, "complete", [ownerId, "nextActions", actionId, "3"]), { version: 3 });

  const calendar = await seed("calendarItems", randomUUID(), {
    title: "Calendario sintetico", date: "2030-01-01", allDay: true,
    sourceCollection: "nextActions", sourceTaskId: actionId, sourceProjectId: null,
  });
  const rawDelete = await doc.client.from("kaizen_records").delete()
    .eq("user_id", ownerId).eq("collection", "nextActions").eq("id", actionId).select("id");
  assert.ifError(rawDelete.error);
  assert.deepEqual(rawDelete.data, []);

  assert.deepEqual(runCli(doc, "delete", [ownerId, "nextActions", actionId, "3"]), { version: 4 });
  const tombstone = await readOne(owner.client, ownerId, "nextActions", actionId);
  assert.ok(tombstone.deleted_at);
  assert.deepEqual(tombstone.data, completed.data);
  assert.ok(runCli(doc, "get", [ownerId, "nextActions", actionId])[0].deleted_at);
  const detached = await readOne(owner.client, ownerId, calendar.collection, calendar.id);
  assert.equal(detached.version, 2);
  assert.equal(detached.data.sourceTaskId, null);
  assert.equal(detached.data.title, calendar.data.title);
  const protectedAction = await seed("nextActions", randomUUID(), { title: "Riferimento rinviato" });
  await seed("somedayMaybe", randomUUID(), { sourceCollection: "nextActions", sourceTaskId: protectedAction.id });
  assert.equal((await write(doc.client, protectedAction.collection, protectedAction.id, 1, "delete")).error?.code, "PT409");
  const projectAction = await seed("projectActions", randomUUID(), { title: "Promossa", showInNextActions: true });
  assert.equal((await write(doc.client, projectAction.collection, projectAction.id, 1, "delete")).data, 2);
  const hidden = await readOne(owner.client, ownerId, projectAction.collection, projectAction.id);
  assert.equal(hidden.deleted_at, null);
  assert.equal(hidden.data.showInNextActions, false);
  console.log("PASS CLI, CAS proprietario→Doc, completamento, tombstone e azioni collegate");

  for (const [collection, payload] of Object.entries({
    inboxItems: { originalText: "Fixture Inbox", status: "open" },
    calendarItems: { title: "Fixture Calendario", date: "2030-01-01" },
    projects: { title: "Fixture Obiettivo", progressTracking: "quantitative", currentValue: 0, targetValue: 5 },
    projectActions: { title: "Fixture Azione di progetto" },
    habits: { name: "Fixture Abitudine", status: "active", type: "boolean" },
    archiveItems: { title: "Fixture Archivio", content: "Test" },
    sectionNotes: { section: "oneiros", title: "Fixture Oneiros", content: "Test" },
  })) {
    const id = randomUUID();
    const created = await write(doc.client, collection, id, 0, "put", { ...payload, id });
    assert.deepEqual(failure(created), { status: 200, code: undefined }, collection);
    assert.equal(created.data, 1);
    const row = (await read(doc.client, collection, id)).data[0];
    const update = collection === "projects" ? { targetValue: 6 } : { description: "Test aggiornato" };
    assert.equal((await write(doc.client, collection, id, 1, "put", { ...row.data, ...update })).data, 2);
    if (collection === "sectionNotes") {
      assert.equal((await write(doc.client, collection, id, 2, "put", { ...row.data, section: "journal" })).error?.code, "42501");
    }
    if (collection === "projects") {
      assert.equal((await write(doc.client, collection, id, 2, "put", { ...row.data, currentValue: 2 })).error?.code, "42501");
    }
  }
  const habit = await seed("habits", randomUUID(), { name: "Con storico", type: "boolean" });
  await seed("habitLogs", randomUUID(), { habitId: habit.id, completed: true });
  assert.equal((await write(doc.client, "habits", habit.id, 1, "put",
    { ...habit.data, type: "quantitative" })).error?.code, "PT409");
  const journal = await seed("sectionNotes", randomUUID(), { section: "journal", content: "Journal sintetico" });
  assert.equal((await read(doc.client, "sectionNotes", journal.id)).data[0].data.content, journal.data.content);
  assert.equal((await write(doc.client, "sectionNotes", journal.id, 1, "put",
    { ...journal.data, section: "oneiros" })).error?.code, "PT409");
  const unknownNote = await seed("sectionNotes", randomUUID(), { section: "legacy" });
  assert.deepEqual((await read(doc.client, "sectionNotes", unknownNote.id)).data, []);
  for (const [collection, inScope] of Object.entries({
    notes: true, journalAnalyses: true, habitLogs: true, areas: true,
    waitingFor: false, somedayMaybe: false, legacyCompletions: false,
  })) {
    const row = await seed(collection, randomUUID(), { value: "Fixture sintetica" });
    const response = await read(doc.client, collection, row.id);
    assert.ifError(response.error);
    assert.equal(response.data.length, Number(inScope));
    assert.equal((await write(doc.client, collection, row.id, 1, "put", row.data)).error?.code, "42501");
    assert.equal((await write(doc.client, collection, randomUUID(), 0, "put", row.data)).error?.code, "42501");
  }
  const withAttachment = await seed("archiveItems", randomUUID(), {
    title: "Allegato sintetico", attachments: [{ path: ownerId + "/fixture.bin" }],
  });
  assert.equal((await write(doc.client, "archiveItems", withAttachment.id, 1, "put",
    { ...withAttachment.data, attachments: [] })).error?.code, "42501");
  assert.equal((await write(doc.client, "archiveItems", withAttachment.id, 1, "put",
    { ...withAttachment.data, title: "Solo testo" })).data, 2);
  assert.equal((await doc.client.from("kaizen_sync_state").insert({ user_id: doc.owner })).error?.code, "42501");
  assert.equal((await doc.client.from("kaizen_records").insert(makeRow("nextActions", randomUUID(), {}, doc))).error?.code, "42501");
  assert.ifError((await owner.client.from("kaizen_sync_state").upsert({ user_id: ownerId })).error);
  assert.deepEqual((await doc.client.from("kaizen_sync_state").select("user_id")).data, []);
  console.log("PASS mapping, Journal/Oneiros, progressi, allegati e metadati protetti");

  assert.equal(runCli(owner, "revoke", consent).enabled, false);
  assert.ok((await doc.client.auth.getSession()).data.session.access_token === token, "La sessione Doc deve essere la stessa");
  assert.equal((await read(doc.client, "nextActions", actionId)).error?.code, "42501");
  assert.equal((await write(doc.client, "nextActions", protectedAction.id, 1, "complete")).error?.code, "42501");
  assert.equal((await readOne(owner.client, ownerId, "nextActions", actionId)).version, 4);
  assert.equal((await doc.client.from("kaizen_records").insert(makeRow("nextActions", randomUUID(), {}, doc))).error?.code, "42501");
  console.log("PASS revoca al ritorno della conferma, stesso JWT senza refresh");

  if (process.argv.includes("--storage")) {
    const path = `${ownerId}/${randomUUID()}/fixture.bin`;
    const bucket = owner.client.storage.from("archive-attachments");
    assert.ifError((await bucket.upload(path, new Uint8Array([1, 2, 3]))).error);
    try {
      assert.ok((await doc.client.storage.from("archive-attachments").download(path)).error);
      assert.ok((await doc.client.storage.from("archive-attachments")
        .upload(`${doc.owner}/fixture.bin`, new Uint8Array([1]))).error);
    } finally {
      assert.ifError((await bucket.remove([path])).error);
    }
    console.log("PASS bucket privato con API Storage di laboratorio");
  }
}

const fixtures = mkdtempSync(join(tmpdir(), "kaizen-activation-"));
try {
  await run(fixtures);
} catch (error) {
  console.error("FAIL", error.code || error.name, error.message);
  process.exitCode = 1;
} finally {
  rmSync(fixtures, { recursive: true, force: true });
}
