const CACHE_NAME = "pjdl-shell-v1";
const APP_SHELL = [
  "/manifest.webmanifest",
  "/icons/pjdl.svg",
  "/icons/pjdl-180.png",
  "/icons/pjdl-192.png",
  "/icons/pjdl-512.png",
];

async function precacheAppShell() {
  const shellResponse = await fetch("/");
  if (!shellResponse.ok) throw new Error("Could not cache the PJDL app shell.");

  const shellHtml = await shellResponse.clone().text();
  const bundledAssets = [...shellHtml.matchAll(/(?:src|href)="(\/assets\/[^\"]+)"/g)]
    .map((match) => match[1]);
  const cache = await caches.open(CACHE_NAME);
  await cache.put("/", shellResponse);
  await cache.addAll([...APP_SHELL, ...bundledAssets]);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    precacheAppShell().then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith("pjdl-shell-") && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const requestUrl = new URL(request.url);
  if (request.method !== "GET" || requestUrl.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put("/", response.clone());
        }
        return response;
      } catch {
        return (await caches.match("/")) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cached = await caches.match(request);
    if (cached) return cached;

    const response = await fetch(request);
    if (response.ok && requestUrl.pathname.startsWith("/assets/")) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(request, response.clone());
    }
    return response;
  })());
});