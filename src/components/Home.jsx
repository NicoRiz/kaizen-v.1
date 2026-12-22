import { useMemo, useState } from "react";
import BottomNav from "./BottomNav.jsx";
import ClarifyInboxModal from "./ClarifyInboxModal.jsx";
import HomeSectionNav from "./HomeSectionNav.jsx";
import NextActionControls from './NextActionControls.jsx';
import { nextActionViews, splitFocusActions } from '../lib/nextActions.js';
import TodayHabits from "./TodayHabits.jsx";
import { AreaBadge } from "./ProgressUi.jsx";
import {
  createTaskDragPayload,
  TASK_DRAG_TYPE,
} from "../lib/calendarScheduling.js";
import { dateKey, formatDisplayDate } from "../utils/date.js";

function inboxCounterLabel(count) {
  if (count === 1) {
    return "1 cosa da chiarire";
  }

  return `${count} cose da chiarire`;
}

export default function Home({
  activeSection,
  areas,
  date,
  inboxItems,
  habitLogs,
  habits,
  nextActions,
  projectActions,
  onAddInboxItem,
  onClarifyInboxItem,
  onNavigate,
  onLogHabit,
  onNextActionCommand,
  onToggleNextAction,
  projects,
}) {
  const [captureText, setCaptureText] = useState("");
  const [clarifyingItem, setClarifyingItem] = useState(null);
  const [showCompletedActions, setShowCompletedActions] = useState(false);
  const [actionFeedback, setActionFeedback] = useState(null);
  const openInboxItems = useMemo(
    () => inboxItems.filter((item) => item.status === "open"),
    [inboxItems],
  );
  const activeNextActions = useMemo(
    () =>
      nextActionViews({ nextActions, projectActions, projects })
        .filter((action) => !action.completed)
        .sort((left, right) => (left.order || 0) - (right.order || 0)),
    [nextActions, projectActions, projects],
  );
  const completedNextActions = useMemo(
    () =>
      nextActionViews({ nextActions, projectActions, projects })
        .filter((action) => action.completed)
        .sort(
          (left, right) =>
            new Date(right.completedAt || right.createdAt) -
            new Date(left.completedAt || left.createdAt),
        ),
    [nextActions, projectActions, projects],
  );

  const focusGroups = splitFocusActions(activeNextActions, date);

  function changeFocus(action, isToday) {
    try {
      const saved = onNextActionCommand({ type: isToday ? 'focus-clear' : 'focus-today',
        actionId: action.id, sourceCollection: action.sourceCollection, today: dateKey() });
      if (saved === false) throw new Error('La modifica non è stata salvata.');
      setActionFeedback({ text: isToday ? 'Azione spostata in Da fare.' : 'Azione aggiunta a Oggi.' });
    } catch (error) {
      setActionFeedback({ error: true, text: error.message });
    }
  }

  function handleCapture(event) {
    event.preventDefault();
    onAddInboxItem(captureText);
    setCaptureText("");
  }

  return (
    <div className="app-shell">
      <main className="home">
        <header className="topbar">
          <div>
            <p className="eyebrow">{formatDisplayDate(date)}</p>
            <h1>Focus</h1>
          </div>
        </header>

        <HomeSectionNav activeSection="home" onNavigate={onNavigate} />

        <section className="panel capture-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Capture</p>
              <h2>Aggiungi cose alla Inbox</h2>
            </div>
          </div>

          <form className="quick-capture" onSubmit={handleCapture}>
            <input
              aria-label="Aggiungi cose alla Inbox"
              onChange={(event) => setCaptureText(event.target.value)}
              placeholder="Aggiungi qualcosa alla Inbox..."
              enterKeyHint="send"
              type="text"
              value={captureText}
            />
            <button
              aria-label="Aggiungi alla Inbox"
              className="add-button icon-add-button"
              disabled={!captureText.trim()}
              type="submit"
            >
              <span aria-hidden="true">&gt;</span>
            </button>
          </form>
        </section>

        <TodayHabits
          areas={areas}
          habits={habits}
          logs={habitLogs}
          onLog={onLogHabit}
          onOpenHabits={() => onNavigate("habits")}
          today={date}
        />

        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Inbox</p>
              <h2>{inboxCounterLabel(openInboxItems.length)}</h2>
            </div>
            <span className="counter">{openInboxItems.length}</span>
          </div>

          {openInboxItems.length === 0 ? (
            <p className="empty-state">0 cose da chiarire</p>
          ) : (
            <ul className="simple-list">
              {openInboxItems.map((item) => (
                <li className="simple-list-item" key={item.id}>
                  <button
                    className="simple-list-main"
                    onClick={() => setClarifyingItem(item)}
                    type="button"
                  >
                    <strong>{item.originalText}</strong>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel" data-next-actions-panel tabIndex={-1}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">Operativa</p>
              <h2>Prossime Azioni</h2>
            </div>
            <span className="counter">{activeNextActions.length}</span>
          </div>

          {actionFeedback && <p className={`next-action-feedback ${actionFeedback.error ? 'is-error' : ''}`} role={actionFeedback.error ? 'alert' : 'status'}>{actionFeedback.text}</p>}
          <div className="focus-action-grid">
            {[
              { title: "Oggi", hint: "Le tue priorità di oggi", isToday: true, actions: focusGroups.today, empty: "Nessuna priorità per oggi.", id: "today-next-actions" },
              { title: "Da fare", hint: "Tutte le altre prossime azioni", isToday: false, actions: focusGroups.remaining, empty: "Nessuna prossima azione.", id: "pending-next-actions" },
            ].map(group => (
              <section className={`focus-action-column ${group.isToday ? "focus-action-today" : ""}`} key={group.id} aria-label={group.title}>
                <div className="focus-action-heading">
                  <div><h3>{group.title}</h3><p>{group.hint}</p></div>
                  <span className="counter">{group.actions.length}</span>
                </div>
                {group.actions.length === 0 ? <p className="empty-state compact-empty">{group.empty}</p> :
                  <ul className="task-list" id={group.id}>
              {group.actions.map((action) => (
                <li
                  className="task-item next-action-item schedulable-task"
                  draggable
                  key={`${action.sourceCollection}:${action.id}`}
                  onDragStart={(event) => {
                    event.dataTransfer.effectAllowed = "copy";
                    event.dataTransfer.setData(
                      TASK_DRAG_TYPE,
                      createTaskDragPayload(action, action.sourceCollection),
                    );
                  }}
                >
                  <label className="task-check">
                    <input
                      checked={action.completed}
                      aria-label={`Completa azione ${action.title}`}
                      onChange={() => onToggleNextAction(action.id, action.sourceCollection)}
                      type="checkbox"
                    />
                    <span />
                  </label>
                  <div className="task-content">
                    <strong>{action.title}</strong>
                    {action.sourceCollection === 'projectActions' && <small>Progetto: {projects.find(project => project.id === action.projectId)?.title}</small>}
                    <button className="focus-move" type="button"
                      aria-label={`${group.isToday ? "Rimetti in Da fare" : "Metti in Oggi"}: ${action.title}`}
                      onClick={() => changeFocus(action, group.isToday)}>
                      {group.isToday ? "← Da fare" : "＋ Oggi"}
                    </button>
                    <AreaBadge
                      area={areas.find((area) => area.id === action.areaId)}
                      subtle
                    />
                  </div>
                  <NextActionControls action={action} areas={areas} projects={projects} today={date} onCommand={onNextActionCommand} onFeedback={setActionFeedback} />
                </li>
              ))}
                  </ul>}
              </section>
            ))}
          </div>

          <div className="completed-actions">
            <button
              aria-expanded={showCompletedActions}
              className="completed-toggle"
              onClick={() => setShowCompletedActions((isOpen) => !isOpen)}
              type="button"
            >
              <span>Completate ({completedNextActions.length})</span>
              <span aria-hidden="true">{showCompletedActions ? "^" : "v"}</span>
            </button>

            {showCompletedActions && (
              completedNextActions.length === 0 ? (
                <p className="empty-state compact-empty">
                  Nessuna azione completata.
                </p>
              ) : (
                <ul className="task-list completed-action-list">
                  {completedNextActions.map((action) => (
                    <li className="task-item next-action-item is-completed" key={`${action.sourceCollection}:${action.id}`}>
                      <label className="task-check">
                        <input
                          checked={action.completed}
                          aria-label={`Riapri azione ${action.title}`}
                          onChange={() => onToggleNextAction(action.id, action.sourceCollection)}
                          type="checkbox"
                        />
                        <span />
                      </label>
                      <div className="task-content">
                        <strong>{action.title}</strong>
                        {action.sourceCollection === 'projectActions' && <small>Progetto: {projects.find(project => project.id === action.projectId)?.title}</small>}
                        {action.completedAt && (
                          <small className="completed-date">
                            Completata il{" "}
                            {new Intl.DateTimeFormat("it-IT", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                            }).format(new Date(action.completedAt))}
                          </small>
                        )}
                      </div>
                      <NextActionControls action={action} areas={areas} projects={projects} today={date} onCommand={onNextActionCommand} onFeedback={setActionFeedback} />
                    </li>
                  ))}
                </ul>
              )
            )}
          </div>
        </section>
      </main>

      <BottomNav activeSection={activeSection} onNavigate={onNavigate} />

      {clarifyingItem && (
        <ClarifyInboxModal
          areas={areas}
          item={clarifyingItem}
          onClose={() => setClarifyingItem(null)}
          onSubmit={async (result) => {
            await onClarifyInboxItem(clarifyingItem.id, result);
            setClarifyingItem(null);
          }}
          projects={projects.filter(project => project.status !== 'someday')}
          today={date}
        />
      )}

    </div>
  );
}
