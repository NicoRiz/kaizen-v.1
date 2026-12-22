import { sharingAvailable } from "../lib/nativeRegistration.js";
import { nativeFcm } from "../lib/androidReminders.js";
import { supabaseConfig } from "../lib/supabaseClient.js";
import { androidShell } from "../lib/androidReminders.js";
import { pushAvailable, revokePush, syncPush } from "../lib/devicePush.js";
import { useLayoutEffect, useRef, useState } from "react";
import { EVENT_LEADS, HISTORY_MS, REMINDER_LABELS, reminderTime, validTime } from "../lib/reminders.js";
import { dateKey, formatDisplayDate } from "../utils/date.js";

const LEAD_LABELS = ["All’inizio", "10 minuti prima", "30 minuti prima", "1 ora prima", "Il giorno prima"];
const dateTimeFormat = new Intl.DateTimeFormat("it-IT", { dateStyle: "short", timeStyle: "short" });

function TargetForm({ selectedKey, targets, settings, onSave, onCancel, today }) {
  const [key, setKey] = useState(selectedKey || "");
  const target = targets.get(key);
  const existing = settings.rules[key];

  return (
    <div className="reminder-editor">
      <label className="reminder-field">
        Voce
        <select value={key} onChange={event => setKey(event.target.value)}>
          <option value="">Scegli una voce</option>
          {Object.entries({ action: "Azioni", event: "Eventi", habit: "Abitudini" }).map(([kind, label]) => {
            const options = [...targets].filter(([itemKey, entry]) =>
              entry.kind === kind && (entry.available || itemKey === key));
            if (!options.length) return null;
            return <optgroup key={kind} label={label}>{options.map(([id, entry]) => (
              <option key={id} value={id}>{entry.title}{entry.project ? ` · ${entry.project}` : ""}</option>
            ))}</optgroup>;
          })}
        </select>
      </label>
      {!target && <p>Puoi scegliere un’azione, un evento del calendario o un’abitudine attiva.</p>}
      {target && (
        <ReminderFields key={key} target={target} existing={existing} settings={settings}
          onSave={rule => onSave(key, rule)} today={today} />
      )}
      <button className="text-link-button" onClick={onCancel} type="button">Torna ai promemoria</button>
    </div>
  );
}

function ReminderFields({ target, existing, settings, onSave, today }) {
  const [kind, setKind] = useState(existing?.kind || target.kind);
  const [date, setDate] = useState(existing?.date || today);
  const [time, setTime] = useState(existing?.time || target.item.scheduledTime?.slice(0, 5) || "09:00");
  const [lead, setLead] = useState(existing?.lead ?? (EVENT_LEADS.includes(target.item.reminderLead) ? target.item.reminderLead : 10));
  const [error, setError] = useState("");
  const timedEvent = target.kind === "event" && Boolean(target.item.startTime);

  function submit(event) {
    event.preventDefault();
    const rule = { kind, date, time, lead, paused: existing?.paused || false };
    const scheduled = reminderTime(target, rule, today);
    if (!Number.isFinite(scheduled) || (target.kind !== "habit" && scheduled <= Date.now())) {
      setError("Scegli un orario futuro.");
      return;
    }
    if (!onSave(rule)) setError("Impossibile salvare il promemoria. Riprova.");
  }

  return (
    <form className="task-form reminder-form" onSubmit={submit}>
      {target.kind === "action" && (
        <label>Tipo
          <select value={kind} onChange={event => setKind(event.target.value)}>
            <option value="action">Promemoria per l’azione</option>
            <option value="deadline">Avviso di scadenza</option>
          </select>
        </label>
      )}
      {target.kind === "event" && (
        <p>{formatDisplayDate(target.item.date)}{timedEvent ? ` · ${target.item.startTime}` : " · Tutto il giorno"}</p>
      )}
      <div className={target.kind === "action" ? "form-grid" : ""}>
        {target.kind === "action" && (
          <label>{kind === "deadline" ? "Data della scadenza" : "Data del promemoria"}
            <input type="date" min={today} required value={date} onChange={event => setDate(event.target.value)} />
          </label>
        )}
        {timedEvent ? (
          <label>Quando
            <select value={lead} onChange={event => setLead(Number(event.target.value))}>
              {EVENT_LEADS.map((value, index) => <option key={value} value={value}>{LEAD_LABELS[index]}</option>)}
            </select>
          </label>
        ) : (
          <label>Ora locale
            <input type="time" required value={time} onChange={event => setTime(event.target.value)} />
          </label>
        )}
      </div>
      {target.kind === "habit" && <p>Segue i giorni dell’abitudine e salta quelli in cui l’hai già registrata.</p>}
      {!settings.enabled && <p>Gli avvisi sono in pausa. Puoi attivarli nelle impostazioni.</p>}
      {error && <p className="reminder-error" role="alert">{error}</p>}
      <div className="reminder-form-actions">
        <button className="submit-button" disabled={!target.available} type="submit">Salva promemoria</button>
        {existing && <button className="secondary-button" type="button" onClick={() => {
          if (!onSave(null)) setError("Impossibile rimuovere il promemoria. Riprova.");
        }}>Rimuovi promemoria</button>}
      </div>
    </form>
  );
}

