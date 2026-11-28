const CACHE_PREFIX = "sonar-shell-";
const VERSION = CACHE_PREFIX + "bb229618f261";
const PRECACHE = ["/","/assets/albums-DOKs178-.js","/assets/albums_._albumId-ZsAEJiq1.js","/assets/app-xjg6AKnN.css","/assets/artists-Cb8ahY4_.js","/assets/artists_._artistId-yiBKwG6g.js","/assets/cover-CMS2hKZ5.js","/assets/discover-CsZubtMh.js","/assets/download-button-DOWmd6MP.js","/assets/imports-CLvaZUWc.js","/assets/index-BIEa6DI9.js","/assets/library-iqX-zxn5.js","/assets/login-tdz99Rmw.js","/assets/offline-C_ndreEb.js","/assets/playlists-Ms1vtCp4.js","/assets/playlists_._playlistId-BY8rKZY9.js","/assets/plugins-ooktpzDp.js","/assets/plugins_._pluginId-DlrqxeLK.js","/assets/query-DdGim7IX.js","/assets/queue-DZoXwvDf.js","/assets/routes-BbVvILeC.js","/assets/settings-8qv1dNQK.js","/assets/tag-editor-C78ik_K7.js","/assets/tags-Bn-YZ5_V.js","/icon.svg","/manifest.webmanifest","/mobile-preview.html"];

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
