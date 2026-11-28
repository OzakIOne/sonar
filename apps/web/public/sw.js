const CACHE_PREFIX = "sonar-shell-";
const VERSION = CACHE_PREFIX + "fdbbf5463b83";
const PRECACHE = ["/","/assets/albums-D1upCleR.js","/assets/albums_._albumId-DuJk-R9B.js","/assets/app-CQLJElFK.css","/assets/artists-AT4theXC.js","/assets/artists_._artistId-D1k3ceeT.js","/assets/cover-JXrak_E-.js","/assets/discover-BEnYbQqt.js","/assets/download-button-C4-uLXAy.js","/assets/imports-B_v-L4cd.js","/assets/index-B5Zrfq4S.js","/assets/login-PPjxapdR.js","/assets/offline-DRBruKA1.js","/assets/playlists-BebXx3s9.js","/assets/playlists_._playlistId-BYlYSmEI.js","/assets/plugins-nqexy6xe.js","/assets/plugins_._pluginId-ByqBQkVp.js","/assets/query-CLm0FlL1.js","/assets/queue-IfobBP9N.js","/assets/routes-UBcv7DJx.js","/assets/settings-CyfWDjO4.js","/assets/tag-editor-DWHzcLLj.js","/assets/tags-HcRQ-dVS.js","/icon.svg","/manifest.webmanifest","/mobile-preview.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

const bypass = (url) =>
  url.pathname.startsWith("/api/") ||
  url.pathname.startsWith("/sonar-api/") ||
  url.pathname === "/health" ||
  url.pathname === "/version" ||
  url.pathname.startsWith("/download/");

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || bypass(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => (await caches.match(request)) ?? (await caches.match("/")) ?? Response.error()),
    );
    return;
  }

  event.respondWith(
    caches.match(request).then(
      (cached) =>
        cached ??
        fetch(request).then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        }),
    ),
  );
});
