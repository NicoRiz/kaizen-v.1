import { importPKCS8, SignJWT } from "npm:jose@6.1.0";
import { androidClient } from "./client.ts";
import { handle } from "./worker.js";

const url = "https://botimqgumvrmpvfdtaqj.supabase.co";
const apikey = Deno.env.get("SUPABASE_ANON_KEY")!;
const endpoint = "https://oauth2.googleapis.com/token";
function config() {
  if (Deno.env.get("SUPABASE_URL") !== url) throw new Error("Disabled");
  const old = JSON.parse(Deno.env.get("KAIZEN_FCM_TEST") || "{}");
  const c = androidClient.app ? androidClient : old;
  if (c.project !== "kaizen-sync-demo" || !/^AIza[\w-]{35}$/.test(c.key) ||
      !/^\d{5,20}$/.test(c.sender) || !c.app?.startsWith("1:" + c.sender + ":android:"))
    throw new Error("Android client unavailable");
  const identity = JSON.parse(Deno.env.get("KAIZEN_FCM_SENDER") || "{}");
  const email = identity.client_email ?? old.email;
  const pem = identity.private_key ?? old.pem;
  const senderConfigured = (identity.project_id ?? old.project) === c.project &&
    email === "kaizen-fcm-test@" + c.project + ".iam.gserviceaccount.com" &&
    Boolean(pem?.startsWith("-----BEGIN PRIVATE KEY-----"));
  return { ...c, senderConfigured, email, pem };
}
async function authenticate(authorization: string | null) {
  if (!authorization?.startsWith("Bearer ")) return false;
  const res = await fetch(url + "/auth/v1/user", { headers:{ apikey, authorization }, redirect:"error" });
  return res.ok && Boolean((await res.json()).id);
}
async function rpc(name: string, body: object) {
  const response = await fetch(url + "/rest/v1/rpc/kaizen_fcm_" + name, {
    method:"POST", headers:{ apikey, Authorization:"Bearer " + apikey, "Content-Type":"application/json" },
    body:JSON.stringify(body), redirect:"error", signal:AbortSignal.timeout(3500),
  });
  if (!response.ok) throw new Error("Unavailable");
  return response.status === 204 ? null : response.json();
}
async function accessToken() {
  const { email, pem, senderConfigured } = config();
  if (!senderConfigured) throw new Error("Sender unavailable");
  const assertion = await new SignJWT({ scope:"https://www.googleapis.com/auth/firebase.messaging" })
    .setProtectedHeader({ alg:"RS256" }).setIssuer(email).setAudience(endpoint).setIssuedAt()
    .setExpirationTime("5m").sign(await importPKCS8(pem,"RS256"));
  const r = await fetch(endpoint, {
    method:"POST", redirect:"error", signal:AbortSignal.timeout(4000),
    body:new URLSearchParams({ grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
  });
  if (!r.ok) throw new Error("OAuth");
  const { access_token } = await r.json();
  if (!access_token) throw new Error("OAuth");
  return access_token;
}
Deno.serve(request => handle(request, { config, authenticate, rpc, accessToken, send:fetch }));
