import { supabase } from "./supabaseClient.js";
import { nativeFcm, nativeRequest } from "./androidReminders.js";
import { storageOwner } from "../utils/accountStorage.js";
import { readStorage, writeStorage } from "../utils/storage.js";
import { REMINDER_STORAGE_KEY } from "./reminders.js";

export const sharingAvailable = Boolean((import.meta.env.KAIZEN_TEST_REV >= 3 || import.meta.env.KAIZEN_NATIVE_PUSH) && supabase);
const bindingKey = "kaizen:v1:fcm-binding";

async function ownerCheck() {
  const { data, error } = await supabase.auth.getSession();
  if (error || !storageOwner || data.session?.user.id !== storageOwner) throw new Error("Owner");
}

async function rpc(name, args) {
  await ownerCheck();
  const { data, error } = await supabase.rpc("kaizen_fcm_" + name, args);
  if (error) throw new Error("Sync failed");
  return data;
}

export async function sharedRules(settings) {
  if (!settings.seeded) await rpc("rules", { p_patch: settings.rules, p_seed: true });
  return rpc("rules", { p_patch: settings.pendingRules || {}, p_seed: false });
}

export async function registerPhone(settings, current) {
  await ownerCheck();
  const { data: config, error } = await supabase.functions.invoke("kaizen-fcm/config", { body: {} });
  if (error || !config?.app || !current()) throw new Error("Configuration");
  const binding = readStorage(bindingKey, null) || crypto.randomUUID();
  if (!writeStorage(bindingKey, binding)) throw new Error("Storage");
  const token = await nativeRequest("register", { binding, config });
  if (!current()) return;
  const { quiet, quietStart, quietEnd, timedEvents } = settings;
  await rpc("register", {
    p_device: binding, p_token: token, p_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    p_config: { quiet, quietStart, quietEnd, timedEvents: Boolean(timedEvents) },
  });
  if (current()) await nativeRequest("arm", { binding });
  return config.senderConfigured === true;
}

export async function revokePhone(logout = false) {
  if (!nativeFcm) return;
  const binding = readStorage(bindingKey, null);
  if (!binding && !logout) return;
  if (logout) {
    const s = readStorage(REMINDER_STORAGE_KEY, null);
    if (s?.fcm) writeStorage(REMINDER_STORAGE_KEY, { ...s, enabled:false, fcm:false, share:false });
  }
  await nativeRequest("clear");
  if (binding) {
    await rpc("revoke", { p_device: binding });
    writeStorage(bindingKey, null);
  }
}
