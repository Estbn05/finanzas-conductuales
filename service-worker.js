const CACHE_PREFIX = "finanzas-conductuales-";
const CACHE_NAME = `${CACHE_PREFIX}1.1.143`;
const APP_SHELL = [
  "./",
  "index.html",
  "styles.css?v=1.1.143",
  "app.js?v=1.1.143",
  "finance-core.js?v=1.1.143",
  "state-model.js?v=1.1.143",
  "movements.js?v=1.1.143",
  "bank-notifications.js?v=1.1.143",
  "categorize.js?v=1.1.143",
  "planned.js?v=1.1.143",
  "period-review.js?v=1.1.143",
  "reconcile.js?v=1.1.143",
  "voice-expense.js?v=1.1.143",
  "metrics.js?v=1.1.143",
  "sync-client.js?v=1.1.143",
  "sync-config.js?v=1.1.143",
  "vendor/supabase-2.108.1.min.js?v=1.1.143",
  "manifest.webmanifest?v=1.1.143",
  "assets/icon.svg?v=1.1.143",
  "assets/icon-192.png?v=1.1.143",
  "assets/mascot/ardilla-tranquila.png",
  "assets/mascot/ardilla-contenta.png",
  "assets/mascot/ardilla-pensativa.png",
  "assets/mascot/ardilla-euforica.png",
  "assets/icon-512.png?v=1.1.143",
  "assets/apple-touch-icon.png?v=1.1.143",
  // Requested by styles.css without a version query, so cache that exact URL.
  "assets/fonts/manrope-latin-var.woff2"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || new URL("./#registrar-gasto", self.location.href).href;

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      const target = new URL(targetUrl, self.location.href);
      for (const client of clientList) {
        const clientUrl = new URL(client.url);
        if (clientUrl.origin === target.origin && clientUrl.pathname === target.pathname) {
          return client.navigate(target.href).then((navigatedClient) => (navigatedClient || client).focus());
        }
      }
      return self.clients.openWindow(target.href);
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") {
    return;
  }

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          if (response.ok && new URL(request.url).origin === self.location.origin) {
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() =>
          caches.match(request).then((cached) => cached || caches.match("./").then((fallback) => fallback || caches.match("index.html")))
        )
    );
    return;
  }

  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) {
        return cached;
      }

      return fetch(request)
        .then((response) => {
          const copy = response.clone();
          if (response.ok && new URL(request.url).origin === self.location.origin) {
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => {
          if (request.mode === "navigate") {
            return caches.match("./").then((fallback) => fallback || caches.match("index.html"));
          }
          throw new Error("Offline asset unavailable");
        });
    })
  );
});
