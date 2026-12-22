import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_REMINDERS, getDueReminders, isQuietTime, reminderKey, reminderTargets, reminderTime,
} from "../src/lib/reminders.js";
import { applyNextActionCommand, nextActionViews, splitFocusActions } from "../src/lib/nextActions.js";

const day = "2026-12-22";
const local = time => new Date(`${day}T${time}:00`);
const event = { id: "event", title: "Evento", date: day, startTime: "09:30" };
const action = { id: "action", title: "Task", completed: false };
const habit = { id: "habit", name: "Leggere", status: "active", frequency: "daily", type: "boolean" };
const data = {
  calendarItems: [event], habits: [habit], projects: [], projectActions: [], somedayMaybe: [],
  nextActions: [action],
};
const keys = {
  event: reminderKey("calendarItems", event.id),
  action: reminderKey("nextActions", action.id),
  habit: reminderKey("habits", habit.id),
};
const rules = {
  [keys.event]: { lead: 30, time: "09:00", kind: "event" },
  [keys.action]: { date: day, time: "09:00", kind: "deadline" },
  [keys.habit]: { time: "09:00", kind: "habit" },
};
const enabled = { ...DEFAULT_REMINDERS, enabled: true, rules };
const targets = reminderTargets(data);

test("reminders require both device opt-in and a rule per item", () => {
  assert.deepEqual(getDueReminders({ ...enabled, enabled: false }, targets, [], local("09:00")), []);
  assert.deepEqual(getDueReminders({ ...enabled, rules: {} }, targets, [], local("09:00")), []);
  assert.deepEqual(getDueReminders(enabled, targets, [], local("08:59")), []);
  const due = getDueReminders(enabled, targets, [], local("09:00"));
  assert.deepEqual(due.map(item => item.kind), ["event", "deadline", "habit"]);
  assert(!due.some(item => Object.hasOwn(item, "title")));
  assert.deepEqual(getDueReminders(enabled, targets, [], local("11:00")), []);
});

test("quiet hours crossing midnight defer recent reminders without changing their time", () => {
  const quiet = { ...enabled, quietStart: "22:00", quietEnd: "09:30" };
  assert.equal(isQuietTime(quiet, local("23:00")), true);
  assert.equal(isQuietTime(quiet, local("09:20")), true);
  assert.equal(isQuietTime(quiet, local("09:30")), false);
  assert.deepEqual(getDueReminders(quiet, targets, [], local("09:20")), []);
  assert(getDueReminders(quiet, targets, [], local("09:31")).every(item => item.scheduled === +local("09:00")));
});

test("delivery is deduplicated across reload and suspended or unavailable rules are skipped", () => {
  const [notice] = getDueReminders(enabled, targets, [], local("09:00"));
  const persisted = JSON.parse(JSON.stringify({
    ...enabled,
    delivered: { [notice.id]: notice },
    rules: { ...rules, [keys.action]: { ...rules[keys.action], paused: true } },
  }));
  const currentTargets = reminderTargets({ ...data, habits: [{ ...habit, status: "paused" }] });
  assert.deepEqual(getDueReminders(persisted, currentTargets, [], local("09:10")), []);
  const rescheduled = reminderTargets({ ...data, calendarItems: [{ ...event, startTime: "09:45" }] });
  assert.equal(getDueReminders(persisted, rescheduled, [], local("09:20")).find(item => item.key === keys.event).scheduled, +local("09:15"));
});

test("habit follows weekdays and a registered session suppresses the reminder", () => {
  const onlyHabit = { ...enabled, rules: { [keys.habit]: rules[keys.habit] } };
  assert.deepEqual(getDueReminders(onlyHabit, targets, [{ habitId: habit.id, date: day, completed: true }], local("09:10")), []);
  const weekdays = reminderTargets({ ...data, habits: [{ ...habit, frequency: "weekdays", weekdays: [1] }] });
  assert.deepEqual(getDueReminders(onlyHabit, weekdays, [], local("09:10")), []);
});

test("all-day events use the selected wall clock time and one-day lead uses the local calendar", () => {
  const allDay = reminderTargets({ ...data, calendarItems: [{ ...event, startTime: null }] }).get(keys.event);
  assert.equal(reminderTime(allDay, { time: "11:30" }, day), +local("11:30"));
  assert.equal(reminderTime(targets.get(keys.event), { lead: 1440 }, day), +new Date("2026-12-21T09:30:00"));
  assert(Number.isNaN(reminderTime(targets.get(keys.action), { date: "2026-02-30", time: "09:00" }, day)));
});

test("undo reopens the saved completion without exceeding the three-priority cap", () => {
  const timestamp = "2026-12-22T08:55:00.000Z";
  const initial = { ...data, nextActions: [
    { ...action, completed: true, completedAt: timestamp, focusDate: day },
    ...["one", "two", "three"].map(id => ({ id, focusDate: day, completed: false })),
  ] };
  const command = {
    type: "set-completion", actionId: action.id, sourceCollection: "nextActions",
    completed: false, today: day, expectedCompletedAt: timestamp,
  };
  const next = applyNextActionCommand(initial, command, { timestamp: "2026-12-22T08:56:00.000Z" });
  assert.equal(splitFocusActions(nextActionViews(next), day).today.length, 3);
  assert.equal(next.nextActions[0].completed, false);
  assert.equal(next.nextActions[0].focusDate, null);
  assert.equal(next.nextActions[0].completedAt, null);
  assert.throws(() => applyNextActionCommand(next, command, { timestamp }), /già stata aggiornata/);
});
