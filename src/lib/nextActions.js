import { getBrowserStorage } from "../utils/accountStorage.js";
import { createScheduledCalendarItem } from './calendarScheduling.js';
import { STORAGE_KEYS } from './kaizenData.js';

export const NEXT_ACTION_COLLECTIONS = ['nextActions', 'projectActions', 'calendarItems', 'somedayMaybe'];
const isSource = name => ['nextActions', 'projectActions'].includes(name);

export const isActiveProject = project => !project.status || project.status === 'active';

// Project actions keep their own identity and completion in both views.
export function nextActionViews(data) {
  const activeProjects = new Set(data.projects.filter(isActiveProject).map(project => project.id));
  return [
    ...data.nextActions.filter(action => action.showInNextActions !== false).map(action => ({ ...action, sourceCollection: 'nextActions' })),
    ...data.projectActions.filter(action => action.showInNextActions && activeProjects.has(action.projectId))
      .map(action => ({ ...action, sourceCollection: 'projectActions' })),
  ];
}

// A priority is a day marker, not a deadline or a calendar event.
export function splitFocusActions(actions, today) {
  const open = actions.filter(action => !action.completed);
  return {
    today: open.filter(action => action.focusDate === today),
    remaining: open.filter(action => action.focusDate !== today),
  };
}

export function somedayActionViews(data) {
  return data.somedayMaybe.map(item => {
    const source = isSource(item.sourceCollection) ? data[item.sourceCollection].find(action => action.id === item.sourceTaskId) : null;
    return source ? { ...item, title: source.title, description: source.description ?? source.clarifiedText ?? '' } : item;
  });
}

// An existing project editor may remove a source: preserve its deferred note.
export function reconcileSomedayReferences(previous, next, timestamp) {
  let changed = false;
  const somedayMaybe = next.somedayMaybe.map(item => {
    if (!isSource(item.sourceCollection) || !item.sourceTaskId || next[item.sourceCollection].some(action => action.id === item.sourceTaskId)) return item;
    changed = true;
    const source = previous[item.sourceCollection].find(action => action.id === item.sourceTaskId);
    const { sourceCollection, sourceTaskId, ...snapshot } = item;
    return { ...snapshot, title: source?.title ?? item.title,
      description: source?.description ?? source?.clarifiedText ?? item.description ?? '', updatedAt: timestamp,
      projectId: next.projects.some(project => project.id === item.projectId) ? item.projectId : null };
  });
  return changed ? { ...next, somedayMaybe } : next;
}

