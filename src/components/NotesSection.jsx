import { useMemo, useState } from "react";
import NoteCard from "./NoteCard.jsx";
import NoteModal from "./NoteModal.jsx";

export default function NotesSection({
  emptyMessage,
  eyebrow,
  notes,
  onBack,
  onDeleteNote,
  onSaveNote,
  section,
  title,
}) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [editingNote, setEditingNote] = useState(null);

  const sortedNotes = useMemo(
    () =>
      notes.filter(note => [note.title, note.content].some(value =>
        (value || "").toLocaleLowerCase("it").includes(query.trim().toLocaleLowerCase("it")),
      )).sort(
        (left, right) => new Date(right.updatedAt) - new Date(left.updatedAt),
      ),
    [notes, query],
  );

  function openNewNote() {
    setEditingNote(null);
    setIsModalOpen(true);
  }

  function openExistingNote(note) {
    setEditingNote(note);
    setIsModalOpen(true);
  }

  function closeModal() {
    setEditingNote(null);
    setIsModalOpen(false);
  }

  return (
    <div className="app-shell">
      <main className="home">
        <header className="topbar section-topbar">
          <div>
            <p className="eyebrow">{eyebrow}</p>
            <h1>{title}</h1>
          </div>
          <button
            aria-label="Torna alle Note"
            className="add-button"
            onClick={onBack}
            type="button"
          >
            Indietro
          </button>
        </header>

        <section className="panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">Note salvate</p>
              <h2>{title}</h2>
            </div>
            <button
              aria-label={`Aggiungi nota ${title}`}
              className="add-button"
              onClick={openNewNote}
              type="button"
            >
              <span aria-hidden="true">+</span>
              Nuova nota
            </button>
          </div>

          {notes.length > 0 && (
            <input className="note-filter" type="search" value={query}
              onChange={event => setQuery(event.target.value)}
              aria-label={`Cerca in ${title}`} placeholder={`Cerca in ${title}`} />
          )}
          {sortedNotes.length === 0 ? (
            <p className="empty-state">{query.trim() ? "Nessuna nota trovata." : emptyMessage}</p>
          ) : (
            <ul className="note-list">
              {sortedNotes.map((note) => (
                <NoteCard
                  key={note.id}
                  note={note}
                  onDelete={onDeleteNote}
                  onOpen={openExistingNote}
                />
              ))}
            </ul>
          )}
        </section>
      </main>

      {isModalOpen && (
        <NoteModal
          note={editingNote}
          onClose={closeModal}
          onSubmit={(note) => {
            onSaveNote({ ...note, section });
            setQuery("");
            closeModal();
          }}
          sectionTitle={title}
        />
      )}
    </div>
  );
}
