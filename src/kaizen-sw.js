const CACHE_PREFIX = "kaizen-app-shell-";
const CACHE_NAME = `${CACHE_PREFIX}__KAIZEN_CACHE_VERSION__`;
const PRECACHE_PATHS = __KAIZEN_PRECACHE_MANIFEST__;
const scopeUrl = new URL(self.registration.scope);
const indexUrl = new URL("./index.html", scopeUrl).toString();

function scopedUrl(path) {
  return new URL(path === "." ? "./" : `./${path}`, scopeUrl).toString();
}

function isCacheableStaticRequest(request, url) {
  if (url.origin !== scopeUrl.origin || url.pathname.startsWith("/api/")) {
    return false;
  }

  return ["font", "image", "manifest", "script", "style"].includes(
    request.destination,
  );
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) =>
        cache.addAll(
          PRECACHE_PATHS.map(
            (path) => new Request(scopedUrl(path), { cache: "reload" }),
          ),
        ),
      )
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                (key.startsWith(CACHE_PREFIX) || key.startsWith("kaizen-shell-")) &&
                key !== CACHE_NAME,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;

  if (request.method !== "GET") {
    return;
  }

  const requestUrl = new URL(request.url);

  // Supabase and every other cross-origin/API request stay network-only.
  if (requestUrl.origin !== scopeUrl.origin || requestUrl.pathname.startsWith("/api/")) {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);

        try {
          const response = await fetch(request);

          // Keep the installed HTML matched to this worker's precached assets.
          // A newer page seen online may not have installed all of its assets yet.
          return response;
        } catch {
          const fallback =
            (await cache.match(indexUrl, { ignoreSearch: true })) ||
            (await cache.match(scopedUrl("."), { ignoreSearch: true }));

          if (fallback) {
            return fallback;
          }

          return new Response("Kaizen non disponibile offline.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" },
          });
        }
      })(),
    );
    return;
  }

  if (!isCacheableStaticRequest(request, requestUrl)) {
    return;
  }

  event.respondWith(
    (async () => {
      const cachedResponse = await caches.match(request, { ignoreSearch: true });

      if (cachedResponse) {
        return cachedResponse;
      }

      const response = await fetch(request);

      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }

      return response;
    })(),
  );
});

self.addEventListener("notificationclick", (event) => {
  if (event.notification.tag !== "kaizen-reminders") return;
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find(client => client.url.startsWith(self.registration.scope));
    if (existing) {
      existing.postMessage({ type: "kaizen-open-reminders" });
      return existing.focus();
    }
    return self.clients.openWindow(scopedUrl("?reminders=1"));
  })());
});

// Local binding is cleared on logout/revocation. The push payload has no titles.
self.addEventListener("push", event => {
  event.waitUntil(self.navigator.locks.request("kaizen:push-sync", async () => {
    const cache = await caches.open("kaizen-push");
    const binding = await (await cache.match("/kaizen-push-binding"))?.json();
    if (!binding || !event.data) return;
    const { device, id, expires } = event.data.json();
    if (binding.device !== device || !/^[a-f0-9]{64}$/.test(id) || !(expires > Date.now())) return;
    const time = new Date().toTimeString().slice(0, 5);
    const { quiet, quietStart, quietEnd } = binding;
    if (quiet && (quietStart < quietEnd
      ? time >= quietStart && time < quietEnd
      : quietStart !== quietEnd && (time >= quietStart || time < quietEnd))) return;
    const recent = binding.recent || [];
    if (recent.includes(id)) return;
    await self.registration.showNotification("Kaizen", {
      body: "Apri Kaizen per vedere i tuoi promemoria.",
      icon: scopedUrl("icon-192.png"), tag: "kaizen-reminders", silent: true,
    });
    await cache.put("/kaizen-push-binding", Response.json({ ...binding, recent: [...recent.slice(-31), id] }));
  }));
});
