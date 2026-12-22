import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, dateKey, parseDateKey } from "../utils/date.js";
import ScheduleTaskModal from "./ScheduleTaskModal.jsx";
import {
  CALENDAR_ITEM_DRAG_TYPE,
  parseTaskDragPayload,
  TASK_DRAG_TYPE,
} from "../lib/calendarScheduling.js";

const views = { day: "Giorno", week: "Settimana", month: "Mese", agenda: "Agenda" };
const TOUCH_DRAG_DELAY_MS = 320;
const TOUCH_MOVE_TOLERANCE_PX = 10;
const TOUCH_EDGE_SCROLL_ZONE_PX = 72;
const TOUCH_EDGE_SCROLL_SPEED_PX = 12;

function formatDayLabel(value, withMonth = false) {
  return new Intl.DateTimeFormat("it-IT", {
    weekday: "short",
    day: "numeric",
    month: withMonth ? "short" : undefined,
  }).format(parseDateKey(value));
}

function formatWeekTitle(days) {
  const firstDay = parseDateKey(days[0]);
  const lastDay = parseDateKey(days[days.length - 1]);
  const sameMonth = firstDay.getMonth() === lastDay.getMonth();
  const firstLabel = new Intl.DateTimeFormat("it-IT", {
    day: "numeric",
    month: sameMonth ? undefined : "short",
  }).format(firstDay);
  const lastLabel = new Intl.DateTimeFormat("it-IT", {
    day: "numeric",
    month: "short",
  }).format(lastDay);

  return `${firstLabel} - ${lastLabel}`;
}

function formatMonthTitle(value) {
  return new Intl.DateTimeFormat("it-IT", {
    month: "long",
    year: "numeric",
  }).format(parseDateKey(value));
}

function startOfWeek(value) {
  const date = parseDateKey(value);
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  return dateKey(date);
}

