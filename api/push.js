import { createHash, timingSafeEqual } from "node:crypto";
import postgres from "postgres";
import webpush from "web-push";

let db;

function authorized(request, token) {
  if (!token || token.length < 32) return false;
  const provided = Buffer.from(request.headers.authorization || "");
  const expected = Buffer.from(`Bearer ${token}`);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

export async function dispatch(sql, vapidDetails, send = webpush.sendNotification) {
  // Each claim leases a single device. The same occurrences keep their id on retry.
  for (let attempt = 0; attempt < 8; attempt++) {
    const [job] = await sql`select * from kaizen_push.claim()`;
    if (!job) break;
    const { device_id: device, occurrences, sub, ticket } = job;
    const url = new URL(sub.endpoint);
    const allowed = ["https://fcm.googleapis.com", "https://updates.push.services.mozilla.com", "https://web.push.apple.com"];
    if (!allowed.includes(url.origin) || url.username || url.password) continue;
    const id = createHash("sha256").update(JSON.stringify([device, occurrences])).digest("hex");
    const payload = JSON.stringify({ device, id, expires: Date.now() + 120000 });
    let status;
    try {
      const result = await send(sub, payload, { vapidDetails, TTL: 120, urgency: "normal", timeout: 5000 });
      status = result.statusCode;
    } catch (error) {
      status = error.statusCode || 503;
    }
    await sql`select kaizen_push.finish(${ticket},${status})`;
  }
}

export default async function handler(request, response) {
  const env = process.env;
  if (request.method !== "POST" || !authorized(request, env.KAIZEN_PUSH_TOKEN)) {
    return response.status(403).end();
  }
  if (!env.KAIZEN_PUSH_DB || !env.VAPID_PRIVATE_KEY || !env.VITE_VAPID_PUBLIC_KEY || !env.VAPID_SUBJECT) {
    return response.status(503).end();
  }
  try {
    db ??= postgres(env.KAIZEN_PUSH_DB, { max: 1, prepare: false, ssl: "verify-full", idle_timeout: 10 });
    await dispatch(db, {
      subject: env.VAPID_SUBJECT, publicKey: env.VITE_VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY,
    });
    return response.status(204).end();
  } catch {
    return response.status(503).end();
  }
}
