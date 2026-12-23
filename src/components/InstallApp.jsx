import { useEffect, useState } from "react";

let installPrompt;
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  installPrompt = event;
  window.dispatchEvent(new Event("kaizen-install-ready"));
});
window.addEventListener("appinstalled", () => {
  installPrompt = null;
  window.dispatchEvent(new Event("kaizen-install-ready"));
});

export default function InstallApp() {
  const [prompt, setPrompt] = useState(installPrompt);
  useEffect(() => {
    const refresh = () => setPrompt(installPrompt);
    window.addEventListener("kaizen-install-ready", refresh);
    return () => window.removeEventListener("kaizen-install-ready", refresh);
  }, []);
  if (window.matchMedia("(display-mode: standalone)").matches) return null;
  if (!prompt) {
    return <p className="form-hint">Su Android, apri il menu di Chrome e scegli “Aggiungi a schermata Home” → “Installa”.</p>;
  }
  return (
    <button type="button" className="secondary-button" onClick={async () => {
      installPrompt = null;
      setPrompt(null);
      await prompt.prompt();
    }}>Installa Kaizen</button>
  );
}
