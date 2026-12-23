import { useEffect, useState } from "react";
import { nativeFcm } from "../lib/androidReminders.js";
import { sharingAvailable, sharedRules, registerPhone, revokePhone } from "../lib/nativeRegistration.js";

export function useSharedRules(settings, ready, save, current) {
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState(0);
  const { share, fcm, enabled, pendingRules, quiet, quietStart, quietEnd, timedEvents } = settings;
  useEffect(() => {
    if (!sharingAvailable || !ready) return;
    const refresh = () => setRetry(n => n + 1);
    const disable = () => save(s => ({ ...s, fcm:false, enabled:false }));
    window.addEventListener("online", refresh);
    window.addEventListener("focus", refresh);
    window.addEventListener("kaizen-enabled", refresh);
    window.addEventListener("kaizen-disabled", disable);
    return () => {
      window.removeEventListener("online", refresh);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("kaizen-enabled", refresh);
      window.removeEventListener("kaizen-disabled", disable);
    };
  }, [ready, save]);

  useEffect(() => {
    if (!sharingAvailable || !ready) return;
    let active = true;
    const phone = nativeFcm && share && fcm && enabled;
    const valid = () => active && current.current.pendingRules === pendingRules &&
      current.current.share === share && current.current.fcm === fcm;
    async function sync() {
      if (!valid()) return;
      if (nativeFcm && !phone) await revokePhone();
      if (!share) { if (active) setStatus(""); return; }
      setStatus("Sincronizzazione promemoria…");
      const rules = await sharedRules(current.current);
      if (!valid()) return;
      if (!save(s => ({ ...s, rules, seeded:true, pendingRules:undefined }))) throw new Error("Storage");
      if (pendingRules) return; // Effect restarts with the acknowledged patch removed.
      const senderReady = phone && await registerPhone(current.current, valid);
      if (phone && valid() && !senderReady) {
        setStatus("Telefono registrato su Firebase. Invii server non abilitati. Avvisi locali sospesi.");
        return;
      }
      if (valid()) setStatus(phone ? "Push Android registrato." : "Regole condivise salvate.");
    }
    navigator.locks.request("kaizen:fcm-settings", sync).catch(() => {
      if (active) setStatus(phone ? "Push non confermato. Verifica rete, Avvisi Android e configurazione Firebase. Avvisi locali sospesi."
        : "Modifica in attesa. Riapri le impostazioni online.");
    });
    return () => { active = false; };
  }, [ready, share, fcm, enabled, pendingRules, quiet, quietStart, quietEnd, timedEvents, retry, current, save]);
  return pendingRules && share && !status.includes("attesa") && !status.includes("confermato") ? "Sincronizzazione promemoria…" : status;
}
