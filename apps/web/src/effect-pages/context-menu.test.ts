import { Component, Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { afterEach, describe, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import { closeContextMenu, openContextMenu } from "../lib/context-menu.ts";
import { ShowToast } from "../lib/toast.ts";
import {
  ClearContextMenu,
  ContextMenu,
  ContextMenuMessage,
  PlayTrackNow,
  QueueTrack,
  ShareContextTarget,
} from "./context-menu.ts";
import { PlayAlbum } from "./play-album.ts";

const sampleTrack = {
  id: "tr1",
  title: "Nuit Blanche",
  albumId: "al1",
  albumTitle: "Nocturne",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  durationMs: 180_000,
};

afterEach(() => {
  closeContextMenu();
});

describe("ContextMenu (Effect UI)", () => {
  test("scene: renders custom track menu and opens TagEditor directly without ⋯", async () => {
    openContextMenu({
      x: 120,
      y: 200,
      target: { kind: "track", track: sampleTrack, artistId: "ar1" },
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(ContextMenu, {});
          s.expect(HtmlLocator.role("menu", { name: "Actions rapides" }))
            .toExist()
            .expect(HtmlLocator.role("menuitem", { name: "Taguer…" }))
            .toExist()
            .click(HtmlLocator.role("menuitem", { name: "Taguer…" }))
            .resolve(ClearContextMenu, Component.noop)
            .expect(HtmlLocator.role("dialog", { name: "Tags de « Nuit Blanche »" }))
            .toExist()
            .fireDocument("keydown", { key: "Escape" })
            .expect(HtmlLocator.role("dialog", { name: "Tags de « Nuit Blanche »" }))
            .toBeAbsent();
        }).pipe(Effect.provide(Router.memory({ routes: AppRoute, url: "/" }))),
      ),
    );
  });

  test("story: track actions dispatch play, queue next, and share commands", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* Story.make(ContextMenu, {});
          const req = {
            x: 80,
            y: 90,
            target: { kind: "track" as const, track: sampleTrack, artistId: "ar1" },
          };

          s.send(ContextMenuMessage.ChangedRequest({ request: req }));
          s.send(ContextMenuMessage.ClickedPlayTrack()).expectExact(ClearContextMenu, PlayTrackNow);
          s.resolve(ClearContextMenu, Component.noop);
          s.resolve(PlayTrackNow, Component.noop);

          s.send(ContextMenuMessage.ChangedRequest({ request: req }));
          s.send(ContextMenuMessage.ClickedPlayNext()).expectExact(
            ClearContextMenu,
            QueueTrack,
            ShowToast,
          );
          s.resolve(ClearContextMenu, Component.noop);
          s.resolve(QueueTrack, Component.noop);
          s.resolve(ShowToast, Component.noop);

          s.send(ContextMenuMessage.ChangedRequest({ request: req }));
          s.send(ContextMenuMessage.ClickedShare()).expectExact(
            ClearContextMenu,
            ShareContextTarget,
          );
          s.resolve(ClearContextMenu, Component.noop);
          s.resolve(ShareContextTarget, ContextMenuMessage.SucceededShare({ url: "https://s/x" }));
          s.expectExact(ShowToast);
          s.resolve(ShowToast, Component.noop);
        }).pipe(Effect.provide(Router.memory({ routes: AppRoute, url: "/" }))),
      ),
    );
  });

  test("scene: renders album context menu and dispatches PlayAlbum", async () => {
    openContextMenu({
      x: 50,
      y: 60,
      target: { kind: "album", albumId: "al1", title: "Nocturne" },
    });
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const s = yield* HtmlScene.make(ContextMenu, {});
          s.expect(HtmlLocator.role("menuitem", { name: "Taguer l'album…" }))
            .toExist()
            .click(HtmlLocator.role("menuitem", { name: "Lire l'album" }))
            .resolve(ClearContextMenu, Component.noop)
            .resolve(PlayAlbum, Component.noop);
        }).pipe(Effect.provide(Router.memory({ routes: AppRoute, url: "/" }))),
      ),
    );
  });
});
