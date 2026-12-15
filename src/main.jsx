import { supabase } from "./lib/supabaseClient.js";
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

if (!supabase) renderApp();
else startAccount();

async function startAccount() {
  const { data } = await supabase.auth.getSession();
  const candidate = data.session?.user?.id;
  const marker = "kaizen:verified-owner";
  let owner;
  if (candidate && navigator.onLine) {
    const result = await supabase.auth.getUser();
    if (result.data.user?.id === candidate) owner = candidate;
  } else if (candidate && localStorage.getItem(marker) === candidate) {
    owner = candidate;
  }
  if (owner) localStorage.setItem(marker, owner);
  else localStorage.removeItem(marker);
  bindAccountStorage(owner || "signed-out", localStorage);
  supabase.auth.onAuthStateChange((event, session) => {
    if (event === "INITIAL_SESSION" && session?.user?.id === candidate) return;
    if ((session?.user?.id || null) !== (owner || null)) location.reload();
  });
  renderApp();
}

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  navigator.serviceWorker
    .register(`${import.meta.env.BASE_URL}kaizen-sw.js`, {
      scope: import.meta.env.BASE_URL,
      updateViaCache: "none",
    })
    .then(() => navigator.serviceWorker.ready)
    .catch((error) => console.warn("Kaizen offline cache unavailable", error));
}
