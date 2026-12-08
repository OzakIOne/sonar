import { createHash } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";

const root = fileURLToPath(new URL("../apps/web/.output/public", import.meta.url));
const walk = async (dir) => {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await walk(path)));
    else files.push(path);
  }
  return files;
};

const allFiles = (await walk(root))
  .map((path) => relative(root, path))
  .filter((path) => path !== "sw.js" && path !== "mobile-preview.html")
  .sort();

const indexHtml = await readFile(join(root, "index.html"), "utf8");
const referencedAssets = new Set();
for (const match of indexHtml.matchAll(/(?:src|href)=["']\/(assets\/[^"']+)["']/gu)) {
  const asset = match[1];
  if (asset !== undefined) referencedAssets.add(asset);
}

const shellFiles = allFiles.filter(
  (path) => !path.startsWith("assets/") || referencedAssets.has(path),
);
const manifest = shellFiles.map((path) => `/${path}`);
const hash = createHash("sha256");
for (const path of allFiles) {
  hash.update(JSON.stringify(path));
  hash.update(
    createHash("sha256")
      .update(await readFile(join(root, path)))
      .digest(),
  );
}
const version = hash.digest("hex").slice(0, 12);

const source = `const CACHE_PREFIX = "sonar-shell-";
const VERSION = CACHE_PREFIX + "${version}";
const PRECACHE = ${JSON.stringify(manifest)};
const PRECACHE_SET = new Set(PRECACHE);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(VERSION).then((cache) => cache.addAll(PRECACHE)),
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
  url.pathname === "/openapi.json" ||
  url.pathname.startsWith("/download/");

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET" || request.headers.has("range")) return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || bypass(url)) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(async () =>
        (await caches.match("/index.html", { cacheName: VERSION })) ?? Response.error(),
      ),
    );
    return;
  }

  if (PRECACHE_SET.has(url.pathname)) {
    event.respondWith(
      caches.match(url.pathname, { cacheName: VERSION, ignoreVary: true }).then((cached) => cached ?? fetch(request)),
    );
    return;
  }

  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.open(VERSION).then((cache) =>
        cache.match(url.pathname, { ignoreVary: true }).then(
          (cached) =>
            cached ??
            fetch(request).then((response) => {
              if (response.ok) void cache.put(url.pathname, response.clone());
              return response;
            }),
        ),
      ),
    );
  }
});
`;

await writeFile(join(root, "sw.js"), source);
console.log(
  `service worker: ${manifest.length} shell entries (${allFiles.length} total), ${version}`,
);
