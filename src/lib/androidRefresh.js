import { supabase, readCachedSupabaseSession } from "./supabaseClient.js";
import { bindAccountStorage } from "../utils/accountStorage.js";
import { readStorage } from "../utils/storage.js";
import { readSyncQueue, dataFromRecords } from "./syncCore.js";
import { DEFAULT_REMINDERS, REMINDER_STORAGE_KEY, reminderTargets } from "./reminders.js";
import { androidSchedule, publishAndroidSchedule } from "./androidReminders.js";

export function remoteEnabled(settings) {
  return Boolean(supabase && settings.enabled && settings.androidRefresh &&
    (settings.timedEvents || Object.values(settings.rules).some(rule => !rule.paused)));
}

// Android loads a separate document in the same private WebView profile.
// No secrets cross the native channel. A job never mounts the editor, replaces
// the offline cache, flushes the queue, or writes rows on the server.
export async function refreshAndroid() {
  const empty = () => publishAndroidSchedule({ times: [], quietStart: "00:00", quietEnd: "00:00", remote: false });
  try {
    const owner = readCachedSupabaseSession()?.user?.id;
    const current = () => owner && localStorage.getItem("kaizen:verified-owner") === owner &&
      readCachedSupabaseSession()?.user?.id === owner;
    if (!supabase || !current()) return empty();
    bindAccountStorage(owner, localStorage);
    const readSettings = () => ({ ...DEFAULT_REMINDERS, ...readStorage(REMINDER_STORAGE_KEY, {}) });
    const settings = readSettings();
    if (!remoteEnabled(settings)) return empty();
    const { data, error } = await supabase.auth.getUser();
    if (error && ![401, 403].includes(error.status)) throw error;
    if (!current() || data.user?.id !== owner) return empty();
    if (readSyncQueue().length) throw new Error("Pending edits");
    const rows = [];
    // Only scheduling collections. Exclude notes, inbox, archive and backups.
    const selected = new Set(Object.entries(settings.rules).filter(([,r]) => !r.paused)
      .map(([key]) => key.split(":")[0]));
    if (settings.timedEvents) selected.add("calendarItems");
    if (selected.has("habits")) selected.add("habitLogs");
    if (selected.has("projectActions")) selected.add("projects");
    const collections = ["calendarItems", "nextActions", "projectActions", "projects", "habits", "habitLogs"]
      .filter(collection => selected.has(collection));
    if (!collections.length) return empty();
    // JSON projection keeps titles, notes and attachments off the network.
    const fields = ["date", "startTime", "reminderLead", "status", "completed", "habitId", "quantity",
      "projectId", "showInNextActions", "startDate", "archivedAt", "pausedRanges",
      "frequency", "weekdays", "type", "target", "timesPerWeek"];
    const projection = ["id", "collection", ...fields.map(field => field + ":data->" + field)].join(",");
    let count;
    do {
      const result = await supabase.from("kaizen_records")
        .select(projection, { count: "exact" })
        .eq("user_id", owner).in("collection", collections).is("deleted_at", null)
        .order("collection").order("id").range(rows.length, rows.length + 249);
      if (result.error) throw result.error;
      count ??= result.count;
      if (!Number.isInteger(count) || count !== result.count || (!result.data.length && count > rows.length)) {
        throw new Error("Incomplete schedule");
      }
      rows.push(...result.data);
    } while (rows.length < count);
    if (!current()) return empty();
    if (readSyncQueue().length || JSON.stringify(readSettings()) !== JSON.stringify(settings) ||
      new Set(rows.map(r => JSON.stringify([r.collection, r.id]))).size !== count) throw new Error("Changed");
    const snapshot = dataFromRecords(rows.map(({collection, ...data}) => ({collection, id: data.id, data})));
    const plan = androidSchedule(settings, reminderTargets(snapshot), snapshot.habitLogs);
    publishAndroidSchedule({ ...plan, remote: true });
  } catch {
    publishAndroidSchedule({ retry: true });
  }
}
