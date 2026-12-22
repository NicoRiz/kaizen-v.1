import { useSharedRules } from "./useSharedRules.js";
import { remoteEnabled } from "../lib/androidRefresh.js";
import { androidSchedule, androidShell, publishAndroidSchedule } from "../lib/androidReminders.js";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_REMINDERS, getDueReminders, HISTORY_MS, REMINDER_STORAGE_KEY, reminderTargets,
} from "../lib/reminders.js";
import { pushAvailable, revokePush, syncPush } from "../lib/devicePush.js";
import { readStorage, writeStorage } from "../utils/storage.js";

const SYSTEM_INTERVAL = 30 * 60 * 1000;

export function useReminders(data, ready) {
  const [settings, setSettings] = useState(() => ({
    ...DEFAULT_REMINDERS,
    ...readStorage(REMINDER_STORAGE_KEY, {}),
  }));
  const [pushMessage, setPushMessage] = useState("");
  const currentSettings = useRef(settings);
  const [announcement, setAnnouncement] = useState("");
  const { calendarItems, nextActions, projectActions, projects, habits, habitLogs } = data;
  const targets = useMemo(
    () => reminderTargets({ calendarItems, nextActions, projectActions, projects, habits }),
    [calendarItems, nextActions, projectActions, projects, habits],
  );

  const save = useCallback((update) => {
    const next = update(currentSettings.current);
    if (!next.enabled && next.push) next.push = false;
    if (!writeStorage(REMINDER_STORAGE_KEY, next)) return false;
    currentSettings.current = next;
    setSettings(next);
    return true;
  }, []);

  const sharedStatus = useSharedRules(settings, ready, save, currentSettings);

  useEffect(() => {
    if (!androidShell || !ready) return;
    const refresh = () => publishAndroidSchedule({
      ...androidSchedule(settings, targets, habitLogs), remote: !settings.fcm && remoteEnabled(settings),
      ...(settings.fcm ? { times: [] } : {}),
    });
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [ready, settings.enabled, settings.rules, settings.fcm, settings.androidRefresh, settings.timedEvents, settings.quiet, settings.quietStart, settings.quietEnd, targets, habitLogs]);

  useEffect(() => {
    if (!ready || !pushAvailable) return;
    let active = true;
    let lastZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    let permission = Notification.permission;
    function checkChanges() {
      const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (zone === lastZone && permission === Notification.permission) return;
      lastZone = zone;
      permission = Notification.permission;
      refresh();
    }
    async function refresh() {
      try {
        if (settings.push && settings.enabled && Notification.permission === "granted") {
          await syncPush(settings);
          if (active) setPushMessage("Push sincronizzato su questo dispositivo.");
        } else {
          await revokePush();
          if (active) setPushMessage(settings.push ? "Consenti le notifiche e riattiva il push." : "");
        }
      } catch {
        if (active) setPushMessage("Aggiornamento push in sospeso. Riprova online.");
      }
    }
    refresh();
    window.addEventListener("online", refresh);
    window.addEventListener("focus", checkChanges);
    return () => {
      active = false;
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", checkChanges);
    };
  }, [ready, settings.push, settings.enabled, settings.quiet, settings.quietStart, settings.quietEnd, settings.rules]);

  useEffect(() => {
    if (!ready || !settings.enabled) return;
    function check() {
      const current = currentSettings.current;
      const now = new Date();
      const time = now.getTime();
      const due = getDueReminders(current, targets, habitLogs, now);
      const delivered = Object.fromEntries(
        Object.entries(current.delivered).filter(([, notice]) => time - notice.receivedAt < HISTORY_MS),
      );
      if (!due.length && Object.keys(delivered).length === Object.keys(current.delivered).length) return;

      const notify = due.length > 0 && document.hidden && current.system && !current.push &&
        globalThis.Notification?.permission === "granted" && time - current.lastSystemAt >= SYSTEM_INTERVAL;
      for (const { id, ...notice } of due) {
        delivered[id] = { ...notice, receivedAt: time, read: false };
      }
      if (!save(previous => ({ ...previous, delivered, lastSystemAt: notify ? time : previous.lastSystemAt }))) return;
      if (due.length) setAnnouncement(due.length === 1 ? "Hai un nuovo promemoria in Kaizen." : `Hai ${due.length} nuovi promemoria in Kaizen.`);

      if (notify) {
        navigator.serviceWorker?.getRegistration().then(registration => {
          const latest = currentSettings.current;
          if (!registration?.active || !latest.enabled || !latest.system || !document.hidden) return;
          return registration.showNotification("Kaizen", {
            body: "Apri Kaizen per vedere i tuoi promemoria.",
            tag: "kaizen-reminders",
            icon: "/kaizen-icon.svg",
            silent: true,
          });
        }).catch(() => {});
      }
    }
    check();
    const timer = window.setInterval(check, 15_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [habitLogs, ready, save, settings.enabled, settings.quiet, settings.quietStart, settings.quietEnd, settings.rules, targets]);

  return { settings, save, targets, announcement, pushMessage, sharedStatus };
}
