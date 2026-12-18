// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Outlet, Route, Router } from "sigil/router";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { VideosPage } from "./videos.ts";

const testRouterLayer = Router.layer({
  root: rootRoute,
  pages: [Route.page(rootRoute, () => Outlet())],
});

afterEach(() => {
  vi.restoreAllMocks();
});

test("videos page lists clips, selects one and shows the player", async () => {
  vi.spyOn(api.library, "videos").mockResolvedValue({
    items: [
      {
        id: "v1",
        title: "Clip un",
        durationMs: 93000,
        width: 1280,
        height: 720,
        format: "mp4",
        sizeBytes: 10,
        addedAt: "",
        path: "/lib/Videos/Clip un.mp4",
      },
      {
        id: "v2",
        title: "Clip deux",
        durationMs: 120000,
        width: 1920,
        height: 1080,
        format: "webm",
        sizeBytes: 20,
        addedAt: "",
        path: "/lib/Videos/Clip deux.webm",
      },
    ],
    total: 2,
    limit: 200,
    offset: 0,
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(VideosPage(), {
          layers: [QueryClient.layer, toastsLayer, testRouterLayer],
        });
        yield* scene.expect(role("heading", { name: "Clips" })).toBeAbsent;
        yield* scene.expect(role("heading", { name: "Tous les clips" })).toBeVisible;
        yield* scene.expect(text("2 clips")).toBeVisible;
        yield* scene.expect(role("heading", { name: "Clip un" })).toBeVisible;
        yield* scene.expect(role("button", { name: "Lire le clip Clip deux" })).toBeVisible;
        const current = () =>
          [...scene.root.querySelectorAll('[aria-current="true"]')].map((item) =>
            item.getAttribute("aria-label"),
          );
        expect(current()).toEqual(["Lire le clip Clip un"]);
        yield* scene.click(role("button", { name: "Lire le clip Clip deux" }));
        yield* scene.expect(role("heading", { name: "Clip deux" })).toBeVisible;
        expect(current()).toEqual(["Lire le clip Clip deux"]);
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("videos page shows an empty state", async () => {
  vi.spyOn(api.library, "videos").mockResolvedValue({
    items: [],
    total: 0,
    limit: 200,
    offset: 0,
  });
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(VideosPage(), {
          layers: [QueryClient.layer, toastsLayer, testRouterLayer],
        });
        yield* scene.expect(role("heading", { name: "Aucun clip" })).toBeVisible;
        yield* scene.expect(
          text("Dépose des fichiers MP4 ou WebM dans le dossier d’import puis relance un scan."),
        ).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
