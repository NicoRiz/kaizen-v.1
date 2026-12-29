import { useLayoutEffect, useMemo, useRef, useState } from "react";
import ClarifyInboxModal from "./ClarifyInboxModal.jsx";
import HomeSectionNav from "./HomeSectionNav.jsx";
import NextActionControls from "./NextActionControls.jsx";
import TodayHabits from "./TodayHabits.jsx";
import { AreaBadge } from "./ProgressUi.jsx";
import { createTaskDragPayload, TASK_DRAG_TYPE } from "../lib/calendarScheduling.js";
import { nextActionViews, splitFocusActions } from "../lib/nextActions.js";
import { dateKey, formatDisplayDate } from "../utils/date.js";

const completedDateFormat = new Intl.DateTimeFormat("it-IT", {
  day: "2-digit", month: "short", year: "numeric",
});

function actionKey(action) {
  return `${action.sourceCollection}:${action.id}`;
}

export default function Home({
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
  onOpenReminder,
  projects,
}) {
  const [captureText, setCaptureText] = useState("");
  const [expandInbox, setExpandInbox] = useState(false);
  const [clarifyingItem, setClarifyingItem] = useState(null);
  const [showCompletedActions, setShowCompletedActions] = useState(false);
  const [actionFeedback, setActionFeedback] = useState(null);
  const [completionFeedback, setCompletionFeedback] = useState(null);
  const [captureFeedback, setCaptureFeedback] = useState("");
  const actionsPanel = useRef(null);
  const nextFocus = useRef(null);
  const openInboxItems = inboxItems.filter((item) => item.status === "open");
  const actions = useMemo(
    () => nextActionViews({ nextActions, projectActions, projects }),
    [nextActions, projectActions, projects],
  );
  const activeActions = actions.filter(action => !action.completed)
    .sort((left, right) => (left.order || 0) - (right.order || 0));
  const completedActions = actions.filter(action => action.completed)
    .sort((left, right) => new Date(right.completedAt || right.createdAt) - new Date(left.completedAt || left.createdAt));
  const focusGroups = splitFocusActions(activeActions, date);
  const completedToday = completedActions.filter(action => action.completedAt && dateKey(new Date(action.completedAt)) === date).length;

  useLayoutEffect(() => {
    const request = nextFocus.current;
    if (!request) return;
    nextFocus.current = null;
    const rows = [...actionsPanel.current.querySelectorAll("[data-action-key]")];
    const control = rows.find(row => row.dataset.actionKey === request.key)?.querySelector(request.selector);
    (control || actionsPanel.current.querySelector(".completed-toggle"))?.focus();
  });

  function runAction(action, command) {
    return onNextActionCommand({
      ...command,
      actionId: action.id,
      sourceCollection: action.sourceCollection,
    });
  }

  function changeFocus(action, isToday, event) {
    try {
      runAction(action, { type: isToday ? "focus-clear" : "focus-today" });
      if (document.activeElement === event.currentTarget) {
        nextFocus.current = { key: actionKey(action), selector: ".focus-move" };
      }
      setActionFeedback({ text: isToday ? "Azione spostata in Da fare." : "Azione aggiunta a Oggi." });
    } catch (error) {
      setActionFeedback({ error: true, text: error.message });
    }
  }

  function setCompletion(action, completed, event, expectedCompletedAt) {
    try {
      const completedAt = runAction(action, { type: "set-completion", completed, expectedCompletedAt });
      if (document.activeElement === event.currentTarget) {
        const group = event.currentTarget.closest(".task-list");
        const row = event.currentTarget.closest("li");
        const neighbour = row?.nextElementSibling || row?.previousElementSibling;
        const targetKey = completed && group ? neighbour?.dataset.actionKey : actionKey(action);
        nextFocus.current = { key: targetKey, selector: ".task-check input" };
      }
      setCompletionFeedback({
        text: completed ? "Azione completata" : "Azione riaperta",
        undo: completed ? { action, completedAt } : null,
      });
    } catch (error) {
      setCompletionFeedback({ error: true, text: error.message });
    }
  }

  function handleCapture(event) {
    event.preventDefault();
    if (!captureText.trim()) return;
    if (onAddInboxItem(captureText) === false) {
      setCaptureFeedback("Salvataggio non riuscito. Riprova.");
      return;
    }
    setCaptureText("");
    setCaptureFeedback("Aggiunto alla Inbox.");
  }

  function renderAction(action, isToday = false) {
    const project = action.projectId && projects.find(item => item.id === action.projectId);
    const area = areas.find(item => item.id === action.areaId);
    return (
      <li
        className={`task-item next-action-item ${action.completed ? "is-completed" : "schedulable-task"}`}
        data-action-key={actionKey(action)}
        draggable={!action.completed}
        key={actionKey(action)}
        onDragStart={(event) => {
          event.dataTransfer.effectAllowed = "copy";
          event.dataTransfer.setData(TASK_DRAG_TYPE, createTaskDragPayload(action, action.sourceCollection));
        }}
      >
        <label className="task-check">
          <input
            checked={Boolean(action.completed)}
            aria-label={`${action.completed ? "Riapri" : "Completa"} azione ${action.title}`}
            onChange={(event) => setCompletion(action, event.target.checked, event)}
            type="checkbox"
          />
          <span aria-hidden="true" />
        </label>
        <div className="task-content">
          <strong>{action.title}</strong>
          {(project || area || (action.completed && action.completedAt)) && (
            <div className="focus-task-meta">
              {project && <small>{project.title}</small>}
              <AreaBadge area={area} subtle />
              {action.completed && action.completedAt && (
                <small>Completata il {completedDateFormat.format(new Date(action.completedAt))}</small>
              )}
            </div>
          )}
          {!action.completed && (
            <button
              className="focus-move"
              type="button"
              aria-label={`${isToday ? "Rimetti in Da fare" : "Metti in Oggi"}: ${action.title}`}
              onClick={(event) => changeFocus(action, isToday, event)}
            >
              {isToday ? "← Da fare" : "+ Oggi"}
            </button>
          )}
        </div>
        <NextActionControls
          action={action}
          areas={areas}
          projects={projects}
          today={date}
          onCommand={onNextActionCommand}
          onFeedback={setActionFeedback}
          onOpenReminder={onOpenReminder}
        />
      </li>
    );
  }

  return (
    <div className="app-shell">
      <main className="home focus-page">
        <header className="topbar">
          <div>
            <p className="eyebrow focus-date">{formatDisplayDate(date)}</p>
            <h1>Focus</h1>
          </div>
          <button className="archive-link" type="button" onClick={() => onNavigate("archive")}>
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor"
              strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="5" rx="1.5" />
              <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M10 13h4" />
            </svg>
            Archivio
          </button>
        </header>
        <HomeSectionNav activeSection="home" onNavigate={onNavigate} />

        <div className="focus-workspace">
          <section className="panel capture-panel" aria-label="Acquisizione rapida">
            <h2>Acquisizione rapida</h2>
            <form className="quick-capture" onSubmit={handleCapture}>
              <input
                aria-label="Aggiungi cose alla Inbox"
                onChange={(event) => { setCaptureText(event.target.value); setCaptureFeedback(""); }}
                placeholder="Aggiungi qualcosa alla Inbox"
                enterKeyHint="send"
                type="text"
                value={captureText}
              />
              <button aria-label="Aggiungi alla Inbox" className="add-button icon-add-button" disabled={!captureText.trim()} type="submit">
                <span aria-hidden="true">↑</span>
              </button>
            </form>
            <p role="status" className={captureFeedback ? "capture-feedback" : "visually-hidden"}>{captureFeedback}</p>
            <section className="focus-inbox" aria-label="Inbox">
              <div className="section-heading">
                <h2>Inbox</h2>
                <span className="focus-count" aria-label={`${openInboxItems.length} da chiarire`}>{openInboxItems.length}</span>
              </div>
              {openInboxItems.length === 0 ? (
                <p className="focus-empty">Niente da chiarire.</p>
              ) : (
                <ul className="simple-list">
                  {openInboxItems.slice(0, expandInbox ? undefined : 3).map(item => (
                    <li className="simple-list-item" key={item.id}>
                      <button className="simple-list-main" onClick={() => setClarifyingItem(item)} type="button">
                        <strong>{item.originalText}</strong><span aria-hidden="true">›</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {openInboxItems.length > 3 && (
                <button type="button" className="text-link-button" aria-expanded={expandInbox}
                  onClick={() => setExpandInbox(value => !value)}>
                  {expandInbox ? "Mostra meno" : "Mostra altre " + (openInboxItems.length - 3)}
                </button>
              )}
            </section>
          </section>

          <section className="panel focus-actions-panel" data-next-actions-panel ref={actionsPanel} tabIndex={-1}>
            <header className="section-heading focus-actions-header">
              <h2>Prossime azioni</h2>
              {completedToday > 0 && <span className="focus-done-today"><span aria-hidden="true">✓ </span>{completedToday} {completedToday === 1 ? "completata" : "completate"} oggi</span>}
            </header>
            <p className={actionFeedback ? `next-action-feedback ${actionFeedback.error ? "is-error" : ""}` : "visually-hidden"}
              role={actionFeedback?.error ? "alert" : "status"}>{actionFeedback?.text}</p>

            <section className="focus-action-column focus-action-today" aria-label="Oggi">
              <div className="focus-action-heading">
                <div>
                  <h3>Oggi</h3>
                  <p>Le tue priorità</p>
                </div>
                <span className="priority-slots" aria-label={`${focusGroups.today.length} priorità aperte`}>
                  {focusGroups.today.length}
                </span>
              </div>
              {focusGroups.today.length > 0 ? (
                <ul className="task-list" id="today-next-actions">{focusGroups.today.map(action => renderAction(action, true))}</ul>
              ) : <p className="focus-empty">Scegli le azioni da <strong>Da fare</strong>.</p>}
            </section>

            <section className="focus-action-column" aria-label="Da fare">
              <div className="focus-action-heading">
                <h3>Da fare</h3>
                <span className="focus-count">{focusGroups.remaining.length}</span>
              </div>
              {focusGroups.remaining.length > 0 ? (
                <ul className="task-list" id="pending-next-actions">{focusGroups.remaining.map(action => renderAction(action))}</ul>
              ) : <p className="focus-empty">Nessuna azione in attesa.</p>}
            </section>

            <div className="completed-actions">
              <button aria-controls="focus-completed" aria-expanded={showCompletedActions} className="completed-toggle"
                onClick={() => setShowCompletedActions(isOpen => !isOpen)} type="button">
                <span>Completate ({completedActions.length})</span>
                <span aria-hidden="true">{showCompletedActions ? "⌃" : "⌄"}</span>
              </button>
              <div id="focus-completed" hidden={!showCompletedActions}>
                {showCompletedActions && (completedActions.length === 0 ? (
                  <p className="focus-empty">Nessuna azione completata.</p>
                ) : (
                  <ul className="task-list completed-action-list">{completedActions.map(action => renderAction(action))}</ul>
                ))}
              </div>
            </div>
          </section>

          <div className="focus-support">
            <TodayHabits
              areas={areas}
              habits={habits}
              logs={habitLogs}
              onLog={onLogHabit}
              onOpenHabits={() => onNavigate("habits")}
              today={date}
            />
          </div>
        </div>
      </main>
      <div className={completionFeedback ? "completion-notice" : "visually-hidden"}>
        <span role="status">
          {completionFeedback && !completionFeedback.error && <span className="completion-mark" aria-hidden="true">✓</span>}
          {completionFeedback?.text}
        </span>
        {completionFeedback?.undo && (
          <button type="button" onClick={(event) => setCompletion(completionFeedback.undo.action, false, event, completionFeedback.undo.completedAt)}>
            Annulla
          </button>
        )}
        {completionFeedback && (
          <button aria-label="Chiudi conferma" className="notice-close" type="button"
            onClick={() => { setCompletionFeedback(null); actionsPanel.current.querySelector(".completed-toggle")?.focus(); }}>
            ×
          </button>
        )}
      </div>

      {clarifyingItem && (
        <ClarifyInboxModal
          areas={areas}
          item={clarifyingItem}
          onClose={() => setClarifyingItem(null)}
          onSubmit={async (result) => {
            await onClarifyInboxItem(clarifyingItem.id, result);
            setClarifyingItem(null);
          }}
          projects={projects.filter(project => project.status !== "someday")}
          today={date}
        />
      )}
    </div>
  );
}
