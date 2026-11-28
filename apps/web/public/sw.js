const CACHE_PREFIX = "sonar-shell-";
const VERSION = CACHE_PREFIX + "9c8fee738e46";
const PRECACHE = ["/","/assets/albums-CNFOLGZi.js","/assets/albums_._albumId-BDu44dZH.js","/assets/app-CQLJElFK.css","/assets/artists-3NY3vLSB.js","/assets/artists_._artistId-Cg8vcO8K.js","/assets/cover-CUfyrwEj.js","/assets/discover-DGMlN9z8.js","/assets/download-button-XOn3TExV.js","/assets/imports-CezB42Bp.js","/assets/index-BF-Ka2mf.js","/assets/login-Dgy2RaeC.js","/assets/offline-Bh8O6ouy.js","/assets/playlists-BQhoEyFI.js","/assets/playlists_._playlistId-B7RBqtYY.js","/assets/query-d5Y1FrIw.js","/assets/queue-v-G9gapT.js","/assets/routes-BnO-wwV4.js","/assets/settings-C0NUSZa1.js","/assets/tag-editor-BBGt59R1.js","/assets/tags-DgtNAjtr.js","/icon.svg","/manifest.webmanifest","/mobile-preview.html"];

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
