import { habitProgressForDate, isHabitDueOnDate } from "./habits.js";
import { addDays, dateKey, parseDateKey } from "../utils/date.js";

export const REMINDER_STORAGE_KEY = "kaizen:v1:device-reminders";
export const DEFAULT_REMINDERS = {
  enabled: false,
  system: false,
  quiet: true,
  quietStart: "22:00",
  quietEnd: "08:00",
  rules: {},
  delivered: {},
  lastSystemAt: 0,
};
export const REMINDER_LABELS = {
  action: "Azione",
  deadline: "Scadenza",
  event: "Evento",
  habit: "Abitudine",
};
export const EVENT_LEADS = [0, 10, 30, 60, 1440];
export const HISTORY_MS = 7 * 24 * 60 * 60 * 1000;
const MINUTE_MS = 60_000;
const DELIVERY_WINDOW_MS = 120 * MINUTE_MS;

export function reminderKey(collection, id) {
  return `${collection}:${id}`;
}

export function reminderTargets({ calendarItems, nextActions, projectActions, projects, habits }) {
  const projectById = new Map(projects.map(project => [project.id, project]));
  const sources = [
    ["calendarItems", "event", calendarItems],
    ["nextActions", "action", nextActions],
    ["projectActions", "action", projectActions],
    ["habits", "habit", habits],
  ];
  return new Map(sources.flatMap(([collection, kind, items]) => items.map(item => {
    const project = projectById.get(item.projectId);
    const available = kind === "event" || (kind === "habit" ? item.status === "active" :
      !item.completed && !(collection === "nextActions" && item.showInNextActions === false) && (collection !== "projectActions" || Boolean(project && (!project.status || project.status === "active"))));
    return [reminderKey(collection, item.id), {
      item, kind, available, title: item.title || item.name, project: project?.title,
    }];
  })));
}

export function validTime(time) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time || "");
}

function atLocalTime(day, time) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day || "") || !validTime(time)) return NaN;
  const date = parseDateKey(day);
  if (dateKey(date) !== day) return NaN;
  const [hours, minutes] = time.split(":").map(Number);
  date.setHours(hours, minutes);
  return date.getTime();
}

export function isQuietTime(settings, now) {
  const { quiet, quietStart, quietEnd } = settings;
  if (!quiet || !validTime(quietStart) || !validTime(quietEnd) || quietStart === quietEnd) return false;
  const current = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return quietStart < quietEnd ? current >= quietStart && current < quietEnd : current >= quietStart || current < quietEnd;
}

function eventTime(item, rule) {
  if (!item.startTime) return atLocalTime(item.date, rule.time);
  if (!EVENT_LEADS.includes(rule.lead)) return NaN;
  return rule.lead === 1440
    ? atLocalTime(addDays(item.date, -1), item.startTime)
    : atLocalTime(item.date, item.startTime) - rule.lead * MINUTE_MS;
}

export function reminderTime(target, rule, day) {
  if (target.kind === "event") return eventTime(target.item, rule);
  return atLocalTime(target.kind === "habit" ? day : rule.date, rule.time);
}

export function getDueReminders(settings, targets, habitLogs, now) {
  if (!settings.enabled || isQuietTime(settings, now)) return [];
  const today = dateKey(now);
  const nowMs = now.getTime();
  const due = [];

  for (const [key, rule] of Object.entries(settings.rules)) {
    const target = targets.get(key);
    if (rule.paused || !target?.available) continue;

    const { item, kind } = target;
    if (kind === "habit") {
      const loggedToday = habitLogs.some(log => log.habitId === item.id && log.date === today &&
        (log.completed || Number(log.quantity) > 0));
      if (!isHabitDueOnDate(item, today) || loggedToday ||
        habitProgressForDate(item, habitLogs, today).percentage >= 100) continue;
    }

    const scheduled = reminderTime(target, rule, today);
    if (!Number.isFinite(scheduled) || scheduled > nowMs || nowMs - scheduled >= DELIVERY_WINDOW_MS) continue;
    const occurrence = kind === "habit" ? today
      : kind === "event" ? `${item.date}T${item.startTime || "all-day"}` : `${rule.date}T${rule.time}`;
    const id = JSON.stringify([key, occurrence]);
    if (settings.delivered[id]) continue;
    due.push({ id, key, kind: kind === "action" && rule.kind === "deadline" ? "deadline" : kind, scheduled });
  }
  return due.sort((left, right) => left.scheduled - right.scheduled);
}
