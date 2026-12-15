import { STORAGE_KEYS } from "../lib/kaizenData.js";

// Bound once per document. An old asynchronous continuation cannot select a new owner's store.
let accountStorage;
export let storageOwner;
export function bindAccountStorage(owner, raw) {
  const prefix = "kaizen:account:" + encodeURIComponent(owner) + ":";
  const ledger = prefix + "state";
  const read = () => JSON.parse(raw.getItem(ledger) || "{}");
  let observed = read();
  const commit = (entries) => {
    const state = read();
    const changesRecords = entries.some(
      ([key]) =>
        key === STORAGE_KEYS.syncCache || key === STORAGE_KEYS.syncQueue,
    );
    if (
      changesRecords &&
      (observed[STORAGE_KEYS.syncCache] !== state[STORAGE_KEYS.syncCache] ||
        observed[STORAGE_KEYS.syncQueue] !== state[STORAGE_KEYS.syncQueue])
    ) {
      throw new Error(
        "La cache è cambiata in un’altra scheda. Ricaricare prima di salvare.",
      );
    }
    for (const [key, value] of entries) {
      if (value === null) delete state[key];
      else state[key] = value;
    }
    raw.setItem(ledger, JSON.stringify(state));
    if (changesRecords) observed = state;
  };
  const keys = () => Object.keys(read());
  storageOwner = owner;
  accountStorage = {
    commit,
    followChanges(listener) {
      const changed = (event) => {
        if (event.key !== ledger) return;
        const state = read();
        if (
          observed[STORAGE_KEYS.syncCache] === state[STORAGE_KEYS.syncCache] &&
          observed[STORAGE_KEYS.syncQueue] === state[STORAGE_KEYS.syncQueue]
        )
          return;
        observed = state;
        listener();
      };
      window.addEventListener("storage", changed);
      return () => window.removeEventListener("storage", changed);
    },
    get length() {
      return keys().length;
    },
    key: (index) => keys()[index] ?? null,
    getItem: (key) => read()[key] ?? null,
    setItem: (key, value) => commit([[key, value]]),
    removeItem: (key) => commit([[key, null]]),
  };
}
export function getBrowserStorage() {
  return accountStorage ?? globalThis.window?.localStorage;
}
