const CACHE_PREFIX = "sonar-shell-";
const VERSION = CACHE_PREFIX + "0a485cdb0f6e";
const PRECACHE = ["/","/assets/albums-88ucrXfX.js","/assets/albums_._albumId-Cysre3fH.js","/assets/app-xjg6AKnN.css","/assets/artists-CBR_kKQ_.js","/assets/artists_._artistId-CzrZxWeO.js","/assets/cover-CHkEA_3Q.js","/assets/discover-DxLp_v_e.js","/assets/download-button-NSj9T5hO.js","/assets/imports-r18De_OT.js","/assets/index-CArKGC02.js","/assets/library-Bq5F6bGq.js","/assets/login-CQZ-o5HC.js","/assets/offline-hn1vfeBn.js","/assets/playlists-rpvqQhL-.js","/assets/playlists_._playlistId-CsOHVO27.js","/assets/plugins-Kibom5tL.js","/assets/plugins_._pluginId-505sMM5-.js","/assets/query-DJKnyHx8.js","/assets/queue-DSHyfdUQ.js","/assets/routes-5zbDzqQK.js","/assets/settings-CVNxq4Ai.js","/assets/tag-editor-CKphBYCF.js","/assets/tags-DyZt5rZd.js","/icon.svg","/manifest.webmanifest","/mobile-preview.html"];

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
