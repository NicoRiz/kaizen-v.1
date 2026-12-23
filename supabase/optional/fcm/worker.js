import { profile } from "./profile.js";
const { origin, packageName } = profile;
const headers = {
  "Access-Control-Allow-Origin":origin,
  "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods":"POST, OPTIONS",
  "Cache-Control":"private, no-store",
};
// Discard malformed calls before any DB work. Per-isolate burst protection
// limits even well-formed guesses. The DB imposes the global issuance limit.
const permit = /^Bearer ([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})$/;
let windowEnd = 0, checks = 0;
function admit() {
  const now = Date.now();
  if (now >= windowEnd) { windowEnd = now + 1000; checks = 0; }
  return ++checks <= 16;
}

export async function handle(request, { config, authenticate, rpc, accessToken, send, now = Date.now }) {
  const end = status => new Response(null, { status, headers });
  const path = new URL(request.url).pathname;
  try {
    if (path.endsWith("/config")) {
      if (request.headers.get("origin") !== origin) return end(403);
      if (request.method === "OPTIONS") return end(204);
      if (request.method !== "POST") return end(405);
      if (!await authenticate(request.headers.get("authorization"))) return end(401);
      const { project, sender, app, key, senderConfigured } = config();
      return Response.json({ project, sender, app, key, senderConfigured, packageName }, { headers });
    }
    if (!path.endsWith("/send") || request.method !== "POST") return end(404);
    const ticket = permit.exec(request.headers.get("authorization") || "")?.[1];
    if (!ticket || new URL(request.url).search || request.headers.has("transfer-encoding") ||
        (request.headers.get("content-length") ?? (request.body ? "unknown" : "0")) !== "0") return end(403);
    if (!admit()) return end(429);
    const { project, senderConfigured } = config();
    if (senderConfigured === false) return end(503);
    const job = await rpc("exchange", { p_ticket:ticket });
    if (!job) return end(204);
    const oauth = await accessToken();
    // OAuth may take seconds. Invalidate moved, completed and revoked work
    // immediately before handing it to the provider.
    const current = await rpc("confirm", { p_receipt:job.receipt });
    if (!current) return end(204);
    const { token, binding, delivery, zone } = current;
    const response = await send("https://fcm.googleapis.com/v1/projects/" + project + "/messages:send", {
      method:"POST", redirect:"error", signal:AbortSignal.timeout(6000),
      headers:{ Authorization:"Bearer " + oauth, "Content-Type":"application/json" },
      body:JSON.stringify({message:{
        token,
        android:{ priority:"high", ttl:"90s", restricted_package_name:packageName },
        data:{ binding, delivery, zone, until:String(now()+90000) },
      }}),
    });
    const result = await response.json();
    const gone = response.status === 404 && result.error?.details?.some(e => e.errorCode === "UNREGISTERED");
    const accepted = response.ok && typeof result.name === "string";
    if (accepted || gone) await rpc("finish", { p_receipt:job.receipt, p_status:gone ? 410 : 200 });
    return end(accepted || gone ? 204 : 503);
  } catch { return end(503); }
}
