const VERSION = "sonar-864c4a5f5252";
const PRECACHE = ["/","/assets/albums-BGQNBZWh.js","/assets/albums_._albumId-BuNTxc_N.js","/assets/app-CQLJElFK.css","/assets/artists-CqZWncwl.js","/assets/artists_._artistId-CeFckU4o.js","/assets/cover-CJe9KJql.js","/assets/discover-BnE-bj41.js","/assets/download-button-CSfg6WvE.js","/assets/imports-Cj-JAJUz.js","/assets/index-CFusivCk.js","/assets/login-idUXnUfw.js","/assets/offline-CHTf4l7j.js","/assets/playlists-B3H5T9Vh.js","/assets/playlists_._playlistId-BaI3FDD8.js","/assets/query-DZODSaMh.js","/assets/queue-CEevtIL1.js","/assets/routes-Dy6IrTnf.js","/assets/settings-DAp90SzV.js","/assets/tag-editor-BPONOMbB.js","/assets/tags-CPWHYFzu.js","/icon.svg","/manifest.webmanifest","/mobile-preview.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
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
          caches.open(VERSION).then((cache) => cache.put(request, copy)).catch(() => {});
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
