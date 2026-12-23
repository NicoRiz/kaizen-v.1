import { refreshAndroid } from "./lib/androidRefresh.js";
import { nativeFcm, nativeRequest, checkSignedUi, androidShell, publishAndroidSchedule } from "./lib/androidReminders.js";
import { readCachedSupabaseSession, supabase } from "./lib/supabaseClient.js";
import { bindAccountStorage } from "./utils/accountStorage.js";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.jsx";
import ErrorBoundary from "./components/ErrorBoundary.jsx";
import "./styles.css";

function renderApp() {
  createRoot(document.getElementById("root")).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}

// Hold the lock for the life of the document, including in-flight sync.
// A waiting tab mounts from disk only after the previous document releases it.
const root = document.getElementById("root");
function showStartMessage(text) {
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.textContent = text;
  root.replaceChildren(status);
}

if (androidShell && new URLSearchParams(location.search).get("androidJob") === "1") {
  refreshAndroid();
} else if (navigator.locks) {
  let started = false;
  navigator.locks.request("kaizen:workspace-writer", async () => {
    started = true;
    root.replaceChildren();
    if (supabase) await startAccount();
    else renderApp();
    await new Promise(() => {});
  }).catch(() => showStartMessage("Kaizen non è riuscito ad aprire il profilo. Ricarica la pagina."));
  setTimeout(() => {
    if (!started) {
      showStartMessage("Kaizen è aperto in un’altra scheda. Chiudila per continuare qui.");
    }
  }, 250);
} else {
  showStartMessage("Apri Kaizen su HTTPS con un browser che supporta Web Locks.");
}

async function startAccount() {
  const cachedOwner = readCachedSupabaseSession()?.user?.id;
  const result = navigator.onLine ? await supabase.auth.getSession() : null;
  const candidate = result?.data.session?.user?.id || cachedOwner;
  const marker = "kaizen:verified-owner";
  let owner;
  const verifiedHere = candidate && localStorage.getItem(marker) === candidate;
  if (candidate && navigator.onLine && result?.data.session) {
    const identity = await supabase.auth.getUser();
    if (
      identity.data.user?.id === candidate ||
      (verifiedHere && identity.error?.name === "AuthRetryableFetchError")
    ) owner = candidate;
  } else if (verifiedHere && (!navigator.onLine || result?.error?.name === "AuthRetryableFetchError")) {
    owner = candidate;
  }
  if (!owner || !verifiedHere) {
    if (androidShell) publishAndroidSchedule({ times: [], quietStart: "00:00", quietEnd: "00:00" });
    if (nativeFcm) await nativeRequest("clear").catch(() => {});
    // A worker may outlive a session. Never reuse another profile’s local binding.
    await navigator.locks.request("kaizen:push-sync", async () => {
      if ("caches" in window && await caches.has("kaizen-push")) {
        const cache = await caches.open("kaizen-push");
        await cache.delete("/kaizen-push-binding");
      }
    }).catch(() => {});
  }
  if (owner) localStorage.setItem(marker, owner);
  else localStorage.removeItem(marker);
  if (owner) void checkSignedUi(supabase);
  bindAccountStorage(owner || "signed-out", localStorage);
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "INITIAL_SESSION") return;
    if ((session?.user?.id || null) !== (owner || null)) {
      if (androidShell) publishAndroidSchedule({ times: [], quietStart: "00:00", quietEnd: "00:00" });
      location.reload();
    }
  });
  renderApp();
}

if (!androidShell && import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}kaizen-sw.js`, {
      scope: import.meta.env.BASE_URL,
      updateViaCache: "none",
    })
    .then(() => navigator.serviceWorker.ready)
    .catch((error) => console.warn("Kaizen offline cache unavailable", error));
}