function ReminderSettings({ settings, onSave, onBack, pushMessage, sharedStatus }) {
  const [busy, setBusy] = useState(false);
  async function togglePush() {
    if (settings.push) {
      save(current => ({ ...current, push: false }));
      return;
    }
    setBusy(true);
    try {
      if (await Notification.requestPermission() !== "granted") {
        setMessage("Permesso negato. Puoi usare gli avvisi in Kaizen.");
        return;
      }
      if (!navigator.serviceWorker.controller) {
        setMessage("Attendi l’attivazione dell’app e ricarica Kaizen.");
        return;
      }
      await syncPush(settings, true);
      if (!save(current => ({ ...current, enabled: true, push: true, system: false }))) await revokePush();
    } catch {
      await revokePush().catch(() => {});
      setMessage("Push non attivato. Verifica la connessione e riprova.");
    } finally {
      setBusy(false);
    }
  }

  const [quietStart, setQuietStart] = useState(settings.quietStart);
  const [quietEnd, setQuietEnd] = useState(settings.quietEnd);
  const [message, setMessage] = useState("");
  const [systemSupported, setSystemSupported] = useState(
    () => Boolean(globalThis.Notification && navigator.serviceWorker && globalThis.ServiceWorkerRegistration?.prototype.showNotification),
  );

  function save(update) {
    const saved = onSave(update);
    setMessage(saved ? "Preferenze salvate." : "Salvataggio non riuscito. Riprova.");
    return saved;
  }

  async function toggleSystem() {
    if (settings.system) {
      save(current => ({ ...current, system: false }));
      return;
    }
    try {
      if (!navigator.serviceWorker.controller) {
        setMessage("Ricarica Kaizen dopo l’attivazione della PWA e riprova.");
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission === "granted") {
        save(current => ({ ...current, system: true }));
      } else {
        setMessage("Per attivare gli avvisi di sistema, consenti le notifiche nelle impostazioni del browser.");
      }
    } catch {
      setSystemSupported(false);
    }
  }

  return (
    <div className="reminder-settings">
      <label className="reminder-switch">
        <span><strong>Promemoria attivi</strong><small>Solo per le voci che scegli.</small></span>
        <input type="checkbox" checked={settings.enabled} onChange={event => {
          const enabled = event.target.checked;
          save(current => ({ ...current, enabled }));
        }} />
      </label>
      <label className="reminder-switch">
        <span><strong>Orario di silenzio</strong><small>Usa l’ora locale di questo dispositivo.</small></span>
        <input type="checkbox" checked={settings.quiet} onChange={event => {
          const quiet = event.target.checked;
          save(current => ({ ...current, quiet }));
        }} />
      </label>
      {settings.quiet && (
        <form className="task-form reminder-quiet" onSubmit={event => {
          event.preventDefault();
          if (!validTime(quietStart) || !validTime(quietEnd) || quietStart === quietEnd) {
            setMessage("Scegli due orari diversi per il silenzio.");
            return;
          }
          save(current => ({ ...current, quietStart, quietEnd }));
        }}>
          <div className="form-grid">
            <label>Da<input type="time" required value={quietStart} onChange={event => setQuietStart(event.target.value)} /></label>
            <label>A<input type="time" required value={quietEnd} onChange={event => setQuietEnd(event.target.value)} /></label>
          </div>
          <button className="secondary-button" type="submit">Salva orario</button>
        </form>
      )}
      {sharingAvailable && (!androidShell || nativeFcm) && <>
        <label className="reminder-switch">
          <span><strong>{nativeFcm ? "Push Android" : "Condividi regole con Android"}</strong>
            <small>{nativeFcm ? "Attiva prima Avvisi Android e Promemoria attivi. Usa le regole dell’account e sostituisce gli allarmi locali. Richiede rete e Google Play." : "Sincronizza gli anticipi e le regole di questo account. Il silenzio e i permessi restano sul telefono."}</small></span>
          <input type="checkbox" checked={Boolean(nativeFcm ? settings.fcm : settings.share)}
            disabled={nativeFcm && !settings.enabled && !settings.fcm} onChange={event => {
              const share = event.target.checked;
              save(s => ({ ...s, share, fcm:nativeFcm && share, seeded:false, pendingRules:undefined,
                androidRefresh:share ? false : s.androidRefresh }));
            }} />
        </label>
        <p role="status">{sharedStatus}</p>
      </>}
      {androidShell && !settings.fcm && <p>Usa “Avvisi Android” nella barra dell’app per consentire le notifiche locali. Le modifiche si aggiornano alla riapertura o con il controllo periodico, se disponibile.</p>}
      {androidShell && supabaseConfig.isConfigured && <>
        {!settings.fcm && <label className="reminder-switch">
          <span><strong>Controlla modifiche a app chiusa</strong><small>Android può controllare ogni 15 minuti o più, con rete disponibile. Se un avviso è imminente, riapri Kaizen.</small></span>
          <input type="checkbox" checked={Boolean(settings.androidRefresh)} onChange={event => {
            const androidRefresh = event.target.checked;
            save(current => ({ ...current, androidRefresh }));
          }} />
        </label>}
        <label className="reminder-switch">
          <span><strong>Eventi con orario</strong><small>Usa l’anticipo dell’evento, altrimenti avvisa all’inizio. Le tue regole hanno la precedenza.</small></span>
          <input type="checkbox" checked={Boolean(settings.timedEvents)} onChange={event => {
            const timedEvents = event.target.checked;
            save(current => ({ ...current, timedEvents }));
          }} />
        </label>
      </>}
      {!androidShell && pushAvailable && (
        <div className="reminder-system">
          <h3>Notifiche ad app chiusa</h3>
          <p>Invia al servizio di Kaizen gli orari e i riferimenti delle voci scelte. Le notifiche sono silenziose e nascondono i titoli.</p>
          <button type="button" className="secondary-button" disabled={busy} onClick={togglePush}>
            {settings.push ? "Revoca push" : "Attiva notifiche push"}
          </button>
          <p role="status">{pushMessage}</p>
        </div>
      )}
      {!androidShell && !pushAvailable && <p>Le notifiche ad app chiusa richiedono il servizio push configurato e un browser compatibile.</p>}
      {!androidShell && !settings.push && <div className="reminder-system">
        <h3>Avvisi con Kaizen aperto</h3>
        <p>Avvisi silenziosi e senza titoli privati, mentre Kaizen è aperto in secondo piano. Le preferenze restano su questo dispositivo.</p>
        {systemSupported ? (
          <button className="secondary-button" onClick={toggleSystem} type="button">
            {settings.system ? "Disattiva avvisi di sistema" : "Consenti avvisi di sistema"}
          </button>
        ) : <p>Gli avvisi di sistema non sono disponibili in questo browser.</p>}
      </div>}
      <p role="status">{message}</p>
      <button className="text-link-button" type="button" onClick={onBack}>Torna ai promemoria</button>
    </div>
  );
}

