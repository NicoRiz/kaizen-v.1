import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AuthScreen from "./components/AuthScreen.jsx";
import BottomNav from "./components/BottomNav.jsx";
import AreasPage from "./components/AreasPage.jsx";
import GtdPage from "./components/GtdPage.jsx";
import HabitsPage from "./components/HabitsPage.jsx";
import Home from "./components/Home.jsx";
import HomeCalendarPage from "./components/HomeCalendarPage.jsx";
import NotesHub from "./components/NotesHub.jsx";
import NotesSection from "./components/NotesSection.jsx";
import SyncStatus from "./components/SyncStatus.jsx";
import Reminders from "./components/Reminders.jsx";
import { useReminders } from "./hooks/useReminders.js";
import ProgressPage from "./components/ProgressPage.jsx";
import { useKaizenSync } from "./hooks/useKaizenSync.js";
import { STORAGE_KEYS } from "./lib/kaizenData.js";
import {
  createCachedKaizenData,
  createId,
  nowIso,
} from "./lib/syncCore.js";
import { addDays, dateKey } from "./utils/date.js";
import { readStorage, writeStorage } from "./utils/storage.js";
import {
  createScheduledCalendarItem,
  updateCalendarItemInCollection,
} from "./lib/calendarScheduling.js";
import {
  deleteHabitLog as deleteHabitLogFromData,
  reconcileHabitContributions,
  upsertHabitLog,
} from "./lib/habits.js";
import { reminderKey } from "./lib/reminders.js";
import { saveFolder, saveEntry } from "./lib/archive.js";
import { parseAppRoute, routeForSection } from "./lib/navigation.js";
import { applyNextActionCommand, NEXT_ACTION_COLLECTIONS, reconcileSomedayReferences, somedayActionViews } from './lib/nextActions.js';

const PRIMARY_SECTIONS = {
  archive: "archive",
  areas: "areas",
  calendar: "calendar",
  gtd: "gtd",
  habits: "habits",
  home: "home",
  note: "note",
  progress: "progress",
};

const NOTE_SECTIONS = {
  journal: {
    key: "journal",
    title: "Journal",
    eyebrow: "Riflessioni",
    emptyMessage: "Nessuna nota salvata nel Journal.",
  },
  oneiros: {
    key: "oneiros",
    title: "Oneiros",
    eyebrow: "Sogni",
    emptyMessage: "Nessun sogno salvato in Oneiros.",
  },
};

function normalizeLegacyTask(task, index) {
  const timestamp = nowIso();

  return {
    id: createId(),
    title: task.title,
    completed: false,
    order: index,
    createdAt: task.createdAt || timestamp,
    updatedAt: timestamp,
    completedAt: null,
    source: "legacy-task",
    legacyTaskId: task.id,
  };
}

function initialKaizenData() {
  return createCachedKaizenData();
}

function currentAppRoute() {
  return parseAppRoute(typeof window !== "undefined" ? window.location.hash : "");
}

function normalizeProjectActions(projectId, actions, timestamp) {
  return actions.map((action, index) => ({
    ...action,
    id: action.id || createId(),
    projectId,
    title: action.title.trim(),
    completed: Boolean(action.completed),
    order: index,
    createdAt: action.createdAt || timestamp,
    updatedAt: timestamp,
    completedAt: action.completed ? action.completedAt || timestamp : null,
  }));
}

