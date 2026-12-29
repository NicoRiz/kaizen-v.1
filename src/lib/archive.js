// An absent folder is the original, unfiled archive. Never rewrite old rows on read.
export function archiveFolderId(item, folders) {
  return folders.has(item.folderId) ? item.folderId : "";
}

export function saveFolder(folders, input, id, timestamp) {
  const name = input.name.trim();
  if (!name) throw new Error("Inserisci un nome.");
  if (folders.some(folder => folder.id !== input.id &&
    folder.name.localeCompare(name, "it", { sensitivity: "accent" }) === 0)) {
    throw new Error("Esiste già una cartella con questo nome.");
  }
  if (!input.id) return [...folders, { id, name, createdAt: timestamp, updatedAt: timestamp }];
  const current = folders.find(folder => folder.id === input.id);
  if (!current || current.name !== input.originalName) {
    throw new Error("La cartella è cambiata. Riaprila e riprova.");
  }
  if (current.name === name) return folders;
  return folders.map(folder => folder === current ? { ...folder, name, updatedAt: timestamp } : folder);
}

export function saveEntry(items, folders, input, id, uploaded, timestamp) {
  const title = input.title.trim();
  if (!title) throw new Error("Inserisci un titolo.");
  const current = items.find(item => item.id === input.id);
  if (input.id && (!current || current.updatedAt !== input.originalUpdatedAt)) {
    throw new Error("La voce è cambiata. Riaprila per vedere la versione aggiornata.");
  }
  if (input.folderId && !folders.some(folder => folder.id === input.folderId) &&
      current?.folderId !== input.folderId) {
    throw new Error("Cartella non disponibile. Scegli una destinazione.");
  }
  const entry = {
    ...(current || { id, createdAt: timestamp, archivedAt: timestamp }),
    title: current?.title === input.title ? current.title : title,
    content: current?.content === input.content ? current.content : input.content.trim(),
    folderId: input.folderId || null, updatedAt: timestamp,
  };
  if (uploaded.length) entry.attachments = [...(current?.attachments || []), ...uploaded];
  return current ? items.map(item => item === current ? entry : item) : [entry, ...items];
}