function ReminderDialog({ request, reminder, onClose, today }) {
  const { settings, targets, save } = reminder;
  const dialog = useRef(null);
  const heading = useRef(null);
  const [view, setView] = useState(request.key ? "editor" : "list");
  const [selectedKey, setSelectedKey] = useState(request.key);
  const [message, setMessage] = useState("");
  const history = Object.entries(settings.delivered)
    .filter(([, notice]) => targets.has(notice.key) && Date.now() - notice.receivedAt < HISTORY_MS)
    .sort(([, left], [, right]) => right.receivedAt - left.receivedAt);

  useLayoutEffect(() => {
    if (!dialog.current.open) dialog.current.showModal();
    heading.current.focus({ preventScroll: true });
  }, [view]);

  function close() {
    dialog.current.close();
    onClose();
  }

  function edit(key = null) {
    setSelectedKey(key);
    setView("editor");
  }

  function saveRule(key, rule) {
    const ok = save(current => {
      const rules = { ...current.rules };
      if (rule) rules[key] = rule;
      else if (current.timedEvents && targets.get(key)?.kind === "event" && targets.get(key).item.startTime) {
        rules[key] = { kind: "event", lead: 0, paused: true };
      } else delete rules[key];
      const pendingRules = current.share ? { ...current.pendingRules,
        [key]: rules[key] || { kind:current.rules[key]?.kind || "event", paused:true } } : undefined;
      return { ...current, rules, pendingRules };
    });
    if (ok) {
      setMessage(settings.share ? "Modifica salvata sul dispositivo." : rule ? "Promemoria salvato." : "Promemoria rimosso.");
      setView("list");
    }
    return ok;
  }

  function markRead() {
    if (!save(current => ({
      ...current,
      delivered: Object.fromEntries(Object.entries(current.delivered).map(([id, notice]) => [id, { ...notice, read: true }])),
    }))) setMessage("Impossibile aggiornare gli avvisi. Riprova.");
  }

  return (
    <dialog ref={dialog} className="modal reminder-dialog" aria-labelledby="reminder-title"
      onCancel={event => { event.preventDefault(); close(); }}>
      <div className="modal-heading">
        <h2 ref={heading} id="reminder-title" tabIndex={-1}>{view === "settings" ? "Impostazioni promemoria" : view === "editor" ? "Configura promemoria" : "Promemoria"}</h2>
        <button className="ghost-button reminder-close" onClick={close} type="button" aria-label="Chiudi promemoria">×</button>
      </div>
      {view === "settings" && <ReminderSettings sharedStatus={reminder.sharedStatus} pushMessage={reminder.pushMessage} settings={settings} onSave={save} onBack={() => setView("list")} />}
      {view === "editor" && <TargetForm selectedKey={selectedKey} targets={targets} settings={settings} onSave={saveRule} onCancel={() => setView("list")} today={today} />}
      {view === "list" && (
        <div className="reminder-overview">
          <p>{settings.push ? reminder.pushMessage : settings.enabled ? (androidShell ? "Promemoria attivi. Controlla Avvisi Android nella barra dell’app." : "Avvisi attivi su questo dispositivo mentre Kaizen è aperto.") : "Avvisi in pausa. Puoi configurarli e attivarli quando vuoi."}</p>
          <div className="reminder-form-actions">
            <button className="submit-button" onClick={() => edit()} type="button">Nuovo promemoria</button>
            <button className="secondary-button" onClick={() => setView("settings")} type="button">Impostazioni</button>
          </div>
          <p role="status" className={message ? "" : "visually-hidden"}>{message}</p>
          {settings.share && <p role="status">{reminder.sharedStatus}</p>}
          {history.length > 0 && (
            <section aria-label="Avvisi recenti">
              <div className="reminder-list-heading">
                <h3>Avvisi recenti</h3>
                {history.some(([, notice]) => !notice.read) && (
                  <button className="text-link-button" onClick={markRead} type="button">Segna come letti</button>
                )}
              </div>
              <ul className="reminder-list">
                {history.map(([id, notice]) => (
                  <li key={id} className={notice.read ? "" : "reminder-unread"}>
                    <strong>{targets.get(notice.key).title}</strong>
                    <small>{REMINDER_LABELS[notice.kind]} · {dateTimeFormat.format(notice.scheduled)}{notice.read ? "" : " · Nuovo"}</small>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <section aria-label="Promemoria configurati">
            <h3>Configurati</h3>
            {settings.timedEvents && <p>Eventi con orario attivi. Per escluderne uno, configura un avviso e sospendilo.</p>}
            {Object.keys(settings.rules).length === 0 ? <p>Nessun promemoria personalizzato.</p> : (
              <ul className="reminder-list">
                {Object.entries(settings.rules).map(([key, rule]) => {
                  const target = targets.get(key);
                  const scheduled = target ? reminderTime(target, rule, today) : NaN;
                  const summary = rule.paused ? "In pausa" : !target?.available ? "Voce non attiva" : target.kind === "habit" ? `${rule.time} nei giorni previsti`
                    : Number.isFinite(scheduled) ? dateTimeFormat.format(scheduled) : "Controlla l’orario";
                  return (
                    <li key={key}>
                      <strong>{target?.title || "Voce non disponibile"}</strong>
                      <small>{REMINDER_LABELS[rule.kind]} · {summary}</small>
                      {target ? <div className="reminder-form-actions">
                        <button className="text-link-button" onClick={() => edit(key)} type="button">Modifica</button>
                        <button className="text-link-button" type="button" onClick={() => {
                          if (!saveRule(key, { ...rule, paused: !rule.paused })) setMessage("Impossibile aggiornare il promemoria. Riprova.");
                        }}>{rule.paused ? "Riattiva" : "Sospendi"}</button>
                      </div> : <button className="text-link-button" onClick={() => saveRule(key, null)} type="button">Rimuovi</button>}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}
    </dialog>
  );
}

export default function Reminders({ reminder, request, onOpen, onClose, today }) {
  const unread = Object.values(reminder.settings.delivered).filter(notice =>
    !notice.read && reminder.targets.has(notice.key) && Date.now() - notice.receivedAt < HISTORY_MS).length;
  return (
    <>
      <button className="reminder-trigger" onClick={() => onOpen()} type="button"
        aria-label={unread ? `Promemoria, ${unread} da leggere` : "Promemoria"} aria-haspopup="dialog">
        <span className="reminder-bell" aria-hidden="true" />
        {unread > 0 && <span className="reminder-dot" aria-hidden="true" />}
      </button>
      <span aria-live="polite" className="visually-hidden">{reminder.announcement}</span>
      {request && <ReminderDialog request={request} reminder={reminder} onClose={onClose} today={today} />}
    </>
  );
}
