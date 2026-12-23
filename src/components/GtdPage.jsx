import { useMemo, useState } from "react";
import { isActiveProject } from "../lib/nextActions.js";
import { orderedProjectActions, projectAreaIds } from "../lib/projects.js";
import ScheduleTaskModal from "./ScheduleTaskModal.jsx";
import { AreaBadge, ProjectProgress } from "./ProgressUi.jsx";

const TABS = [
  { key: "projects", label: "Progetti" },
  { key: "waiting", label: "In attesa" },
  { key: "someday", label: "Prima o poi / Forse" },
  { key: "archive", label: "Archivio" },
];

function formatItemDate(value) {
  return new Intl.DateTimeFormat("it-IT", {
    day: "2-digit",
    month: "long",
    year: "numeric",
  }).format(new Date(value));
}

export function BasicItemModal({
  item,
  mode,
  onClose,
  onSubmit,
  titleLabel = "Titolo",
  bodyLabel = "Descrizione",
  onDownloadAttachment,
  children,
  error,
}) {
  const [title, setTitle] = useState(item?.title || "");
  const [body, setBody] = useState(item?.description || item?.content || "");

  function handleSubmit(event) {
    event.preventDefault();

    if (!title.trim()) {
      return;
    }

    onSubmit({
      id: item?.id,
      title,
      description: body,
      content: body,
    });
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section
        aria-labelledby="basic-item-modal-title"
        aria-modal="true"
        className="modal"
        role="dialog"
      >
        <div className="modal-heading">
          <h2 id="basic-item-modal-title">{mode}</h2>
          <button
            aria-label="Chiudi"
            className="ghost-button"
            onClick={onClose}
            type="button"
          >
            x
          </button>
        </div>

        <form className="note-form" onSubmit={handleSubmit}>
          <label>
            {titleLabel}
            <input
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
              type="text"
              value={title}
            />
          </label>
          {item?.attachments?.length > 0 && (
            <div className="attachment-list">
              <strong>Allegati</strong>
              {item.attachments.map((attachment) => (
                <button key={attachment.id} onClick={() => onDownloadAttachment(attachment)} type="button">
                  <span>{attachment.name}</span>
                  <small>{Math.max(1, Math.round(attachment.size / 1024))} KB · Scarica</small>
                </button>
              ))}
            </div>
          )}
          <label>
            {bodyLabel}
            <textarea
              onChange={(event) => setBody(event.target.value)}
              value={body}
            />
          </label>
          {children}
          {error && <p role="alert">{error}</p>}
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

function ProjectModal({
  areas,
  actions,
  moveLabel,
  onClose,
  onCreateProject,
  onDeleteProject,
  onMoveProject,
  onUpdateProject,
  project,
}) {
  const [title, setTitle] = useState(project.title);
  const [areaIds, setAreaIds] = useState(() => projectAreaIds(project));
  const [progressTracking, setProgressTracking] = useState(
    project.progressTracking || "none",
  );
  const [progressUnit, setProgressUnit] = useState(project.progressUnit || "");
  const [currentValue, setCurrentValue] = useState(project.currentValue ?? 0);
  const [targetValue, setTargetValue] = useState(project.targetValue ?? "");
  const [initialActions] = useState(() => actions);
  const [draftActions, setDraftActions] = useState(initialActions);
  const [draggedActionIndex, setDraggedActionIndex] = useState(null);
  const areaOptions = [
    ...areas.filter((area) => area.status !== "archived" || areaIds.includes(area.id)),
    ...areaIds.filter((id) => !areas.some((area) => area.id === id)).map((id) => ({
      id,
      name: "Area non disponibile",
    })),
  ];

  function toggleArea(id, selected) {
    setAreaIds((ids) => selected ? [...ids, id] : ids.filter((areaId) => areaId !== id));
  }

  function actionsToSave() {
    if (draftActions === initialActions) return undefined;

    const cleanActions = draftActions.filter((action) => action.title.trim());
    if (cleanActions.length === initialActions.length &&
        cleanActions.every((action, index) => action === initialActions[index])) {
      return undefined;
    }
    return cleanActions;
  }

  function addAction() {
    setDraftActions((currentActions) => [
      ...currentActions,
      {
        id: "",
        projectId: project.id,
        title: "",
        completed: false,
        order: currentActions.length,
        createdAt: "",
        completedAt: null,
      },
    ]);
  }

  function updateAction(index, patch) {
    setDraftActions((currentActions) =>
      currentActions.map((action, actionIndex) =>
        actionIndex === index ? { ...action, ...patch } : action,
      ),
    );
  }

  function removeAction(index) {
    setDraftActions((currentActions) =>
      currentActions.filter((_, actionIndex) => actionIndex !== index),
    );
  }

  function moveAction(index, direction) {
    setDraftActions((currentActions) => {
      const nextIndex = index + direction;

      if (nextIndex < 0 || nextIndex >= currentActions.length) {
        return currentActions;
      }

      const nextActions = [...currentActions];
      const [movedAction] = nextActions.splice(index, 1);
      nextActions.splice(nextIndex, 0, movedAction);
      return nextActions;
    });
  }

  function moveActionToIndex(fromIndex, toIndex) {
    setDraftActions((currentActions) => {
      if (
        fromIndex === null ||
        fromIndex === toIndex ||
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= currentActions.length ||
        toIndex >= currentActions.length
      ) {
        return currentActions;
      }

      const nextActions = [...currentActions];
      const [movedAction] = nextActions.splice(fromIndex, 1);
      nextActions.splice(toIndex, 0, movedAction);
      return nextActions;
    });
  }

  function handleSubmit(event) {
    event.preventDefault();

    if (!title.trim()) {
      return;
    }

    const projectInput = {
      id: project.id,
      title,
      areaId: areaIds[0] || null,
      additionalAreaIds: areaIds.slice(1),
      progressTracking,
      progressUnit: progressTracking === "quantitative" ? progressUnit.trim() : null,
      currentValue: progressTracking === "quantitative" ? Number(currentValue) || 0 : null,
      targetValue: progressTracking === "quantitative" ? Number(targetValue) || 0 : null,
    };
    const cleanActions = actionsToSave();

    if (project.id) {
      onUpdateProject(projectInput, cleanActions);
    } else {
      onCreateProject(projectInput, cleanActions);
    }
    onClose();
  }

  return (
    <div className="modal-backdrop" role="presentation">
      <section
        aria-labelledby="project-modal-title"
        aria-modal="true"
        className="modal project-modal"
        role="dialog"
      >
        <div className="modal-heading">
          <div>
            <p className="eyebrow">Progetto</p>
            <h2 id="project-modal-title">{project.id ? "Modifica progetto" : "Nuovo Project"}</h2>
          </div>
          <button
            aria-label="Chiudi"
            className="ghost-button"
            onClick={onClose}
            type="button"
          >
            x
          </button>
        </div>

        <form className="task-form" onSubmit={handleSubmit}>
          <label>
            Titolo progetto
            <input
              autoFocus
              onChange={(event) => setTitle(event.target.value)}
              type="text"
              value={title}
            />
          </label>

          <fieldset>
            <legend>Aree del progetto</legend>
            {areaOptions.length === 0 && <p>Nessuna Area disponibile.</p>}
            {areaOptions.map((area) => (
              <label className="project-area-option" key={area.id}>
                <input
                  checked={areaIds.includes(area.id)}
                  onChange={(event) => toggleArea(area.id, event.target.checked)}
                  type="checkbox"
                />
                {area.name}{area.status === "archived" ? " (archiviata)" : ""}
              </label>
            ))}
            {areaIds.length > 1 && (
              <label>
                Area primaria
                <select
                  onChange={(event) => {
                    const primaryId = event.target.value;
                    setAreaIds((ids) => [primaryId, ...ids.filter((id) => id !== primaryId)]);
                  }}
                  value={areaIds[0]}
                >
                  {areaOptions.filter((area) => areaIds.includes(area.id)).map((area) => (
                    <option key={area.id} value={area.id}>{area.name}</option>
                  ))}
                </select>
              </label>
            )}
          </fieldset>
          <div className="form-grid">
            <label>
              Avanzamento
              <select onChange={(event) => setProgressTracking(event.target.value)} value={progressTracking}>
                <option value="none">Nessuno</option>
                <option value="quantitative">Quantitativo</option>
              </select>
            </label>
          </div>

          {progressTracking === "quantitative" && (
            <div className="form-grid form-grid--three">
              <label>
                Unità
                <input onChange={(event) => setProgressUnit(event.target.value)} placeholder="pagine, €, km…" value={progressUnit} />
              </label>
              <label>
                Valore attuale
                <input min="0" onChange={(event) => setCurrentValue(event.target.value)} step="any" type="number" value={currentValue} />
              </label>
              <label>
                Target
                <input min="0.01" onChange={(event) => setTargetValue(event.target.value)} required step="any" type="number" value={targetValue} />
              </label>
            </div>
          )}

          <fieldset>
            <legend>Azioni del progetto</legend>
            <div className="project-action-editor">
              {draftActions.map((action, index) => (
                <div
                  className="project-action-row"
                  draggable
                  key={action.id || index}
                  onDragEnd={() => setDraggedActionIndex(null)}
                  onDragOver={(event) => event.preventDefault()}
                  onDragStart={() => setDraggedActionIndex(index)}
                  onDrop={(event) => {
                    event.preventDefault();
                    moveActionToIndex(draggedActionIndex, index);
                    setDraggedActionIndex(null);
                  }}
                >
                  <label className="task-check">
                    <input
                      checked={action.completed}
                      onChange={(event) =>
                        updateAction(index, {
                          completed: event.target.checked,
                          completedAt: event.target.checked
                            ? new Date().toISOString()
                            : null,
                        })
                      }
                      type="checkbox"
                    />
                    <span />
                  </label>
                  <input
                    aria-label="Titolo azione"
                    onChange={(event) =>
                      updateAction(index, { title: event.target.value })
                    }
                    type="text"
                    value={action.title}
                  />
                  <div className="row-actions">
                    <button
                      aria-label="Sposta su"
                      className="ghost-button"
                      onClick={() => moveAction(index, -1)}
                      type="button"
                    >
                      Up
                    </button>
                    <button
                      aria-label="Sposta giu"
                      className="ghost-button"
                      onClick={() => moveAction(index, 1)}
                      type="button"
                    >
                      Down
                    </button>
                    <button
                      aria-label="Elimina azione"
                      className="delete-button"
                      onClick={() => removeAction(index)}
                      type="button"
                    >
                      x
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <button
              className="secondary-button compact-button"
              onClick={addAction}
              type="button"
            >
              Aggiungi azione
            </button>
          </fieldset>

          <div className="modal-actions">
            {project.id && onMoveProject && (
              <button
                className="secondary-button"
                onClick={() => {
                  onMoveProject(
                    { id: project.id, title },
                    actionsToSave(),
                  );
                  onClose();
                }}
                type="button"
              >
                {moveLabel}
              </button>
            )}
            {project.id && (
              <button
                className="secondary-button danger-button"
                onClick={() => {
                  onDeleteProject(project.id);
                  onClose();
                }}
                type="button"
              >
                Elimina
              </button>
            )}
            <button className="submit-button" disabled={!title.trim()} type="submit">
              Salva
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

function ProjectFocus({ action, today, onCommand }) {
  const [error, setError] = useState("");
  const destination = !action.showInNextActions ? "none" : action.focusDate === today ? "today" : "pending";

  function changeFocus(event) {
    try {
      onCommand({
        type: "project-focus", sourceCollection: "projectActions",
        actionId: action.id, destination: event.target.value,
      });
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      <label className="project-focus">
        Focus
        <select aria-label={`Focus per ${action.title}`} value={destination} onChange={changeFocus}>
          <option value="none">No</option>
          <option value="pending">Da fare</option>
          <option value="today">Oggi</option>
        </select>
      </label>
      {error && <span className="next-action-feedback is-error" role="alert">{error}</span>}
    </>
  );
}

function ProjectsTab({
  areas,
  emptyMessage = "Nessun progetto.",
  moveLabel,
  onCreateProject,
  onDeleteProject,
  onMoveProject,
  onNextActionCommand,
  onToggleProjectAction,
  onUpdateProject,
  onScheduleTask,
  projectActions,
  projects,
  today,
}) {
  const [expandedProjectIds, setExpandedProjectIds] = useState([]);
  const [editingProject, setEditingProject] = useState(null);
  const [schedulingTask, setSchedulingTask] = useState(null);

  function toggleProject(projectId) {
    setExpandedProjectIds((currentIds) =>
      currentIds.includes(projectId)
        ? currentIds.filter((id) => id !== projectId)
        : [...currentIds, projectId],
    );
  }

  return (
    <section className="gtd-tab-panel">
      <div className="list-toolbar project-toolbar">
        <button
          className="add-button"
          onClick={() =>
            setEditingProject({
              id: "",
              title: "",
              status: "active",
              progressTracking: "none",
            })
          }
          type="button"
        >
          Nuovo Project
        </button>
      </div>
      {projects.length === 0 ? (
        <p className="empty-state">{emptyMessage}</p>
      ) : (
        <ul className="project-list">
          {projects.map((project) => {
            const actions = orderedProjectActions(projectActions, project.id);
            const displayedActions = [
              ...actions.filter((action) => !action.completed),
              ...actions.filter((action) => action.completed),
            ];
            const projectAreas = projectAreaIds(project)
              .map((id) => areas.find((area) => area.id === id))
              .filter(Boolean);
            const isExpanded = expandedProjectIds.includes(project.id);

            return (
              <li className="project-card" key={project.id}>
                <div className="project-heading">
                  <button
                    aria-expanded={isExpanded}
                    className="project-toggle"
                    onClick={() => toggleProject(project.id)}
                    type="button"
                  >
                    <span aria-hidden="true">{isExpanded ? "^" : "v"}</span>
                    <strong>{project.title}</strong>
                  </button>
                  <button
                    aria-label={`Modifica ${project.title}`}
                    className="ghost-button"
                    onClick={() => setEditingProject(project)}
                    type="button"
                  >
                    ...
                  </button>
                </div>

                <div className="project-card-meta">
                  {projectAreas.length > 0 && (
                    <div className="project-area-badges">
                      {projectAreas.map((area) => <AreaBadge area={area} key={area.id} subtle />)}
                    </div>
                  )}
                  <ProjectProgress
                    area={projectAreas[0]}
                    compact
                    project={project}
                  />
                </div>

                {isExpanded && (
                  <div className="project-actions">
                    {actions.length === 0 ? (
                      <p className="empty-state compact-empty">Nessuna azione.</p>
                    ) : (
                      <ul className="task-list">
                        {displayedActions.map((action) => (
                          <li
                            className={`task-item ${
                              action.completed ? "is-completed" : ""
                            }`}
                            key={action.id}
                          >
                            <label className="task-check">
                              <input
                                aria-label={`${action.completed ? "Riapri" : "Completa"} azione ${action.title}`}
                                checked={action.completed}
                                onChange={() => onToggleProjectAction(project.id, action.id)}
                                type="checkbox"
                              />
                              <span />
                            </label>
                            <div className="task-content">
                              <strong>{action.title}</strong>
                            </div>
                            <div className="project-action-tools">
                              {!action.completed && isActiveProject(project) && (
                                <ProjectFocus action={action} today={today} onCommand={onNextActionCommand} />
                              )}
                              <button
                                aria-label={`Pianifica ${action.title} nel calendario`}
                                className="secondary-button schedule-button"
                                onClick={() =>
                                  setSchedulingTask({
                                    sourceCollection: "projectActions",
                                    sourceProjectId: project.id,
                                    sourceProjectTitle: project.title,
                                    sourceTaskId: action.id,
                                    title: action.title,
                                    description: action.description || "",
                                  })
                                }
                                type="button"
                              >
                                Calendario
                              </button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {editingProject && (
        <ProjectModal
          areas={areas}
          actions={orderedProjectActions(projectActions, editingProject.id)}
          onClose={() => setEditingProject(null)}
          onCreateProject={onCreateProject}
          moveLabel={moveLabel}
          onDeleteProject={onDeleteProject}
          onMoveProject={onMoveProject}
          onUpdateProject={onUpdateProject}
          project={editingProject}
        />
      )}

      {schedulingTask && (
        <ScheduleTaskModal
          initialDate={today}
          onClose={() => setSchedulingTask(null)}
          onSubmit={(schedule) => {
            onScheduleTask(schedulingTask, schedule);
            setSchedulingTask(null);
          }}
          sourceTask={schedulingTask}
        />
      )}
    </section>
  );
}

function EditableList({
  bodyKey = "description",
  bodyLabel = "Descrizione",
  emptyMessage,
  items,
  modalTitle,
  onDelete,
  onSave,
  searchable = false,
  onDownloadAttachment,
}) {
  const [editingItem, setEditingItem] = useState(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState('');
  const visibleItems = useMemo(() => {
    const cleanSearch = search.trim().toLowerCase();

    if (!cleanSearch) {
      return items;
    }

    return items.filter((item) =>
      `${item.title} ${item[bodyKey] || ""}`.toLowerCase().includes(cleanSearch),
    );
  }, [bodyKey, items, search]);

  return (
    <section className="gtd-tab-panel">
      <div className="list-toolbar">
        {searchable && (
          <input
            aria-label="Cerca archivio"
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Cerca"
            type="search"
            value={search}
          />
        )}
      </div>

      {error && !editingItem && <p role="alert">{error}</p>}
      {visibleItems.length === 0 ? (
        <p className="empty-state">{emptyMessage}</p>
      ) : (
        <ul className="note-list">
          {visibleItems.map((item) => (
            <li className="note-card" key={item.id}>
              <button
                className="note-card-main"
                onClick={() => { setError(''); setEditingItem(item); }}
                type="button"
              >
                <span>{formatItemDate(item.createdAt)}</span>
                <strong>{item.title}</strong>
                <p>{item[bodyKey] || "Nessuna descrizione."}</p>
              </button>
              <button
                aria-label={`Elimina ${item.title}`}
                className="delete-button"
                onClick={() => {
                  try { onDelete(item.id); setError(''); }
                  catch (failure) { setError(failure.message); }
                }}
                type="button"
              >
                x
              </button>
            </li>
          ))}
        </ul>
      )}

      {editingItem && (
        <BasicItemModal
          bodyLabel={bodyLabel}
          item={editingItem}
          mode={modalTitle}
          error={error}
          onClose={() => {
            setEditingItem(null);
          }}
          onSubmit={(itemInput) => {
            try { onSave(itemInput); setEditingItem(null); setError(''); }
            catch (failure) { setError(failure.message); }
          }}
          onDownloadAttachment={onDownloadAttachment}
        />
      )}
    </section>
  );
}

export default function GtdPage({
  areas,
  archiveItems,
  onDeleteArchiveItem,
  onCreateProject,
  onDownloadArchiveAttachment,
  onDeleteProject,
  onMoveProjectToSomedayMaybe,
  onMoveProjectToProjects,
  onDeleteSomedayMaybe,
  onDeleteWaitingFor,
  onSaveArchiveItem,
  onNextActionCommand,
  onToggleProjectAction,
  onSaveSomedayMaybe,
  onSaveWaitingFor,
  onScheduleTask,
  onUpdateProject,
  projectActions,
  projects,
  somedayMaybe,
  waitingFor,
  today,
}) {
  const [activeTab, setActiveTab] = useState("projects");

  return (
    <div className="app-shell">
      <main className="home">
        <header className="topbar section-topbar">
          <div>
            <p className="eyebrow">Sistema</p>
            <h1>GTD</h1>
          </div>
        </header>

        <section className="panel">
          <div className="tab-list" role="tablist" aria-label="Sezioni GTD">
            {TABS.map((tab) => (
              <button
                aria-selected={activeTab === tab.key}
                className={activeTab === tab.key ? "is-selected" : ""}
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                role="tab"
                type="button"
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === "projects" && (
            <ProjectsTab
              areas={areas}
              onCreateProject={onCreateProject}
              onDeleteProject={onDeleteProject}
              moveLabel="Sposta in Prima o poi / Forse"
              onMoveProject={onMoveProjectToSomedayMaybe}
              onNextActionCommand={onNextActionCommand}
              onToggleProjectAction={onToggleProjectAction}
              onUpdateProject={onUpdateProject}
              onScheduleTask={onScheduleTask}
              projectActions={projectActions}
              projects={projects.filter((project) => project.status !== "someday")}
              today={today}
            />
          )}

          {activeTab === "waiting" && (
            <EditableList
              emptyMessage="Nessun elemento in attesa."
              items={waitingFor}
              modalTitle="In attesa"
              onDelete={onDeleteWaitingFor}
              onSave={onSaveWaitingFor}
            />
          )}

          {activeTab === "someday" && (
            <>
              <ProjectsTab
                areas={areas}
                onCreateProject={onCreateProject}
                emptyMessage="Nessun progetto in Prima o poi / Forse."
                moveLabel="Sposta in Progetti"
                onDeleteProject={onDeleteProject}
                onMoveProject={onMoveProjectToProjects}
                onToggleProjectAction={onToggleProjectAction}
                onUpdateProject={onUpdateProject}
                onScheduleTask={onScheduleTask}
                projectActions={projectActions}
                projects={projects.filter(
                  (project) => project.status === "someday",
                )}
                today={today}
              />
              <EditableList
                emptyMessage="Nessuna idea in Prima o poi / Forse."
                items={somedayMaybe}
                modalTitle="Prima o poi / Forse"
                onDelete={onDeleteSomedayMaybe}
                onSave={onSaveSomedayMaybe}
              />
            </>
          )}

          {activeTab === "archive" && (
            <EditableList
              bodyKey="content"
              bodyLabel="Contenuto"
              emptyMessage="Archivio vuoto."
              items={archiveItems}
              onDownloadAttachment={onDownloadArchiveAttachment}
              modalTitle="Archivio"
              onDelete={onDeleteArchiveItem}
              onSave={onSaveArchiveItem}
              searchable
            />
          )}
        </section>
      </main>
    </div>
  );
}
