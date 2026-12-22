import { supabase } from "./supabaseClient.js";
import { storageOwner } from "../utils/accountStorage.js";
import { readStorage, writeStorage } from "../utils/storage.js";
import { REMINDER_STORAGE_KEY } from "./reminders.js";

const publicKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
const stateKey = "kaizen:v1:push-device";
const bindingPath = "/kaizen-push-binding";
export const pushAvailable = Boolean(publicKey && supabase && globalThis.Notification && globalThis.PushManager && navigator.serviceWorker);

async function clearBinding() {
  const cache = await caches.open("kaizen-push");
  await cache.delete(bindingPath);
  const worker = await navigator.serviceWorker.getRegistration();
  if (worker) {
    const notifications = await worker.getNotifications({ tag: "kaizen-reminders" });
    notifications.forEach(notification => notification.close());
    const subscription = await worker.pushManager?.getSubscription();
    if (subscription) await subscription.unsubscribe();
  }
}

export async function revokePush() {
  return navigator.locks.request("kaizen:push-sync", async () => {
    const device = readStorage(stateKey, null);
    if (!device) return;
    // An unavailable push provider must not prevent server-side revocation.
    await clearBinding().catch(() => {});
    const { error } = await supabase.rpc("kaizen_push_revoke", { p_device: device });
    if (error) throw error;
    writeStorage(stateKey, null);
  });
}

export async function disconnectPush() {
  const settings = readStorage(REMINDER_STORAGE_KEY, null);
  if (settings?.push) writeStorage(REMINDER_STORAGE_KEY, { ...settings, push: false, system: false });
  await revokePush();
}

export async function syncPush(settings, subscribe = false) {
  return navigator.locks.request("kaizen:push-sync", async () => {
    const worker = await navigator.serviceWorker.ready;
    const { data, error } = await supabase.auth.getSession();
    if (error || data.session?.user?.id !== storageOwner || !storageOwner) throw new Error("Account");
    let device = readStorage(stateKey, null);
    let subscription = await worker.pushManager.getSubscription();
    const cache = await caches.open("kaizen-push");
    const previous = await (await cache.match(bindingPath))?.json();
    if (subscribe && subscription && (!device || previous?.device !== device)) {
      await clearBinding();
      subscription = null;
    }
    if (!subscription && subscribe) {
      subscription = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey });
    }
    if (!subscription || (!subscribe && (!device || (previous && previous.device !== device)))) throw new Error("Subscription");
    device ||= crypto.randomUUID();
    if (!writeStorage(stateKey, device)) throw new Error("Storage");
    const { rules, quiet, quietStart, quietEnd } = settings;
    const result = await supabase.rpc("kaizen_push_register", {
      p_device: device, p_subscription: subscription.toJSON(),
      p_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      p_config: { rules, quiet, quietStart, quietEnd },
    });
    if (result.error) throw result.error;
    const recent = previous?.device === device ? previous.recent : [];
    await cache.put(bindingPath, Response.json({ device, quiet, quietStart, quietEnd, recent }));
  });
}
