const VERSION = "sonar-fec3c3acc815";
const PRECACHE = [
  "/",
  "/assets/albums-zh_UjD4_.js",
  "/assets/albums_._albumId-BgHesUTG.js",
  "/assets/app-CQLJElFK.css",
  "/assets/artists-CVAXs6FK.js",
  "/assets/artists_._artistId-CoRHMGc0.js",
  "/assets/cover-D_TZBAeT.js",
  "/assets/discover-BjSqt1wy.js",
  "/assets/download-button-D5Q8CEPw.js",
  "/assets/imports-Ba6PjJZP.js",
  "/assets/index-Dp2hjlFZ.js",
  "/assets/login-Bj0b5Xlg.js",
  "/assets/offline-D3M0F1Mm.js",
  "/assets/playlists-v13L1NCh.js",
  "/assets/playlists_._playlistId-DlN-nnN-.js",
  "/assets/query-jRjKhgwn.js",
  "/assets/queue-DAHswSyE.js",
  "/assets/routes-DQ0dYUjD.js",
  "/assets/settings-GpoLdGrT.js",
  "/assets/tag-editor-CazTmtGs.js",
  "/assets/tags-B3sxJt5F.js",
  "/icon.svg",
  "/manifest.webmanifest",
  "/mobile-preview.html",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))),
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
          const copy = response.clone();
          caches
            .open(VERSION)
            .then((cache) => cache.put(request, copy))
            .catch(() => {});
          return response;
        })
        .catch(
          async () =>
            (await caches.match(request)) ?? (await caches.match("/")) ?? Response.error(),
        ),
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
            caches
              .open(VERSION)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return response;
        }),
    ),
  );
});
