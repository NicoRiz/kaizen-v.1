import { dateKey, addDays } from "../utils/date.js";
import { isHabitDueOnDate, habitProgressForDate } from "./habits.js";
import { reminderTime } from "./reminders.js";

// The native host transfers one port to the HTTPS main frame. No account data,
// titles, auth tokens, record IDs or user-controlled commands cross this channel.
export const androidShell = / KaizenAndroid\/1(?: |$)/.test(globalThis.navigator?.userAgent || "");
let channel;
let pending, update;
if (androidShell) {
  window.addEventListener("message", event => {
    if (event.data !== "kaizen:schedules:v1" || !event.ports[0] || event.source || window !== window.top) return;
    channel?.close();
    channel = event.ports[0];
    if (pending) channel.postMessage(pending);
    if (update) channel.postMessage(update);
  });
}

export function publishAndroidSchedule(plan) {
  pending = JSON.stringify(plan);
  channel?.postMessage(pending);
}

export function androidSchedule(settings, targets, logs, now = new Date()) {
  const times = new Set();
  const today = dateKey(now);
  if (settings.enabled) {
    const rules = { ...settings.rules };
    if (settings.timedEvents) {
      for (const [key, target] of targets) {
        if (target.kind === "event" && target.item.startTime) rules[key] ??= { lead: 0 };
      }
    }
    for (const [key, rule] of Object.entries(rules)) {
      const target = targets.get(key);
      if (!target?.available || rule.paused || target.item.completed || target.item.status === "cancelled") continue;
      const habit = target.kind === "habit" && target.item;
      // Rebuild at every foreground transition and every local/sync change.
      for (let offset = 0; offset < (habit ? 42 : 1); offset++) {
        const day = addDays(today, offset);
        if (habit && (!isHabitDueOnDate(habit, day) ||
          logs.some(log => log.habitId === habit.id && log.date === day && (log.completed || Number(log.quantity) > 0)) ||
          habitProgressForDate(habit, logs, day).percentage >= 100)) continue;
        const instant = reminderTime(target, rule, day);
        if (!Number.isFinite(instant) || instant <= now.getTime()) continue;
        const local = new Date(instant);
        const time = local.toTimeString().slice(0, 5);
        times.add(dateKey(local) + "T" + time);
      }
    }
  }
  return {
    times: [...times].sort().slice(0, 4096),
    quietStart: settings.quiet ? settings.quietStart : "00:00",
    quietEnd: settings.quiet ? settings.quietEnd : "00:00",
  };
}

export async function checkSignedUi(client) {
  const revision = import.meta.env.KAIZEN_TEST_REV;
  if (!androidShell || !revision || !navigator.onLine) return;
  try {
    const { data } = await client.functions.invoke("kaizen-test-ui", { body: { revision } });
    if (typeof data?.bundle === "string" && data.bundle.length < 800000) {
      update = "bundle:" + data.bundle;
      channel?.postMessage(update);
    }
  } catch { /* Offline or no newer release. Keep the installed UI. */ }
}
