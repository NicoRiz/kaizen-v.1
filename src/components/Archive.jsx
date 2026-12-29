import { useMemo, useState } from "react";
import { archiveFolderId } from "../lib/archive.js";
import { BasicItemModal, ItemList } from "./ListItems.jsx";
import AttachmentPicker from "./AttachmentPicker.jsx";
import FocusLayer from "./FocusLayer.jsx";

const ALL = "*";
const GENERAL = "Archivio generale";

function FolderEditor({ folder, onSave, onClose }) {
  const [name, setName] = useState(folder.name || "");
  const [error, setError] = useState("");

  function submit(event) {
    event.preventDefault();
    try {
      onSave({ id: folder.id, name, originalName: folder.name });
    } catch (failure) {
      setError(failure.message);
    }
  }

  return (
    <FocusLayer onClose={onClose}>
      <div className="modal-backdrop">
        <section className="modal archive-editor" role="dialog" aria-modal="true" aria-labelledby="folder-title">
          <h2 className="modal-heading" id="folder-title">{folder.id ? "Rinomina cartella" : "Nuova cartella"}</h2>
          <form className="note-form" onSubmit={submit}>
            <label>Nome cartella
              <input autoFocus value={name} onChange={event => setName(event.target.value)} />
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <div className="modal-actions">
              <button className="secondary-button" type="button" onClick={onClose}>Annulla</button>
              <button className="submit-button" disabled={!name.trim()} type="submit">{folder.id ? "Salva" : "Crea"}</button>
            </div>
          </form>
        </section>
      </div>
    </FocusLayer>
  );
}

function EntryEditor({ item, folders, canUpload, onDownloadAttachment, onClose, onSave }) {
  const [folderId, setFolderId] = useState(item.folderId || "");
  const [files, setFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const close = () => { if (!saving) onClose(); };

  async function submit(values) {
    if (saving) return;
    setError("");
    setSaving(true);
    try {
      await onSave({ ...values, originalUpdatedAt: item.updatedAt, folderId, files });
    } catch (failure) {
      setError(failure.message || "Salvataggio non riuscito. Riprova.");
      setSaving(false);
    }
  }

  return (
    <FocusLayer onClose={close}>
      <BasicItemModal
        archive item={item} bodyLabel="Contenuto" mode={item.id ? "Modifica voce" : "Nuova voce"}
        error={error} saving={saving} onClose={close} onSubmit={submit}
        onDownloadAttachment={async attachment => {
          try { await onDownloadAttachment(attachment); }
          catch (failure) { setError(failure.message); }
        }}
      >
        <label>Cartella
          <select disabled={saving} value={folderId} onChange={event => setFolderId(event.target.value)}>
            <option value="">{GENERAL}</option>
            {folderId && !folders.has(folderId) && <option value={folderId}>Cartella non disponibile</option>}
            {[...folders.values()].map(folder => <option key={folder.id} value={folder.id}>{folder.name}</option>)}
          </select>
        </label>
        <AttachmentPicker attachments={files} onChange={setFiles} disabled={saving || !canUpload} clearable={!saving}
          hint={canUpload ? "Facoltativi" : "Per aggiungere file serve una connessione e un account attivo."} />
      </BasicItemModal>
    </FocusLayer>
  );
}

export default function Archive({ items, folders, onSaveFolder, onSave, onDelete, canUpload, onDownloadAttachment }) {
  const [filter, setFilter] = useState(ALL);
  const [query, setQuery] = useState("");
  const [editingFolder, setEditingFolder] = useState(null);
  const [editingItem, setEditingItem] = useState(null);
  const [error, setError] = useState("");
  const byId = useMemo(() => new Map([...folders]
    .sort((a, b) => a.name.localeCompare(b.name, "it"))
    .map(folder => [folder.id, folder])), [folders]);
  const selected = byId.get(filter);
  const scope = filter && !selected ? ALL : filter;
  const counts = new Map();
  const search = query.trim().toLocaleLowerCase("it");
  const visible = items.filter(item => {
    const id = archiveFolderId(item, byId);
    counts.set(id, (counts.get(id) || 0) + 1);
    return (scope === ALL || id === scope) &&
      (!search || `${item.title} ${item.content || ""}`.toLocaleLowerCase("it").includes(search));
  });

  function selectFolder(id) {
    setFilter(id);
    setQuery("");
    setError("");
  }

  return (
    <section className="gtd-tab-panel archive-panel" aria-label="Voci in archivio">
      <div className="archive-actions">
        <button className="archive-primary" type="button" onClick={() => setEditingItem({ folderId: selected?.id })}>
          <span aria-hidden="true">+</span> Nuova voce
        </button>
        <button type="button" onClick={() => setEditingFolder({})}>
          <svg aria-hidden="true" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
            <path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM12 10v7m-3.5-3.5h7" />
          </svg>
          Nuova cartella
        </button>
      </div>
      <div className="archive-filters list-toolbar">
        <div className="archive-folders">
          <select aria-label="Filtra per cartella" value={scope} onChange={event => selectFolder(event.target.value)}>
            <option value={ALL}>Tutte le voci ({items.length})</option>
            <option value="">{GENERAL} ({counts.get("") || 0})</option>
            {[...byId.values()].map(folder => (
              <option value={folder.id} key={folder.id}>{folder.name} ({counts.get(folder.id) || 0})</option>
            ))}
          </select>
          {selected && <button type="button" className="archive-rename" aria-label="Rinomina cartella"
            onClick={() => setEditingFolder(selected)}>Rinomina</button>}
        </div>
        <input type="search" aria-label="Cerca archivio" placeholder="Cerca per titolo o contenuto"
          value={query} onChange={event => setQuery(event.target.value)} />
      </div>
      {error && <p role="alert">{error}</p>}
      <ItemList items={visible} bodyKey="content" onEdit={setEditingItem}
        metadata={item => ` · ${byId.get(item.folderId)?.name || GENERAL}${item.attachments?.length ? " · " + (item.attachments.length === 1 ? "1 allegato" : item.attachments.length + " allegati") : ""}`}
        emptyMessage={search ? "Nessuna voce trovata." : scope === ALL ? "Archivio vuoto." : "Nessuna voce in questa cartella."}
        onDelete={async id => {
          try { await onDelete(id); setError(""); }
          catch (failure) { setError(failure.message); }
        }}
      />
      {editingFolder && <FolderEditor folder={editingFolder} onClose={() => setEditingFolder(null)}
        onSave={input => { selectFolder(onSaveFolder(input)); setEditingFolder(null); }} />}
      {editingItem && <EntryEditor item={editingItem} folders={byId} canUpload={canUpload}
        onDownloadAttachment={onDownloadAttachment} onClose={() => setEditingItem(null)}
        onSave={async input => {
          await onSave(input);
          selectFolder(scope === ALL ? ALL : input.folderId);
          setEditingItem(null);
        }} />}
    </section>
  );
}
