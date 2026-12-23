import { test } from "node:test";
import assert from "node:assert/strict";
import { androidSchedule } from "../src/lib/androidReminders.js";
import { DEFAULT_REMINDERS, reminderTargets } from "../src/lib/reminders.js";

const day = "2027-01-04"; // Monday
const now = new Date(day + "T08:00");
const data = {
  nextActions: [{ id: "a", title: "Private" }],
  projects: [], projectActions: [],
  calendarItems: [{ id: "e", date: day, startTime: "10:00" }],
  habits: [{ id: "h", status: "active", startDate: day, frequency: "weekdays", weekdays: [1], type: "boolean" }],
};
const settings = {
  ...DEFAULT_REMINDERS, enabled: true, rules: {
    "nextActions:a": { date: day, time: "09:50", kind: "deadline" },
    "calendarItems:e": { lead: 10 },
    "habits:h": { time: "09:00" },
  },
};
const schedule = (patch, config = {}, logs = []) =>
  androidSchedule({ ...settings, ...config }, reminderTargets({ ...data, ...patch }), logs, now);

test("Android batches equal times and sends only wall times, without private content", () => {
  const plan = schedule({});
  assert.deepEqual(plan.times.slice(0, 3), [day + "T09:00", day + "T09:50", "2027-01-11T09:00"]);
  assert.equal(plan.times.length, 7);
  assert.deepEqual(Object.keys(plan), ["times", "quietStart", "quietEnd"]);
  assert.equal(plan.quietStart, "22:00");
  assert.equal(plan.quietEnd, "08:00");
  assert.equal(JSON.stringify(plan).includes("Private"), false);
});

test("Android replaces moved events and removes completed, logged, paused, deleted or disabled items", () => {
  const change = { calendarItems: [{ ...data.calendarItems[0], startTime: "11:00" }],
    nextActions: [{ id: "a", completed: true }] };
  const log = [{ habitId: "h", date: day, completed: true }];
  assert.equal(schedule(change, {}, log).times[0], day + "T10:50");
  assert.deepEqual(schedule(change, { enabled: false }).times, []);
  assert.deepEqual(schedule({ calendarItems: [], habits: [] }, {
    rules: { ...settings.rules, "nextActions:a": { ...settings.rules["nextActions:a"], paused: true } },
  }).times, []);
  assert.equal(schedule(change, { quiet: false }).quietStart, "00:00");
});

test("All timed events are opt-in, preserve explicit overrides and ignore cancelled slots", () => {
  const config = { timedEvents:true, rules:{} };
  assert.deepEqual(schedule({}, {rules:{}}).times, []);
  assert.deepEqual(schedule({}, config).times, [day+"T10:00"]);
  const delegated = { calendarItems:[{...data.calendarItems[0], reminderLead:60}] };
  assert.deepEqual(schedule(delegated, config).times,[day+"T09:00"]);
  assert.deepEqual(schedule(delegated, {...config,rules:{"calendarItems:e":{lead:30}}}).times,[day+"T09:30"]);
  assert.deepEqual(schedule({}, {...config,rules:{"calendarItems:e":{lead:30}}}).times,[day+"T09:30"]);
  assert.deepEqual(schedule({}, {...config,rules:{"calendarItems:e":{paused:true}}}).times,[]);
  for (const change of [{startTime:null},{completed:true},{status:"cancelled"}]) {
    assert.deepEqual(schedule({calendarItems:[{...data.calendarItems[0],...change}]}, config).times,[]);
  }
});
