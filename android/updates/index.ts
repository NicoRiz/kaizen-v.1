// Test project only. payload.ts is generated from the same signed preview build.
// Verify sessions with Auth (including asymmetric JWT) before serving static bytes.
import { bundle, revision } from "./payload.ts";
const origin = "https://appassets.androidplatform.net";
const headers = {
  "Access-Control-Allow-Origin": origin,
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "private, no-store",
};
Deno.serve(async request => {
  const fail = (status: number) => new Response(null, { status, headers });
  if (request.headers.get("origin") !== origin) return fail(403);
  if (request.method === "OPTIONS") return fail(204);
  if (request.method !== "POST") return fail(405);
  const authorization = request.headers.get("authorization");
  if (!authorization?.startsWith("Bearer ")) return fail(401);
  const url = Deno.env.get("SUPABASE_URL");
  if (url !== "https://botimqgumvrmpvfdtaqj.supabase.co") return fail(403);
  const auth = await fetch(url + "/auth/v1/user", {
    headers: { authorization, apikey: Deno.env.get("SUPABASE_ANON_KEY")! },
    redirect: "error",
  });
  if (!auth.ok || !(await auth.json()).id) return fail(401);
  const client = await request.json().catch(() => null);
  if (!Number.isSafeInteger(client?.revision)) return fail(400);
  return Response.json(client.revision < revision ? { revision, bundle } : { revision }, { headers });
});
