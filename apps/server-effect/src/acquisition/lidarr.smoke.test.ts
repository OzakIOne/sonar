import { randomUUID } from "node:crypto";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "../http/app.ts";

const lidarrUrl = process.env.SONAR_LIDARR_SMOKE_URL ?? "";
const lidarrApiKey = process.env.SONAR_LIDARR_SMOKE_API_KEY ?? "";
const rootFolder = process.env.SONAR_LIDARR_SMOKE_ROOT_FOLDER ?? "";
const query = process.env.SONAR_LIDARR_SMOKE_QUERY ?? "Daft Punk Discovery";
const enabled = lidarrUrl.length > 0 && lidarrApiKey.length > 0;
const base = join(tmpdir(), `sonar-lidarr-smoke-${randomUUID()}`);

const lidarr = async (path: string): Promise<unknown> => {
  const response = await fetch(`${lidarrUrl}${path}`, { headers: { "x-api-key": lidarrApiKey } });
  expect(response.status).toBe(200);
  return response.json();
};

describe.skipIf(!enabled)("lidarr provider against a real Lidarr", () => {
  test(
    "discover, request, then Lidarr monitors the album and searches it",
    { timeout: 120_000 },
    async () => {
      for (const dir of ["inbox", "library", "cache"])
        await mkdir(join(base, dir), { recursive: true });
      const filename = join(base, "sonar.db");
      await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
      const web = createWebHandler({
        filename,
        secret: "smoke-secret",
        config: {
          inboxDir: join(base, "inbox"),
          libraryDir: join(base, "library"),
          cacheDir: join(base, "cache"),
          dataDir: base,
          lidarrUrl,
          lidarrApiKey,
          lidarrRootFolder: rootFolder,
        },
      });
      try {
        const setup = await web.handler(
          new Request("http://localhost/api/v1/auth/setup", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ username: "owner", password: "correct horse" }),
          }),
        );
        const csrf = ((await setup.json()) as { csrfToken?: string }).csrfToken ?? "";
        const cookie = setup.headers.getSetCookie()[0]?.split(";")[0] ?? "";
        const call = (method: string, path: string, body?: unknown) =>
          web.handler(
            new Request(`http://localhost${path}`, {
              method,
              headers: { "content-type": "application/json", cookie, "x-sonar-csrf": csrf },
              ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            }),
          );

        const integrations = await call("GET", "/api/v1/settings/integrations");
        const statusText = await integrations.text();
        expect(statusText).not.toContain(lidarrApiKey);
        expect(JSON.parse(statusText)).toMatchObject({
          lidarr: { state: "ok", version: expect.any(String), rootFolder: expect.any(String) },
        });

        const search = await call(
          "GET",
          `/api/v1/discover/search?q=${encodeURIComponent(query)}&providers=lidarr`,
        );
        const searchText = await search.text();
        expect(search.status, searchText).toBe(200);
        const items = (
          JSON.parse(searchText) as {
            items: ReadonlyArray<{ providerId: string; artist: string; title: string }>;
          }
        ).items;
        expect(items.length).toBeGreaterThan(0);
        const first = items[0];
        if (first === undefined) throw new Error("no result");

        const created = await call("POST", "/api/v1/acquisition/requests", {
          provider: "lidarr",
          providerId: first.providerId,
        });
        const createdText = await created.text();
        expect(created.status, createdText).toBe(202);
        const requestId = (JSON.parse(createdText) as { requestId: string }).requestId;

        let status = "";
        let lastPoll = "";
        for (let attempt = 0; attempt < 20; attempt += 1) {
          const polled = await call("GET", `/api/v1/acquisition/requests/${requestId}`);
          const polledText = await polled.text();
          lastPoll = polledText;
          status = (JSON.parse(polledText) as { status?: string }).status ?? "";
          if (!["queued", "resolving"].includes(status)) break;
          await new Promise((resolve) => setTimeout(resolve, 1000));
        }
        expect(["downloading", "importing"], lastPoll).toContain(status);

        const artists = (await lidarr("/api/v1/artist")) as ReadonlyArray<{
          id: number;
          artistName: string;
        }>;
        const artist = artists.find((candidate) => candidate.artistName === first.artist);
        expect(artist).toBeDefined();
        const albums = (await lidarr(
          `/api/v1/album?artistId=${artist?.id ?? 0}`,
        )) as ReadonlyArray<{
          foreignAlbumId: string;
          monitored: boolean;
          title: string;
        }>;
        const album = albums.find((candidate) => candidate.foreignAlbumId === first.providerId);
        expect(album?.monitored).toBe(true);
        const commands = (await lidarr("/api/v1/command")) as ReadonlyArray<{
          name: string;
          status: string;
        }>;
        expect(commands.some((command) => command.name === "AlbumSearch")).toBe(true);
      } finally {
        await web.dispose();
        await rm(base, { recursive: true, force: true });
      }
    },
  );
});