export function applyNextActionCommand(data, command, { id, timestamp }) {
  const { sourceCollection, actionId, type } = command;
  if (!isSource(sourceCollection)) throw new Error('Azione non disponibile.');
  const source = data[sourceCollection].find(action => action.id === actionId);
  if (!source) throw new Error('L’azione non è più disponibile.');
  const patch = changes => ({ ...data, [sourceCollection]: data[sourceCollection].map(action => action.id === actionId ? { ...action, ...changes, updatedAt: timestamp } : action) });
  function checkTodaySlot(alreadyToday) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(command.today || '')) throw new Error('Data non valida.');
    if (!alreadyToday && splitFocusActions(nextActionViews(data), command.today).today.length >= 3)
      throw new Error('Hai già tre priorità per oggi. Spostane prima una in Da fare.');
  }
  if (type === 'project-focus') {
    const { destination } = command;
    if (sourceCollection !== 'projectActions' || source.completed ||
        !data.projects.some(project => project.id === source.projectId && isActiveProject(project)) ||
        !['none', 'pending', 'today'].includes(destination)) throw new Error('Azione non disponibile.');
    const showInNextActions = destination !== 'none';
    const focusDate = destination === 'today' ? command.today : null;
    const unchanged = Boolean(source.showInNextActions) === showInNextActions && (source.focusDate ?? null) === focusDate;
    if (destination === 'today') checkTodaySlot(unchanged);
    if (unchanged) return data;
    return patch({ showInNextActions, focusDate });
  }
  if (type === 'focus-today' || type === 'focus-clear') {
    if (source.completed || !nextActionViews(data).some(action => action.id === actionId && action.sourceCollection === sourceCollection))
      throw new Error('L’azione non è più disponibile.');
    if (type === 'focus-clear') return source.focusDate == null ? data : patch({ focusDate: null });
    checkTodaySlot(source.focusDate === command.today);
    return source.focusDate === command.today ? data : patch({ focusDate: command.today });
  }
  if (type === 'set-completion') {
    if (command.expectedCompletedAt && source.completedAt !== command.expectedCompletedAt) {
      throw new Error('L’azione è già stata aggiornata.');
    }
    if (Boolean(source.completed) === command.completed) return data;
    const changes = { completed: command.completed, completedAt: command.completed ? timestamp : null };
    if (!command.completed && source.focusDate === command.today) {
      const visible = nextActionViews(data);
      const priorities = splitFocusActions(visible, command.today).today;
      if (priorities.length >= 3 && visible.some(action => action.id === actionId && action.sourceCollection === sourceCollection)) {
        changes.focusDate = null;
      }
    }
    return patch(changes);
  }
  if (type === 'edit') {
    const title = command.title?.trim();
    if (!title) throw new Error('Inserisci un titolo.');
    return patch({ title, description: (command.description || '').trim(), ...(sourceCollection === 'nextActions' ? { areaId: command.areaId ?? source.areaId ?? null } : {}) });
  }
  if (type === 'duplicate') {
    if (data.projectActions.some(action => action.id === id)) return data;
    const project = data.projects.find(project => project.id === command.projectId);
    if (!project) throw new Error('Scegli un progetto disponibile.');
    // Copy content only: no completion, identity, event or source references.
    const copy = { id, projectId: project.id, title: source.title,
      description: source.description ?? source.clarifiedText ?? '', areaId: source.areaId || project.areaId || null,
      completed: false, completedAt: null, createdAt: timestamp, updatedAt: timestamp,
      order: Math.max(-1, ...data.projectActions.filter(action => action.projectId === project.id).map(action => Number(action.order) || 0)) + 1 };
    return { ...data, projectActions: [...data.projectActions, copy] };
  }
  if (type === 'schedule' || type === 'someday') {
    if (source.showInNextActions === false) return data;
    const hidden = patch({ showInNextActions: false });
    if (type === 'schedule') {
      const item = createScheduledCalendarItem({ id, timestamp, schedule: command.schedule,
        sourceTask: { sourceCollection, sourceTaskId: actionId, sourceProjectId: source.projectId,
          title: source.title, description: source.description ?? source.clarifiedText ?? '' } });
      if (!item) throw new Error('Scegli una data valida.');
      return { ...hidden, calendarItems: [...data.calendarItems, item] };
    }
    if (data.somedayMaybe.some(item => item.sourceCollection === sourceCollection && item.sourceTaskId === actionId)) return hidden;
    return { ...hidden, somedayMaybe: [...data.somedayMaybe, { id, title: source.title,
      description: source.description ?? source.clarifiedText ?? '', sourceCollection, sourceTaskId: actionId,
      projectId: source.projectId || null, areaId: source.areaId || null, createdAt: timestamp, updatedAt: timestamp }] };
  }
  if (type === 'delete') {
    if (sourceCollection === 'projectActions') return patch({ showInNextActions: false });
    return { ...data, nextActions: data.nextActions.filter(action => action.id !== actionId),
      somedayMaybe: data.somedayMaybe.filter(item => !(item.sourceCollection === sourceCollection && item.sourceTaskId === actionId)),
      calendarItems: data.calendarItems.map(item => item.sourceCollection === sourceCollection && item.sourceTaskId === actionId
        ? { ...item, sourceCollection: null, sourceTaskId: null, sourceProjectId: null, updatedAt: timestamp } : item) };
  }
  throw new Error('Operazione non disponibile.');
}

// Account storage commits the changed collections, cache and queue in one write.
export function persistNextActionChange(data, names, records, queue, storage = getBrowserStorage()) {
  const entries = [...names.map(name => [STORAGE_KEYS[name], data[name]]),
    [STORAGE_KEYS.syncCache, { savedAt: new Date().toISOString(), records }], [STORAGE_KEYS.syncQueue, queue]];
  const written = [];
  try {
    if (storage.commit) {
      storage.commit(entries.map(([key, value]) => [key, JSON.stringify(value)]));
      return true;
    }
    for (const [key, value] of entries) {
      const serialized = JSON.stringify(value), previous = storage.getItem(key);
      if (previous === serialized) continue;
      storage.setItem(key, serialized);
      written.push([key, previous]);
    }
    return true;
  } catch {
    for (const [key] of written) storage.removeItem(key);
    for (const [key, previous] of written) if (previous !== null) storage.setItem(key, previous);
    return false;
  }
}
