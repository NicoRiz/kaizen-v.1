import { useState } from "react";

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
  saving = false,
  archive = false,
}) {
  const [title, setTitle] = useState(item?.title || "");
  const [body, setBody] = useState(archive ? item?.content ?? "" : item?.description || item?.content || "");

  function handleSubmit(event) {
    event.preventDefault();

    if (saving || !title.trim()) {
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
        className={archive ? "modal archive-editor" : "modal"}
        role="dialog"
      >
        <div className="modal-heading">
          <h2 id="basic-item-modal-title">{mode}</h2>
          <button
            aria-label="Chiudi"
            disabled={saving}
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
              disabled={saving}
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
              disabled={saving}
              onChange={(event) => setBody(event.target.value)}
              value={body}
            />
          </label>
          {children}
          {error && <p role="alert">{error}</p>}
          <div className="modal-actions">
            <button className="secondary-button" disabled={saving} onClick={onClose} type="button">
              Annulla
            </button>
            <button className="submit-button" disabled={saving || !title.trim()} type="submit">
              {saving ? "Salvataggio…" : "Salva"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}

export function ItemList({ items, emptyMessage, bodyKey, onEdit, onDelete, metadata }) {
  return items.length === 0 ? (
    <p className="empty-state">{emptyMessage}</p>
  ) : (
    <ul className="note-list">
      {items.map((item) => (
        <li className="note-card" key={item.id}>
          <button
            className="note-card-main"
            onClick={() => onEdit(item)}
            type="button"
          >
            <span>{formatItemDate(item.createdAt)}{metadata?.(item)}</span>
            <strong>{item.title}</strong>
            <p>{item[bodyKey] || "Nessuna descrizione."}</p>
          </button>
          <button
            aria-label={`Elimina ${item.title}`}
            className="delete-button"
            onClick={() => onDelete(item.id)}
            type="button"
          >
            x
          </button>
        </li>
      ))}
    </ul>
  );
}
