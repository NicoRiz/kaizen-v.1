import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { createClient } from "@supabase/supabase-js";

const loopback = /^http:\/\/127\.0\.0\.1:\d+$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const usage = `node scripts/doc-access.mjs <email> <command> [args]
  identity
  access
  grant|revoke <owner-uuid> <doc-uuid> --confirm
  list <owner-uuid> <collection> [after-id]
  get <owner-uuid> <collection> <id>
  put <owner-uuid> <collection> <id> <expected-version> <json-file>
  complete|delete <owner-uuid> <collection> <id> <expected-version>
  smoke-read <owner-uuid> <synthetic-next-action-id>
`;

function config(synthetic) {
  const url = process.env.KAIZEN_API_URL || process.env.KAIZEN_LAB_URL;
  const key = process.env.KAIZEN_PUBLIC_KEY || process.env.KAIZEN_LAB_PUBLIC_KEY;
  const parsed = new URL(url);
  if (
    (synthetic && !loopback.test(url)) ||
    (!loopback.test(url) && (parsed.protocol !== "https:" || parsed.origin !== url))
  ) throw Error("KAIZEN_API_URL: usare un’origine HTTPS o il loopback del laboratorio.");

  const anon = key?.startsWith("eyJ") &&
    JSON.parse(Buffer.from(key.split(".")[1], "base64url")).role === "anon";
  if (!key?.startsWith("sb_publishable_") && !anon) {
    throw Error("Serve la chiave pubblicabile o anon del progetto.");
  }
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: (request, options) => fetch(request, { ...options, redirect: "error" }),
    },
  });
}

async function readPassword(synthetic) {
  if (!process.stdin.isTTY) {
    if (!synthetic) throw Error("Il login operativo richiede un terminale interattivo.");
    // A local lab harness can hand the synthetic password through a private pipe.
    return readFileSync(0, "utf8").replace(/\r?\n$/, "");
  }
  const output = new Writable({ write(_chunk, _encoding, done) { done(); } });
  const readline = createInterface({ input: process.stdin, output, terminal: true });
  process.stderr.write("Password Kaizen (nascosta): ");
  try {
    return await readline.question("");
  } finally {
    readline.close();
    process.stderr.write("\n");
  }
}

function checked({ data, error }, action) {
  if (error) {
    const code = String(error.code || error.status || "errore");
    const safeCode = /^[A-Za-z0-9_]+$/.test(code) ? code : "errore";
    throw Error(`${action} fallita (${safeCode}).`);
  }
  return data;
}

async function main() {
  const [email, command, ...args] = process.argv.slice(2);
  if (!email || email === "--help") {
    console.log(usage);
    return;
  }
  const [owner, collection, id, expected, file] = args;
  const synthetic = command === "smoke-read";
  const fields = {
    identity: [0], access: [0], grant: [3], revoke: [3], list: [2, 3],
    get: [3], put: [5], complete: [4], delete: [4], "smoke-read": [2],
  };
  if (!Object.hasOwn(fields, command) || !fields[command].includes(args.length)
      || (args.length && !uuid.test(owner))) throw Error(usage);
  if (synthetic && (!email.endsWith("@example.test") || !collection.startsWith("doc-activation-"))) {
    throw Error("Lo smoke accetta soltanto identità e fixture sintetiche.");
  }
  const ownerCommand = command === "grant" || command === "revoke";
  if (ownerCommand && (!uuid.test(collection) || owner === collection || id !== "--confirm")) {
    throw Error("Confermare UUID del proprietario e di Doc con --confirm.");
  }
  const client = config(synthetic);
  const lab = loopback.test(process.env.KAIZEN_API_URL || process.env.KAIZEN_LAB_URL)
    && email.endsWith("@example.test");
  const password = await readPassword(lab);
  checked(await client.auth.signInWithPassword({ email, password }), "Login");
  const { user } = checked(await client.auth.getUser(), "Verifica identità");

  if (command === "identity") return { userId: user.id };
  if (command === "access") {
    return checked(await client.from("kaizen_doc_access").select("owner_id,doc_id,enabled"), "Lettura deleghe");
  }
  if (ownerCommand) {
    if (user.id !== owner) throw Error("Il login deve appartenere al proprietario indicato.");
    const changed = checked(await client.from("kaizen_doc_access")
      .update({ enabled: command === "grant" }).eq("owner_id", owner).eq("doc_id", collection)
      .select("owner_id,doc_id,enabled").maybeSingle(), "Consenso");
    if (!changed) throw Error("Abbinamento Doc assente.");
    return changed;
  }
  if (synthetic) {
    const rows = checked(await client.rpc("kaizen_doc_read", {
      p_owner: owner, p_collection: "nextActions", p_id: collection, p_limit: 1,
    }), "Smoke");
    if (rows.length !== 1 || rows[0].deleted_at || rows[0].data?.title !== "Fixture attivazione Doc") {
      throw Error("Fixture sintetica non visibile.");
    }
    return { ok: true, check: "doc-read" };
  }
  if (command === "list" || command === "get") {
    return checked(await client.rpc("kaizen_doc_read", {
      p_owner: owner, p_collection: collection,
      ...(command === "get" ? { p_id: id } : { p_after: id ?? null }),
    }), "Lettura record");
  }

  const version = Number(expected);
  if (!/^\d+$/.test(expected) || !Number.isInteger(version) || version >= 2_147_483_647) {
    throw Error("Versione attesa non valida.");
  }
  let payload;
  if (command === "put") {
    try {
      payload = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      throw Error("Il file deve contenere un oggetto JSON leggibile.");
    }
  }
  return { version: checked(await client.rpc("kaizen_doc_write", {
    p_owner: owner, p_collection: collection, p_id: id, p_expected_version: version,
    p_operation: command, ...(file ? { p_data: payload } : {}),
  }), "Scrittura CAS") };
}

main().then(result => {
  if (result !== undefined) console.log(JSON.stringify(result));
}).catch(error => {
  // SDK/transport errors are translated at the call site without response bodies.
  console.error(error instanceof TypeError || error instanceof SyntaxError
    ? "Configurazione o connessione Kaizen non valida."
    : error.message);
  process.exitCode = 1;
});