export default function App() {
  const [kaizenData, setKaizenData] = useState(initialKaizenData);
  const kaizenDataRef = useRef(kaizenData);
  const [migration, setMigration] = useState(() =>
    readStorage(STORAGE_KEYS.migration, {}),
  );
  const [activeSection, setActiveSection] = useState(
    () => currentAppRoute().section,
  );
  const [activeNoteSection, setActiveNoteSection] = useState(
    () => {
      const noteSection = currentAppRoute().noteSection;
      return NOTE_SECTIONS[noteSection] ? noteSection : null;
    },
  );
  const replaceKaizenData = useCallback((nextData) => {
    kaizenDataRef.current = nextData;
    setKaizenData(nextData);
  }, []);
  const sync = useKaizenSync({ onReplaceData: replaceKaizenData });
  const [reminderRequest, setReminderRequest] = useState(() =>
    new URLSearchParams(window.location.search).get("reminders") === "1" ? {} : null,
  );
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.has("reminders")) {
      url.searchParams.delete("reminders");
      window.history.replaceState(null, "", url);
    }
    function handleNotification(event) {
      if (event.data?.type === "kaizen-open-reminders") setReminderRequest({});
    }
    function handleAndroid(event) {
      if (!event.source && event.data === "kaizen:open-reminders") setReminderRequest({});
    }
    window.addEventListener("message", handleAndroid);
    navigator.serviceWorker?.addEventListener("message", handleNotification);
    return () => {
      window.removeEventListener("message", handleAndroid);
      navigator.serviceWorker?.removeEventListener("message", handleNotification);
    };
  }, []);
  const reminder = useReminders(kaizenData, sync.authReady && (sync.isAuthenticated || !sync.config.isConfigured));

  function openReminder(collection, id) {
    setReminderRequest({ key: collection ? reminderKey(collection, id) : null });
  }

  useEffect(() => {
    function applyRoute() {
      const route = currentAppRoute();
      const noteSection = NOTE_SECTIONS[route.noteSection]
        ? route.noteSection
        : null;
      const canonicalHash =
        route.section === PRIMARY_SECTIONS.note && route.noteSection && !noteSection
          ? routeForSection(PRIMARY_SECTIONS.note)
          : route.canonicalHash;

      setActiveSection(route.section);
      setActiveNoteSection(noteSection);

      if (window.location.hash !== canonicalHash) {
        window.history.replaceState(null, "", canonicalHash);
      }
    }

    applyRoute();
    window.addEventListener("hashchange", applyRoute);
    return () => window.removeEventListener("hashchange", applyRoute);
  }, []);

  const [today, setToday] = useState(() => dateKey());
  useEffect(() => {
    let timer;
    function refreshDay() {
      clearTimeout(timer);
      const current = new Date();
      setToday(dateKey(current));
      const midnight = new Date(current);
      midnight.setHours(24, 0, 0, 0);
      timer = setTimeout(refreshDay, midnight - current + 25);
    }
    refreshDay();
    window.addEventListener('focus', refreshDay);
    document.addEventListener('visibilitychange', refreshDay);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('focus', refreshDay);
      document.removeEventListener('visibilitychange', refreshDay);
    };
  }, []);
  const {
    areas,
    archiveItems,
    calendarItems,
    habitLogs,
    habits,
    inboxItems,
    legacyTasks,
    nextActions,
    projectActions,
    projects,
    sectionNotes,
    somedayMaybe,
    waitingFor,
  } = kaizenData;

  useEffect(() => {
    writeStorage(STORAGE_KEYS.migration, migration);
  }, [migration]);

  useEffect(() => {
    if (migration.legacyTasksToNextActions || legacyTasks.length === 0) {
      return;
    }

    updateCollection("nextActions", (currentActions) => {
      const migratedLegacyIds = new Set(
        currentActions
          .filter((action) => action.source === "legacy-task")
          .map((action) => action.legacyTaskId),
      );
      const activeLegacyTasks = legacyTasks.filter(
        (task) => task.title && !migratedLegacyIds.has(task.id),
      );

      if (activeLegacyTasks.length === 0) {
        return currentActions;
      }

      const highestOrder = currentActions.reduce(
        (maxOrder, action) => Math.max(maxOrder, Number(action.order) || 0),
        -1,
      );

      return [
        ...currentActions,
        ...activeLegacyTasks.map((task, index) =>
          normalizeLegacyTask(task, highestOrder + index + 1),
        ),
      ];
    });

    setMigration((currentMigration) => ({
      ...currentMigration,
      legacyTasksToNextActions: nowIso(),
      legacyTaskCount: legacyTasks.length,
    }));
  }, [legacyTasks, migration.legacyTasksToNextActions]);

  useEffect(() => {
    const legacyDeferredProjects = somedayMaybe.filter(
      (item) =>
        item.sourceCollection === "projects" && Array.isArray(item.projectActions),
    );

    if (legacyDeferredProjects.length === 0) {
      return;
    }

    const timestamp = nowIso();
    updateCollections(
      ["projects", "projectActions", "somedayMaybe"],
      (currentData) => {
        const currentDeferredProjects = currentData.somedayMaybe.filter(
          (item) =>
            item.sourceCollection === "projects" &&
            Array.isArray(item.projectActions),
        );

        if (currentDeferredProjects.length === 0) {
          return currentData;
        }

        const migratedProjectIds = new Set(
          currentDeferredProjects.map((project) => project.id),
        );
        const projectsById = new Map(
          currentData.projects.map((project) => [project.id, project]),
        );
        const actionsById = new Map(
          currentData.projectActions.map((action) => [action.id, action]),
        );

        for (const deferredProject of currentDeferredProjects) {
          const { projectActions: nestedActions, ...projectData } = deferredProject;
          projectsById.set(deferredProject.id, {
            ...projectData,
            status: "someday",
            updatedAt: projectData.updatedAt || timestamp,
          });

          for (const action of normalizeProjectActions(
            deferredProject.id,
            nestedActions,
            timestamp,
          )) {
            actionsById.set(action.id, action);
          }
        }

        return {
          ...currentData,
          projects: [...projectsById.values()],
          projectActions: [...actionsById.values()],
          somedayMaybe: currentData.somedayMaybe.filter(
            (item) => !migratedProjectIds.has(item.id),
          ),
        };
      },
    );
  }, [somedayMaybe]);

  function updateCollection(collectionName, updater) {
    return updateCollections([collectionName], (currentData) => {
      const currentValue = currentData[collectionName];
      const nextValue =
        typeof updater === "function" ? updater(currentValue, currentData) : updater;

      return Object.is(currentValue, nextValue)
        ? currentData
        : { ...currentData, [collectionName]: nextValue };
    });
  }

  function updateCollections(collectionNames, updater) {
    const currentData = kaizenDataRef.current;
    let nextData = updater(currentData);

    if (Object.is(currentData, nextData)) {
      return;
    }

    nextData = reconcileSomedayReferences(currentData, nextData, nowIso());
    if (nextData.somedayMaybe !== currentData.somedayMaybe) collectionNames = [...new Set([...collectionNames, 'somedayMaybe'])];
    if (sync.trackDataChange(collectionNames, nextData) === false) return false;
    kaizenDataRef.current = nextData;
    setKaizenData(nextData);
    return true;
  }

  function navigate(section, noteSection = null) {
    const nextHash = routeForSection(section, noteSection);

    if (window.location.hash === nextHash) {
      setActiveSection(section);
      setActiveNoteSection(section === PRIMARY_SECTIONS.note ? noteSection : null);
    } else {
      window.location.hash = nextHash;
    }

    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }

  function saveSectionNote(section, noteInput) {
    const timestamp = nowIso();
    const cleanTitle = noteInput.title.trim();
    const cleanContent = noteInput.content.trim();

    if (!cleanTitle && !cleanContent) {
      return;
    }

    updateCollection("sectionNotes", (currentNotes) => {
      if (noteInput.id) {
        return currentNotes.map((note) =>
          note.id === noteInput.id
            ? {
                ...note,
                title: cleanTitle,
                content: cleanContent,
                updatedAt: timestamp,
              }
            : note,
        );
      }

      return [
        {
          id: createId(),
          section,
          title: cleanTitle,
          content: cleanContent,
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        ...currentNotes,
      ];
    });
  }

  function deleteSectionNote(noteId) {
    updateCollection("sectionNotes", (currentNotes) =>
      currentNotes.filter((note) => note.id !== noteId),
    );
  }

  function addInboxItem(originalText) {
    const cleanText = originalText.trim();

    if (!cleanText) {
      return;
    }

    const timestamp = nowIso();

    return updateCollection("inboxItems", (currentItems) => [
      {
        id: createId(),
        originalText: cleanText,
        clarifiedText: "",
        createdAt: timestamp,
        updatedAt: timestamp,
        status: "open",
      },
      ...currentItems,
    ]);
  }

  function createProject(title, areaId = null) {
    const cleanTitle = title.trim();

    if (!cleanTitle) {
      return null;
    }

    const timestamp = nowIso();
    const project = {
      id: createId(),
      title: cleanTitle,
      areaId,
      progressTracking: "none",
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    updateCollection("projects", (currentProjects) => [...currentProjects, project]);
    return project;
  }

  async function clarifyInboxItem(itemId, result) {
    const timestamp = nowIso();
    const clarifiedText = result.clarifiedText.trim();
    const inboxItemTitle =
      inboxItems.find((item) => item.id === itemId)?.originalText?.trim() ||
      clarifiedText;

    if (result.actionable) {
      const nextActionTitle = result.nextActionTitle.trim() || inboxItemTitle;

      if (result.destination === "projects") {
        const projectId =
          result.projectId || createProject(result.newProjectTitle, result.areaId || null)?.id;

        if (!projectId) {
          return;
        }

        updateCollection("projectActions", (currentActions) => [
          ...currentActions,
          {
            id: createId(),
            projectId,
            title: nextActionTitle,
            completed: false,
            order: currentActions.filter((action) => action.projectId === projectId)
              .length,
            createdAt: timestamp,
            updatedAt: timestamp,
            completedAt: null,
            sourceInboxItemId: itemId,
            areaId: result.areaId || null,
          },
        ]);
      }

      if (result.destination === "next-actions") {
        updateCollection("nextActions", (currentActions) => [
          ...currentActions,
          {
            id: createId(),
            title: nextActionTitle,
            completed: false,
            order: currentActions.length,
            createdAt: timestamp,
            updatedAt: timestamp,
            completedAt: null,
            sourceInboxItemId: itemId,
            clarifiedText,
            areaId: result.areaId || null,
          },
        ]);
      }

      if (result.destination === "agenda") {
        updateCollection("calendarItems", (currentItems) => [
          ...currentItems,
          {
            id: createId(),
            title: nextActionTitle || clarifiedText,
            description: clarifiedText,
            date: result.date,
            allDay: !result.startTime,
            startTime: result.startTime || null,
            endTime: result.endTime || null,
            createdAt: timestamp,
            updatedAt: timestamp,
            sourceInboxItemId: itemId,
          },
        ]);
      }

      if (result.destination === "waiting-for") {
        updateCollection("waitingFor", (currentItems) => [
          {
            id: createId(),
            title: nextActionTitle || clarifiedText,
            description: result.description.trim() || clarifiedText,
            createdAt: timestamp,
            updatedAt: timestamp,
            sourceInboxItemId: itemId,
          },
          ...currentItems,
        ]);
      }
    } else {
      if (result.nonActionableDestination === "someday") {
        updateCollection("somedayMaybe", (currentItems) => [
          {
            id: createId(),
            title: clarifiedText,
            description: result.description.trim(),
            createdAt: timestamp,
            updatedAt: timestamp,
            sourceInboxItemId: itemId,
          },
          ...currentItems,
        ]);
      }

      if (result.nonActionableDestination === "archive") {
        const archiveItemId = createId();
        const attachments = result.attachments?.length
          ? await sync.uploadArchiveAttachments(archiveItemId, result.attachments)
          : [];
        updateCollection("archiveItems", (currentItems) => [
          {
            id: archiveItemId,
            title: clarifiedText,
            content: result.description.trim() || clarifiedText,
            createdAt: timestamp,
            updatedAt: timestamp,
            archivedAt: timestamp,
            sourceInboxItemId: itemId,
            attachments,
          },
          ...currentItems,
        ]);
      }
    }

    updateCollection("inboxItems", (currentItems) =>
      currentItems.filter((item) => item.id !== itemId),
    );
  }

  function saveCalendarItem(itemInput) {
    const timestamp = nowIso();
    const cleanTitle = itemInput.title.trim();

    if (!cleanTitle || !itemInput.date) {
      return;
    }

    const id = itemInput.id || createId();
    const saved = updateCollection("calendarItems", (currentItems) => {
      if (itemInput.id) {
        return updateCalendarItemInCollection(
          currentItems,
          { ...itemInput, title: cleanTitle },
          timestamp,
        );
      }

      const count = [2, 4, 8].includes(itemInput.weeks) ? itemInput.weeks : 1;
      const events = Array.from({ length: count }, (_, week) => ({
        id: week === 0 ? id : createId(),
        title: cleanTitle,
        description: itemInput.description.trim(),
        date: addDays(itemInput.date, week * 7),
        allDay: !itemInput.startTime,
        startTime: itemInput.startTime || null,
        endTime: itemInput.startTime ? itemInput.endTime || null : null,
        createdAt: timestamp,
        updatedAt: timestamp,
      }));
      return [...currentItems, ...events];
    });
    return saved ? id : null;
  }

  function commandNextAction(command) {
    const currentData = kaizenDataRef.current;
    const timestamp = nowIso();
    const nextData = applyNextActionCommand(currentData, { ...command, today: dateKey() }, { id: command.operationId || createId(), timestamp });
    if (nextData === currentData) return true;
    if (sync.trackDataChange(NEXT_ACTION_COLLECTIONS, nextData, { nextActionOperation: true }) === false) {
      throw new Error('La modifica non è stata salvata. Controlla lo spazio locale e riprova.');
    }
    kaizenDataRef.current = nextData;
    setKaizenData(nextData);
    return command.type === 'set-completion' && command.completed ? timestamp : true;
  }

  function saveArea(areaInput) {
    const timestamp = nowIso();
    const name = areaInput.name.trim();
    if (!name) return;

    updateCollection("areas", (currentAreas) => {
      if (areaInput.id) {
        return currentAreas.map((area) =>
          area.id === areaInput.id
            ? {
                ...area,
                name,
                color: areaInput.color,
                description: (areaInput.description || "").trim(),
                updatedAt: timestamp,
              }
            : area,
        );
      }

      return [
        ...currentAreas,
        {
          id: createId(),
          name,
          color: areaInput.color,
          description: (areaInput.description || "").trim(),
          status: "active",
          createdAt: timestamp,
          updatedAt: timestamp,
        },
      ];
    });
  }

  function setAreaStatus(areaId, status) {
    const timestamp = nowIso();
    updateCollection("areas", (currentAreas) =>
      currentAreas.map((area) =>
        area.id === areaId ? { ...area, status, updatedAt: timestamp } : area,
      ),
    );
  }

  function normalizeHabitInput(input, existing, timestamp) {
    const type = input.type === "quantitative" ? "quantitative" : "boolean";
    const frequency = ["daily", "weekdays", "weekly"].includes(input.frequency)
      ? input.frequency
      : "daily";
    return {
      ...existing,
      id: existing?.id || createId(),
      name: input.name.trim(),
      areaId: input.areaId,
      projectId: input.projectId || null,
      status: existing?.status || "active",
      type,
      frequency,
      weekdays:
        frequency === "weekdays"
          ? [...new Set((input.weekdays || []).map(Number))]
          : [],
      timesPerWeek: frequency === "weekly" ? Math.max(1, Number(input.timesPerWeek) || 1) : null,
      unit: type === "quantitative" ? (input.unit || "").trim() : null,
      minimum:
        type === "quantitative" && input.minimum !== ""
          ? Math.max(0, Number(input.minimum) || 0)
          : null,
      target:
        type === "quantitative" && frequency !== "weekly"
          ? Math.max(0.01, Number(input.target) || 1)
          : 1,
      startDate: input.startDate,
      scheduledTime: input.scheduledTime || null,
      updateProjectProgress: Boolean(input.updateProjectProgress && input.projectId),
      pausedRanges: existing?.pausedRanges || [],
      createdAt: existing?.createdAt || timestamp,
      updatedAt: timestamp,
    };
  }

  function saveHabit(habitInput) {
    const timestamp = nowIso();
    updateCollections(["habits", "habitLogs", "projects"], (currentData) => {
      const existing = currentData.habits.find((habit) => habit.id === habitInput.id);
      const habit = normalizeHabitInput(habitInput, existing, timestamp);
      const reconciled = reconcileHabitContributions({
        habitBefore: existing,
        habitAfter: habit,
        habitLogs: currentData.habitLogs,
        projects: currentData.projects,
        timestamp,
      });

      return {
        ...currentData,
        habits: existing
          ? currentData.habits.map((item) => (item.id === habit.id ? habit : item))
          : [...currentData.habits, habit],
        habitLogs: reconciled.habitLogs,
        projects: reconciled.projects,
      };
    });
  }

  function setHabitStatus(habitId, status) {
    const timestamp = nowIso();
    updateCollection("habits", (currentHabits) =>
      currentHabits.map((habit) => {
        if (habit.id !== habitId) return habit;

        const pausedRanges = [...(habit.pausedRanges || [])];
        if (status === "paused" && habit.status !== "paused") {
          pausedRanges.push({ startedOn: today, endedOn: null });
        }
        if (status === "active") {
          const openIndex = pausedRanges.findLastIndex((range) => !range.endedOn);
          if (openIndex >= 0) {
            pausedRanges[openIndex] = {
              ...pausedRanges[openIndex],
              endedOn: addDays(today, -1),
            };
          }
        }

        return {
          ...habit,
          status,
          pausedRanges,
          archivedAt: status === "archived" ? timestamp : null,
          updatedAt: timestamp,
        };
      }),
    );
  }

  function saveHabitLog(habitId, input) {
    const timestamp = nowIso();
    updateCollections(["habitLogs", "projects"], (currentData) => {
      const habit = currentData.habits.find((item) => item.id === habitId);
      if (!habit) return currentData;

      let sourceLogs = currentData.habitLogs;
      let sourceProjects = currentData.projects;
      const previous = input.previousLogId
        ? sourceLogs.find((log) => log.id === input.previousLogId)
        : null;

      if (previous && previous.date !== input.date) {
        const removed = deleteHabitLogFromData({
          habitLogs: sourceLogs,
          logId: previous.id,
          projects: sourceProjects,
          timestamp,
        });
        sourceLogs = removed.habitLogs;
        sourceProjects = removed.projects;
      }

      const result = upsertHabitLog({
        habit,
        habitLogs: sourceLogs,
        input,
        projects: sourceProjects,
        id: previous?.date === input.date ? previous.id : createId(),
        timestamp,
      });
      return { ...currentData, habitLogs: result.habitLogs, projects: result.projects };
    });
  }

  function deleteHabitLog(logId) {
    const timestamp = nowIso();
    updateCollections(["habitLogs", "projects"], (currentData) => {
      const result = deleteHabitLogFromData({
        habitLogs: currentData.habitLogs,
        logId,
        projects: currentData.projects,
        timestamp,
      });
      return { ...currentData, ...result };
    });
  }

  function scheduleTaskInCalendar(sourceTask, schedule) {
    const timestamp = nowIso();
    const calendarItem = createScheduledCalendarItem({
      id: createId(),
      sourceTask,
      schedule,
      timestamp,
    });

    if (!calendarItem) {
      return;
    }

    updateCollection("calendarItems", (currentItems) => [
      ...currentItems,
      calendarItem,
    ]);
  }

  function deleteCalendarItem(itemId) {
    updateCollection("calendarItems", (currentItems) =>
      currentItems.filter((item) => item.id !== itemId),
    );
  }

  function updateProject(projectInput, actionsInput) {
    const timestamp = nowIso();
    const collectionNames = actionsInput ? ["projects", "projectActions"] : ["projects"];

    updateCollections(collectionNames, (currentData) => {
      if (!currentData.projects.some((project) => project.id === projectInput.id)) {
        return currentData;
      }

      return {
        ...currentData,
        projects: currentData.projects.map((project) =>
          project.id === projectInput.id
            ? {
                ...project,
                ...projectInput,
                title: projectInput.title.trim(),
                updatedAt: timestamp,
              }
            : project,
        ),
        projectActions: actionsInput ? [
          ...currentData.projectActions.filter((action) => action.projectId !== projectInput.id),
          ...normalizeProjectActions(projectInput.id, actionsInput, timestamp),
        ] : currentData.projectActions,
      };
    });
  }

  function deleteProject(projectId) {
    updateCollection("projects", (currentProjects) =>
      currentProjects.filter((project) => project.id !== projectId),
    );
    updateCollection("projectActions", (currentActions) =>
      currentActions.filter((action) => action.projectId !== projectId),
    );
  }

  function createDetailedProject(projectInput, actions = []) {
    const timestamp = nowIso();
    const title = projectInput.title.trim();
    if (!title) return;
    const projectId = createId();
    const project = {
      id: projectId,
      title,
      areaId: projectInput.areaId || null,
      additionalAreaIds: projectInput.additionalAreaIds,
      progressTracking: projectInput.progressTracking || "none",
      progressUnit:
        projectInput.progressTracking === "quantitative"
          ? (projectInput.progressUnit || "").trim()
          : null,
      currentValue:
        projectInput.progressTracking === "quantitative"
          ? Math.max(0, Number(projectInput.currentValue) || 0)
          : null,
      targetValue:
        projectInput.progressTracking === "quantitative"
          ? Math.max(0.01, Number(projectInput.targetValue) || 1)
          : null,
      status: "active",
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    updateCollections(["projects", "projectActions"], (currentData) => ({
      ...currentData,
      projects: [...currentData.projects, project],
      projectActions: [
        ...currentData.projectActions,
        ...normalizeProjectActions(
          projectId,
          actions.filter((action) => action.title.trim()),
          timestamp,
        ),
      ],
    }));
  }

  function moveProjectToSomedayMaybe(projectInput, actionsInput) {
    updateProject({ ...projectInput, status: "someday", movedAt: nowIso() }, actionsInput);
  }

  function moveProjectToProjects(projectInput, actionsInput) {
    updateProject({ ...projectInput, status: "active", movedAt: nowIso() }, actionsInput);
  }

  function toggleProjectAction(projectId, actionId) {
    const action = kaizenDataRef.current.projectActions.find(item => item.projectId === projectId && item.id === actionId);
    if (!action) return;
    return updateCollections(["projectActions"], data => applyNextActionCommand(data, {
      type: "set-completion", actionId, sourceCollection: "projectActions",
      completed: !action.completed, today: dateKey(),
    }, { timestamp: nowIso() }));
  }

  function saveWaitingFor(itemInput) {
    const timestamp = nowIso();
    const cleanTitle = itemInput.title.trim();

    if (!cleanTitle) {
      return;
    }

    updateCollection("waitingFor", (currentItems) => {
      if (itemInput.id) {
        return currentItems.map((item) =>
          item.id === itemInput.id
            ? {
                ...item,
                title: cleanTitle,
                description: itemInput.description.trim(),
                updatedAt: timestamp,
              }
            : item,
        );
      }

      return [
        {
          id: createId(),
          title: cleanTitle,
          description: itemInput.description.trim(),
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        ...currentItems,
      ];
    });
  }

  function deleteWaitingFor(itemId) {
    updateCollection("waitingFor", (currentItems) =>
      currentItems.filter((item) => item.id !== itemId),
    );
  }

  function saveSomedayMaybe(itemInput) {
    const reference = kaizenDataRef.current.somedayMaybe.find(item => item.id === itemInput.id && item.sourceTaskId && ['nextActions', 'projectActions'].includes(item.sourceCollection));
    if (reference && kaizenDataRef.current[reference.sourceCollection].some(item => item.id === reference.sourceTaskId)) {
      return commandNextAction({ ...itemInput, type: 'edit', actionId: reference.sourceTaskId, sourceCollection: reference.sourceCollection });
    }
    const timestamp = nowIso();
    const cleanTitle = itemInput.title.trim();

    if (!cleanTitle) {
      return;
    }

    updateCollection("somedayMaybe", (currentItems) => {
      if (itemInput.id) {
        return currentItems.map((item) =>
          item.id === itemInput.id
            ? {
                ...item,
                title: cleanTitle,
                description: itemInput.description.trim(),
                updatedAt: timestamp,
              }
            : item,
        );
      }

      return [
        {
          id: createId(),
          title: cleanTitle,
          description: itemInput.description.trim(),
          createdAt: timestamp,
          updatedAt: timestamp,
        },
        ...currentItems,
      ];
    });
  }

  function deleteSomedayMaybe(itemId) {
    const reference = kaizenDataRef.current.somedayMaybe.find(item => item.id === itemId && item.sourceCollection === 'nextActions' && item.sourceTaskId);
    if (reference && kaizenDataRef.current.nextActions.some(item => item.id === reference.sourceTaskId)) {
      return commandNextAction({ type: 'delete', actionId: reference.sourceTaskId, sourceCollection: 'nextActions' });
    }
    updateCollection("somedayMaybe", (currentItems) =>
      currentItems.filter((item) => item.id !== itemId),
    );
  }

  function saveArchiveFolder(input) {
    const id = input.id || createId();
    const saved = updateCollection("archiveFolders", folders => saveFolder(folders, input, id, nowIso()));
    if (saved === false) throw new Error("Cartella non salvata. Verifica lo spazio disponibile e riprova.");
    return id;
  }

  async function saveArchiveItem(input) {
    const id = input.id || createId();
    const uploaded = input.files.length ? await sync.uploadArchiveAttachments(id, input.files) : [];
    try {
      const saved = updateCollection("archiveItems", (items, data) =>
        saveEntry(items, data.archiveFolders, input, id, uploaded, nowIso()));
      if (saved === false) throw new Error("Voce non salvata. Verifica lo spazio disponibile e riprova.");
    } catch (error) {
      if (uploaded.length) await sync.deleteArchiveAttachments(uploaded);
      throw error;
    }
  }

  async function deleteArchiveItem(itemId) {
    const item = archiveItems.find((archiveItem) => archiveItem.id === itemId);
    await sync.deleteArchiveAttachments(item?.attachments);
    updateCollection("archiveItems", (currentItems) =>
      currentItems.filter((item) => item.id !== itemId),
    );
  }

  if (!sync.authReady) {
    return (
      <div className="auth-shell">
        <main className="auth-panel">
          <p className="eyebrow">Kaizen Sync</p>
          <h1>KAIZEN</h1>
          <p className="empty-state">Recupero sessione...</p>
        </main>
      </div>
    );
  }

  if (!sync.isAuthenticated && sync.config.isConfigured) {
    return (
      <AuthScreen
        error={sync.authError}
        isConfigured={sync.config.isConfigured}
        onSubmit={sync.signIn}
      />
    );
  }

  const workspaceTools = (
    <div className="workspace-tools">
      <button className="workspace-brand" type="button" onClick={() => navigate("home")} aria-label="Kaizen, vai al Focus">
        <img alt="" src="/kaizen-icon.svg" width="25" height="25" />
        <span>Kaizen</span>
      </button>
      <BottomNav activeSection={activeSection} onNavigate={navigate} />
      <Reminders reminder={reminder} request={reminderRequest} today={today}
        onOpen={openReminder} onClose={() => setReminderRequest(null)} />
      <SyncStatus sync={sync} />
    </div>
  );

  if (activeSection === PRIMARY_SECTIONS.calendar) {
    return (
      <>
        {workspaceTools}
        <HomeCalendarPage
          calendarItems={calendarItems}
          date={today}
          onDeleteCalendarItem={deleteCalendarItem}
          onOpenReminder={openReminder}
          onNavigate={navigate}
          onSaveCalendarItem={saveCalendarItem}
          onScheduleTask={scheduleTaskInCalendar}
        />
      </>
    );
  }

  if (activeSection === PRIMARY_SECTIONS.habits) {
    return (
      <>
        {workspaceTools}
        <HabitsPage
          areas={areas}
          habits={habits}
          logs={habitLogs}
          onDeleteLog={deleteHabitLog}
          onOpenReminder={openReminder}
          onNavigate={navigate}
          onSaveHabit={saveHabit}
          onSaveLog={saveHabitLog}
          onSetHabitStatus={setHabitStatus}
          projects={projects}
          today={today}
        />
      </>
    );
  }

  if (activeSection === PRIMARY_SECTIONS.areas) {
    return (
      <>
        {workspaceTools}
        <AreasPage
          areas={areas}
          habits={habits}
          logs={habitLogs}
          nextActions={nextActions}
          onSaveArea={saveArea}
          onSetAreaStatus={setAreaStatus}
          projectActions={projectActions}
          projects={projects}
          today={today}
        />
      </>
    );
  }

  if (activeSection === PRIMARY_SECTIONS.progress) {
    return (
      <>
        {workspaceTools}
        <ProgressPage
          areas={areas.filter((area) => area.status !== "archived")}
          habits={habits}
          logs={habitLogs}
          onNavigate={navigate}
          projects={projects}
          today={today}
        />
      </>
    );
  }

  if (activeSection === PRIMARY_SECTIONS.gtd || activeSection === PRIMARY_SECTIONS.archive) {
    return (
      <>
        {workspaceTools}
        <GtdPage
          areas={areas}
          archiveItems={archiveItems}
          archiveFolders={kaizenData.archiveFolders}
          inArchive={activeSection === PRIMARY_SECTIONS.archive}
          onNavigate={navigate}
          canUpload={sync.canUseCloud}
          onSaveArchiveFolder={saveArchiveFolder}
          onCreateProject={createDetailedProject}
          onDeleteArchiveItem={deleteArchiveItem}
          onDownloadArchiveAttachment={sync.downloadArchiveAttachment}
          onDeleteProject={deleteProject}
          onMoveProjectToSomedayMaybe={moveProjectToSomedayMaybe}
          onMoveProjectToProjects={moveProjectToProjects}
          onDeleteSomedayMaybe={deleteSomedayMaybe}
          onDeleteWaitingFor={deleteWaitingFor}
          onSaveArchiveItem={saveArchiveItem}
          onNextActionCommand={commandNextAction}
          onToggleProjectAction={toggleProjectAction}
          onScheduleTask={scheduleTaskInCalendar}
          onSaveSomedayMaybe={saveSomedayMaybe}
          onSaveWaitingFor={saveWaitingFor}
          onUpdateProject={updateProject}
          projectActions={projectActions}
          projects={projects}
          somedayMaybe={somedayActionViews(kaizenData)}
          waitingFor={waitingFor}
          today={today}
        />
      </>
    );
  }

  if (activeSection === PRIMARY_SECTIONS.note && activeNoteSection) {
    const activeSectionConfig = NOTE_SECTIONS[activeNoteSection];
    const activeSectionNotes = sectionNotes.filter(
      (note) => note.section === activeNoteSection,
    );

    return (
      <>
        {workspaceTools}
        <NotesSection
          emptyMessage={activeSectionConfig.emptyMessage}
          eyebrow={activeSectionConfig.eyebrow}
          notes={activeSectionNotes}
          onBack={() => navigate(PRIMARY_SECTIONS.note)}
          onDeleteNote={deleteSectionNote}
          onSaveNote={(note) => saveSectionNote(activeNoteSection, note)}
          section={activeNoteSection}
          title={activeSectionConfig.title}
        />
      </>
    );
  }

  if (activeSection === PRIMARY_SECTIONS.note) {
    return (
      <>
        {workspaceTools}
        <NotesHub
          noteSections={NOTE_SECTIONS}
          notes={sectionNotes}
          onOpenSection={(section) => navigate(PRIMARY_SECTIONS.note, section)}
        />
      </>
    );
  }

  return (
    <>
      {workspaceTools}
      <Home
        areas={areas}
        date={today}
        habitLogs={habitLogs}
        habits={habits}
        inboxItems={inboxItems}
        nextActions={nextActions}
        projectActions={projectActions}
        onAddInboxItem={addInboxItem}
        onOpenReminder={openReminder}
        onClarifyInboxItem={clarifyInboxItem}
        onLogHabit={saveHabitLog}
        onNavigate={navigate}
        onNextActionCommand={commandNextAction}
        projects={projects}
      />
    </>
  );
}