function getMonthDays(value) {
  const date = parseDateKey(value);
  const year = date.getFullYear();
  const month = date.getMonth();
  const days = [];
  const cursor = new Date(year, month, 1);

  while (cursor.getMonth() === month) {
    days.push(dateKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }

  return days;
}

function addMonths(value, amount) {
  const date = parseDateKey(value);
  return dateKey(new Date(date.getFullYear(), date.getMonth() + amount, 1));
}

function sortItems(items) {
  return [...items].sort((left, right) => {
    if (left.date !== right.date) {
      return left.date.localeCompare(right.date);
    }

    return (left.startTime || "99:99").localeCompare(right.startTime || "99:99");
  });
}

function EventModal({ item, onClose, onDelete, onOpenReminder, onSubmit, today }) {
  const [title, setTitle] = useState(item?.title || "");
  const [description, setDescription] = useState(item?.description || "");
  const [date, setDate] = useState(item?.date || today);
  const [startTime, setStartTime] = useState(item?.startTime || "");
  const [endTime, setEndTime] = useState(item?.endTime || "");
  const [error, setError] = useState("");
  const [weeks, setWeeks] = useState(1);
  const [configureReminder, setConfigureReminder] = useState(false);
  const [isConfirmingDelete, setIsConfirmingDelete] = useState(false);

  function handleSubmit(event) {
    event.preventDefault();

    if (!title.trim() || !date) {
      return;
    }

    if (startTime && endTime && startTime >= endTime) {
      setError("Scegli un’ora di fine successiva all’inizio.");
      return;
    }
    const saved = onSubmit({
      id: item?.id,
      title,
      description,
      date,
      startTime,
      endTime,
      weeks,
    }, configureReminder);
    if (!saved) setError("Evento non salvato. Controlla lo spazio disponibile e riprova.");
  }

  function handleDelete() {
    if (!item) {
      return;
    }

    if (!isConfirmingDelete) {
      setIsConfirmingDelete(true);
      return;
    }

    onDelete(item.id);
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section
        aria-labelledby="calendar-modal-title"
        aria-modal="true"
        className="modal"
        role="dialog"
      >
        <div className="modal-heading">
          <h2 id="calendar-modal-title">
            {item ? "Modifica evento" : "Nuovo evento"}
          </h2>
          <button
            aria-label="Chiudi"
            className="ghost-button"
            onClick={onClose}
            type="button"
          >
            x
          </button>
        </div>

        {item && (
          <button
            className={`secondary-button danger-button event-delete-button ${
              isConfirmingDelete ? "is-confirming" : ""
            }`}
            onClick={handleDelete}
            type="button"
          >
            {isConfirmingDelete ? "Conferma elimina" : "Elimina evento"}
          </button>
        )}

        {item && onOpenReminder && (
          <button className="secondary-button event-reminder-button" type="button"
            onClick={() => onOpenReminder("calendarItems", item.id)}>Configura promemoria</button>
        )}

        <form className="task-form" onSubmit={handleSubmit}>
          <label>
            Titolo
            <input
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
              type="text"
              value={title}
            />
          </label>

          <label>
            Data
            <input
              onChange={(event) => setDate(event.target.value)}
              required
              type="date"
              value={date}
            />
          </label>

          <div className="form-grid">
            <label>
              Ora inizio
              <input
                onChange={(event) => setStartTime(event.target.value)}
                type="time"
                value={startTime}
              />
            </label>
            <label>
              Ora fine
              <input
                onChange={(event) => setEndTime(event.target.value)}
                type="time"
                value={endTime}
              />
            </label>
          </div>

          {startTime && (
            <div className="calendar-durations" role="group" aria-label="Durata">
              {[15, 30, 60, 90].map(minutes => {
                const [hours, minute] = startTime.split(":").map(Number);
                const finish = hours * 60 + minute + minutes;
                const value = [Math.floor(finish / 60), finish % 60].map(n => String(n).padStart(2, "0")).join(":");
                return <button key={minutes} type="button" disabled={finish >= 1440}
                  aria-pressed={endTime === value} onClick={() => setEndTime(value)}>{minutes} min</button>;
              })}
            </div>
          )}
          {!item && (
            <label>Ripeti
              <select value={weeks} onChange={event => setWeeks(Number(event.target.value))}>
                <option value={1}>Una volta</option>
                {[2, 4, 8].map(n => <option key={n} value={n}>Ogni settimana per {n} settimane</option>)}
              </select>
              {weeks > 1 && <small>Ogni evento si modifica separatamente. Il promemoria si imposta sul primo.</small>}
            </label>
          )}
          {!item && onOpenReminder && (
            <label className="calendar-remind"><input type="checkbox" checked={configureReminder}
              onChange={event => setConfigureReminder(event.target.checked)} /> Imposta un promemoria dopo il salvataggio</label>
          )}
          {error && <p role="alert">{error}</p>}
          <label>
            Descrizione
            <textarea
              onChange={(event) => setDescription(event.target.value)}
              value={description}
            />
          </label>

          <div className="modal-actions">
            <button className="secondary-button" onClick={onClose} type="button">
              Annulla
            </button>
            <button className="submit-button" disabled={!title.trim()} type="submit">
              Salva
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export default function CalendarPanel({
  initialView = "week",
  items,
  onDeleteItem,
  onOpenReminder,
  onSaveItem,
  onScheduleTask,
  today,
}) {
  const [view, setView] = useState(initialView === "month" ? "month" : "week");
  const [cursorDate, setCursorDate] = useState(today);
  const [editingItem, setEditingItem] = useState(null);
  const [creationDay, setCreationDay] = useState(null);
  const [dropTargetDate, setDropTargetDate] = useState(null);
  const [pendingTaskSchedule, setPendingTaskSchedule] = useState(null);
  const [touchDrag, setTouchDrag] = useState(null);
  const touchDragRef = useRef(null);
  const suppressClickUntilRef = useRef(0);
  const days = useMemo(() => {
    if (view === "day") return [cursorDate];
    if (view === "agenda") return Array.from({ length: 30 }, (_, index) => addDays(cursorDate, index));
    if (view === "month") {
      return getMonthDays(cursorDate);
    }

    const weekStart = startOfWeek(cursorDate);
    return Array.from({ length: 7 }, (_, index) => addDays(weekStart, index));
  }, [cursorDate, view]);
  const sortedItems = useMemo(() => sortItems(items), [items]);
  const periodTitle = view === "month" ? formatMonthTitle(cursorDate)
    : view === "day" ? formatDayLabel(cursorDate, true) : formatWeekTitle(days);
  const byDay = new Map(days.map(day => [day, []]));
  for (const item of sortedItems) byDay.get(item.date)?.push(item);
  const shownDays = view === "agenda" ? days.filter(day => byDay.get(day).length) : days;

  function clearTouchDrag() {
    const currentDrag = touchDragRef.current;

    if (currentDrag?.activationTimer) {
      window.clearTimeout(currentDrag.activationTimer);
    }
    if (currentDrag?.scrollFrame) {
      window.cancelAnimationFrame(currentDrag.scrollFrame);
    }

    touchDragRef.current = null;
    setTouchDrag(null);
    setDropTargetDate(null);
  }

  function findDropTargetDate(clientX, clientY) {
    return document
      .elementFromPoint(clientX, clientY)
      ?.closest(".calendar-day[data-date]")
      ?.getAttribute("data-date") || null;
  }

  useEffect(() => {
    function handleTouchMove(event) {
      const currentDrag = touchDragRef.current;

      if (!currentDrag) {
        return;
      }

      if (event.touches.length !== 1) {
        clearTouchDrag();
        return;
      }

      const touch = event.touches[0];
      const movedDistance = Math.hypot(
        touch.clientX - currentDrag.startX,
        touch.clientY - currentDrag.startY,
      );

      if (!currentDrag.active) {
        if (movedDistance > TOUCH_MOVE_TOLERANCE_PX) {
          clearTouchDrag();
        }
        return;
      }

      event.preventDefault();
      currentDrag.clientX = touch.clientX;
      currentDrag.clientY = touch.clientY;
      const targetDate = findDropTargetDate(touch.clientX, touch.clientY);
      setDropTargetDate(targetDate);
      setTouchDrag((current) =>
        current
          ? { ...current, clientX: touch.clientX, clientY: touch.clientY }
          : current,
      );

      const scrollDirection =
        touch.clientY < TOUCH_EDGE_SCROLL_ZONE_PX
          ? -1
          : touch.clientY > window.innerHeight - TOUCH_EDGE_SCROLL_ZONE_PX
            ? 1
            : 0;

      if (scrollDirection !== currentDrag.scrollDirection) {
        if (currentDrag.scrollFrame) {
          window.cancelAnimationFrame(currentDrag.scrollFrame);
          currentDrag.scrollFrame = null;
        }

        currentDrag.scrollDirection = scrollDirection;

        if (scrollDirection) {
          const scrollAtEdge = () => {
            const activeDrag = touchDragRef.current;

            if (!activeDrag?.active || !activeDrag.scrollDirection) {
              return;
            }

            window.scrollBy(0, activeDrag.scrollDirection * TOUCH_EDGE_SCROLL_SPEED_PX);
            setDropTargetDate(
              findDropTargetDate(activeDrag.clientX, activeDrag.clientY),
            );
            activeDrag.scrollFrame = window.requestAnimationFrame(scrollAtEdge);
          };

          currentDrag.scrollFrame = window.requestAnimationFrame(scrollAtEdge);
        }
      }
    }

    function handleTouchEnd(event) {
      const currentDrag = touchDragRef.current;

      if (!currentDrag) {
        return;
      }

      if (!currentDrag.active) {
        clearTouchDrag();
        return;
      }

      event.preventDefault();
      const touch = event.changedTouches[0];
      const targetDate = touch
        ? findDropTargetDate(touch.clientX, touch.clientY)
        : null;

      suppressClickUntilRef.current = performance.now() + 500;
      clearTouchDrag();

      if (targetDate && targetDate !== currentDrag.item.date) {
        onSaveItem({ ...currentDrag.item, date: targetDate });
      }
    }

    document.addEventListener("touchmove", handleTouchMove, { passive: false });
    document.addEventListener("touchend", handleTouchEnd, { passive: false });
    document.addEventListener("touchcancel", clearTouchDrag);

    return () => {
      const currentDrag = touchDragRef.current;
      if (currentDrag?.activationTimer) {
        window.clearTimeout(currentDrag.activationTimer);
      }
      document.removeEventListener("touchmove", handleTouchMove);
      document.removeEventListener("touchend", handleTouchEnd);
      document.removeEventListener("touchcancel", clearTouchDrag);
    };
  }, [onSaveItem]);

  function handleEventTouchStart(event, item) {
    if (event.touches.length !== 1) {
      clearTouchDrag();
      return;
    }

    const touch = event.touches[0];
    const eventRect = event.currentTarget.getBoundingClientRect();
    const pendingDrag = {
      active: false,
      activationTimer: null,
      clientX: touch.clientX,
      clientY: touch.clientY,
      grabOffsetX: touch.clientX - eventRect.left,
      grabOffsetY: touch.clientY - eventRect.top,
      item,
      scrollDirection: 0,
      scrollFrame: null,
      startX: touch.clientX,
      startY: touch.clientY,
      width: eventRect.width,
    };

    pendingDrag.activationTimer = window.setTimeout(() => {
      const currentDrag = touchDragRef.current;

      if (currentDrag !== pendingDrag) {
        return;
      }

      currentDrag.active = true;
      currentDrag.activationTimer = null;
      setDropTargetDate(item.date);
      setTouchDrag({ ...currentDrag });
    }, TOUCH_DRAG_DELAY_MS);

    touchDragRef.current = pendingDrag;
  }

  function moveCursor(direction) {
    setCursorDate((currentDate) =>
      view === "month" ? addMonths(currentDate, direction) : addDays(currentDate, direction * days.length),
    );
  }

  function handleDayDragOver(event, day) {
    const acceptedTypes = [TASK_DRAG_TYPE, CALENDAR_ITEM_DRAG_TYPE];
    const dragTypes = Array.from(event.dataTransfer.types || []);

    if (!acceptedTypes.some((type) => dragTypes.includes(type))) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = dragTypes.includes(TASK_DRAG_TYPE)
      ? "copy"
      : "move";
    setDropTargetDate(day);
  }

  function handleDayDrop(event, day) {
    event.preventDefault();
    setDropTargetDate(null);

    const taskPayload = parseTaskDragPayload(
      event.dataTransfer.getData(TASK_DRAG_TYPE),
    );

    if (taskPayload) {
      setPendingTaskSchedule({ sourceTask: taskPayload, date: day });
      return;
    }

    const calendarItemId = event.dataTransfer.getData(CALENDAR_ITEM_DRAG_TYPE);
    const calendarItem = items.find((item) => item.id === calendarItemId);

    if (calendarItem && calendarItem.date !== day) {
      onSaveItem({ ...calendarItem, date: day });
    }
  }

  return (
    <section className="panel calendar-panel" aria-label="Calendario">
      <div className="calendar-tools">
        <div className="segmented-control calendar-views" role="group" aria-label="Vista calendario">
          {Object.entries(views).map(([key, label]) => (
            <button key={key} className={view === key ? "is-selected" : ""} aria-pressed={view === key}
              type="button" onClick={() => setView(key)}>{label}</button>
          ))}
        </div>
        <button type="button" className="add-button" aria-label="Nuovo evento" onClick={() => setCreationDay(cursorDate)}>
          + Evento
        </button>
      </div>
      <div className="calendar-period">
        <button aria-label="Periodo precedente" className="calendar-nav-button" type="button" onClick={() => moveCursor(-1)}>‹</button>
        <strong aria-live="polite">{periodTitle}</strong>
        <button aria-label="Periodo successivo" className="calendar-nav-button" type="button" onClick={() => moveCursor(1)}>›</button>
        <button className="secondary-button" type="button" onClick={() => setCursorDate(today)}>Oggi</button>
        <input aria-label="Vai alla data" type="date" value={cursorDate}
          onChange={event => { if (event.target.value) setCursorDate(event.target.value); }} />
      </div>
      {view === "month" && (
        <div className="calendar-weekdays" aria-hidden="true">
          {["Lun", "Mar", "Mer", "Gio", "Ven", "Sab", "Dom"].map(day => <span key={day}>{day}</span>)}
        </div>
      )}
      {shownDays.length === 0 && <p className="empty-state">Nessun evento in questi 30 giorni.</p>}
      <div className={`calendar-grid calendar-grid--${view}`}>
        {shownDays.map((day, dayIndex) => {
          const dayItems = byDay.get(day);
          const isToday = day === today;

          return (
            <article
              className={`calendar-day ${isToday ? "is-today" : ""} ${
                dropTargetDate === day ? "is-drop-target" : ""
              }`}
              data-date={day}
              key={day}
              style={
                view === "month" && dayIndex === 0
                  ? {
                      gridColumnStart:
                        ((parseDateKey(day).getDay() + 6) % 7) + 1,
                    }
                  : undefined
              }
              onDragLeave={(event) => {
                if (!event.currentTarget.contains(event.relatedTarget)) {
                  setDropTargetDate(null);
                }
              }}
              onDragOver={(event) => handleDayDragOver(event, day)}
              onDrop={(event) => handleDayDrop(event, day)}
            >
              <div className="calendar-day-heading">
                <button className="calendar-date" type="button" aria-current={isToday ? "date" : undefined}
                  aria-label={view === "month" ? `Apri ${formatDayLabel(day)}, eventi: ${dayItems.length}` : `Aggiungi evento ${formatDayLabel(day)}`}
                  onClick={() => {
                    setCursorDate(day);
                    if (view === "month") setView("day");
                    else setCreationDay(day);
                  }}>
                  {view === "month" ? parseDateKey(day).getDate() : formatDayLabel(day, view === "agenda")}
                  {view === "month" && dayItems.length > 0 && <i aria-hidden="true" />}
                </button>
                {isToday && view !== "month" && <span>Oggi</span>}
              </div>

              {dayItems.length === 0 ? (
                <button className="calendar-empty" type="button"
                  onClick={() => setCreationDay(day)} aria-label={`Nuovo evento ${formatDayLabel(day)}`}>+ Evento</button>
              ) : (
                <div className="calendar-events">
                  {dayItems.map((item) => (
                    <button
                      aria-label={`${item.title}, ${formatDayLabel(day)}${
                        item.startTime ? ` alle ${item.startTime}` : ""
                      }`}
                      className={`calendar-event ${
                        touchDrag?.item.id === item.id ? "is-touch-dragging" : ""
                      }`}
                      draggable
                      key={item.id}
                      onClick={(event) => {
                        if (performance.now() < suppressClickUntilRef.current) {
                          event.preventDefault();
                          return;
                        }

                        setEditingItem(item);
                      }}
                      onContextMenu={(event) => event.preventDefault()}
                      onDragEnd={() => setDropTargetDate(null)}
                      onDragStart={(event) => {
                        if (touchDragRef.current?.item.id === item.id) {
                          event.preventDefault();
                          return;
                        }

                        event.dataTransfer.effectAllowed = "move";
                        event.dataTransfer.setData(
                          CALENDAR_ITEM_DRAG_TYPE,
                          item.id,
                        );
                      }}
                      onTouchStart={(event) => handleEventTouchStart(event, item)}
                      type="button"
                    >
                      <span>{item.startTime ? [item.startTime, item.endTime].filter(Boolean).join(" – ") : "Tutto il giorno"}</span>
                      <strong>{item.title}</strong>
                    </button>
                  ))}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {touchDrag && (
        <div
          aria-hidden="true"
          className="calendar-event calendar-event-drag-overlay"
          style={{
            left: touchDrag.clientX - touchDrag.grabOffsetX,
            top: touchDrag.clientY - touchDrag.grabOffsetY,
            width: touchDrag.width,
          }}
        >
          <span>{touchDrag.item.startTime || "Tutto il giorno"}</span>
          <strong>{touchDrag.item.title}</strong>
        </div>
      )}

      {view === "month" && (
        <div className="calendar-month-list">
          <h3>Eventi del mese</h3>
          {sortedItems.filter(item => byDay.has(item.date)).map(item => (
            <button key={item.id} type="button" className="calendar-event"
              onTouchStart={event => handleEventTouchStart(event, item)}
              onContextMenu={event => event.preventDefault()}
              onClick={() => { if (performance.now() >= suppressClickUntilRef.current) setEditingItem(item); }}>
              <span>{formatDayLabel(item.date)} · {item.startTime || "Tutto il giorno"}</span>
              <strong>{item.title}</strong>
            </button>
          ))}
          {!days.some(day => byDay.get(day).length) && <p className="focus-empty">Nessun evento questo mese.</p>}
        </div>
      )}

      {(editingItem || creationDay) && (
        <EventModal
          item={editingItem}
          onOpenReminder={onOpenReminder}
          onClose={() => {
            setEditingItem(null);
            setCreationDay(null);
          }}
          onDelete={(itemId) => {
            onDeleteItem(itemId);
            setEditingItem(null);
            setCreationDay(null);
          }}
          onSubmit={(itemInput, remind) => {
            const id = onSaveItem(itemInput);
            if (!id) return false;
            setCursorDate(itemInput.date);
            setEditingItem(null);
            setCreationDay(null);
            if (remind) onOpenReminder("calendarItems", id);
            return true;
          }}
          today={creationDay || today}
        />
      )}

      {pendingTaskSchedule && (
        <ScheduleTaskModal
          initialDate={pendingTaskSchedule.date}
          onClose={() => setPendingTaskSchedule(null)}
          onSubmit={(schedule) => {
            onScheduleTask(pendingTaskSchedule.sourceTask, schedule);
            setPendingTaskSchedule(null);
          }}
          sourceTask={pendingTaskSchedule.sourceTask}
        />
      )}
    </section>
  );
}
