const CACHE = "delta-auto-shell-v3";
const SHELL = [
  "/",
  "/tech",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      ),
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;

  // Live shop data must always come from the server.
  // Replay a fresh request. Forwarding event.request unchanged hangs in Safari when the
  // page set cache: "no-store" or a Cache-Control request header, and no network call is logged.
  if (url.pathname.startsWith("/api/")) {
    event.respondWith(fetch(url.toString(), { credentials: "include", cache: "no-cache" }));
    return;
  }

  if (request.mode === "navigate") {
    // Keep each page under its own URL. A failed /tech open must not be replaced with the dashboard login cached as "/".
    event.respondWith(
      fetch(request).catch(async () => {
        const cache = await caches.open(CACHE);
        return (await cache.match(url.pathname)) || (await cache.match("/tech")) || Response.error();
      }),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ||
        fetch(request).then((response) => {
          if (response.ok && url.pathname.startsWith("/icons/")) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        }),
    ),
  );
});
