import { Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import { CreatePlaylist, PlaylistsMessage, PlaylistsPage } from "./playlists.ts";

const playlist = {
  id: "p1",
  ownerId: "o1",
  name: "Soirée",
  description: null,
  mode: "auto" as const,
  rule: "genre:chill",
  frozen: false,
  coverId: null,
  itemCount: 12,
  durationMs: 36 * 60 * 1000,
  createdAt: "",
  updatedAt: "",
  sortHint: "manual",
};

test("playlists refuses blank names, trims on create, and navigates to the new playlist", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistsPage, {});
        s.loaded("playlists", [{ items: [], total: 0 }]);
        s.send(PlaylistsMessage.UpdatedName({ name: "   " }));
        s.send(PlaylistsMessage.SubmittedCreate());
        expect(s.pending).toHaveLength(0);
        s.send(PlaylistsMessage.UpdatedName({ name: "  E2E Auto  " }));
        s.send(PlaylistsMessage.SubmittedCreate()).expectExact(CreatePlaylist);
        expect(s.pending[0]?.command.args).toEqual({ name: "E2E Auto" });
        s.resolve(
          CreatePlaylist,
          PlaylistsMessage.SucceededCreatePlaylist({ playlistId: "pl-42" }),
        );
        s.expectExact(Router.Push);
        expect(s.pending[0]?.command.args).toMatchObject({
          route: AppRoute.Playlist({ params: { playlistId: "pl-42" } }),
        });
        s.resolve(Router.Push, "navigated");
        expect(s.model).toEqual({ name: "", creating: false, failed: false });
      }),
    ),
  );
});

test("playlists marks failure on create error and clears it on next input", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistsPage, {});
        s.loaded("playlists", [{ items: [], total: 0 }]);
        s.send(PlaylistsMessage.UpdatedName({ name: "Manual" }));
        s.send(PlaylistsMessage.SubmittedCreate()).expectExact(CreatePlaylist);
        s.resolve(CreatePlaylist, PlaylistsMessage.FailedCreatePlaylist());
        expect(s.model).toEqual({ name: "Manual", creating: false, failed: true });
        s.send(PlaylistsMessage.UpdatedName({ name: "Manual 2" }));
        expect(s.model.failed).toBe(false);
      }),
    ),
  );
});

test("scene: renders empty state CTA and playlist cards with formatted metadata", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const empty = yield* HtmlScene.make(PlaylistsPage, {});
        empty
          .loaded("playlists", [{ items: [], total: 0 }])
          .expect(Locator.text("Aucune playlist pour l'instant"))
          .toHaveText("Aucune playlist pour l'instant");

        const filled = yield* HtmlScene.make(PlaylistsPage, {});
        filled
          .loaded("playlists", [{ items: [playlist], total: 1 }])
          .expect(HtmlLocator.role("link", { name: /Soirée/ }))
          .toHaveAttribute("href", "/playlists/p1")
          .expect(Locator.text("12 pistes · 36 min · automatique"))
          .toHaveText("12 pistes · 36 min · automatique");
      }),
    ),
  );
});
