import { Component, Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import type { Scope } from "effect";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { AppRoute } from "../app-route.ts";
import {
  CommandPalette,
  CommandPaletteMessage,
  ConfirmBlockedNavigation,
  FocusLibraryInput,
  FocusPalette,
  RunPlayerAction,
} from "./command-palette.ts";

const withRouter = (effect: Effect.Effect<void, never, Router.Router | Scope.Scope>) =>
  Effect.scoped(
    effect.pipe(Effect.provide(Router.memory({ routes: AppRoute, url: "http://localhost/" }))),
  );

const emptySearch = { tracks: [], albums: [], artists: [] };

test("command palette: opens with Ctrl+K and lists Actions before Aller à", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CommandPalette, {});
        s.loaded("results", emptySearch)
          .fireDocument("keydown", { key: "k", ctrl: true })
          .expectMount(FocusPalette())
          .expect(Locator.text("Actions"))
          .toExist()
          .expect(Locator.text("Aller à"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: /Lecture \/ Pause/ }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: /Morceau suivant/ }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: /Lecture aléatoire/ }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: /Nouvelle playlist/ }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: /Bibliothèque/ }))
          .toExist();
      }),
    ),
  );
});

test("command palette: picking a player action runs RunPlayerAction and closes", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(CommandPalette, {});
        s.loaded("results", emptySearch);
        s.send(CommandPaletteMessage.PressedPaletteToggle());
        expect(s.model.open).toBe(true);

        s.send(CommandPaletteMessage.PickedRow({ index: 0 }))
          .expectExact(RunPlayerAction.make({ action: "togglePlay" }))
          .resolve(RunPlayerAction, Component.noop);
        expect(s.model.open).toBe(false);
      }),
    ),
  );
});

test("command palette: picking Bibliothèque navigates to /library and Nouvelle playlist to /playlists", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(CommandPalette, {});
        s.loaded("results", emptySearch);
        s.send(CommandPaletteMessage.PressedPaletteToggle());
        s.send(CommandPaletteMessage.UpdatedQuery({ query: "Bibliothèque" }));
        s.loaded("results", emptySearch);
        s.send(CommandPaletteMessage.PickedRow({ index: 0 })).expectExact(Router.Push);
        expect(s.pending[0]?.command.args).toMatchObject({ route: { _tag: "Library" } });
        s.resolve(Router.Push, "navigated");
        s.loaded("results", emptySearch);

        s.send(CommandPaletteMessage.PressedPaletteToggle());
        s.send(CommandPaletteMessage.UpdatedQuery({ query: "Nouvelle playlist" }));
        s.loaded("results", emptySearch);
        s.send(CommandPaletteMessage.PickedRow({ index: 0 })).expectExact(Router.Push);
        expect(s.pending[0]?.command.args).toMatchObject({ route: { _tag: "Playlists" } });
        s.resolve(Router.Push, "navigated");
        s.loaded("results", emptySearch);
      }),
    ),
  );
});

test("command palette: blocked navigation triggers confirmation for target href", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* Story.make(CommandPalette, {});
        s.loaded("results", emptySearch);
        s.send(CommandPaletteMessage.PressedPaletteToggle());
        s.send(CommandPaletteMessage.UpdatedQuery({ query: "Bibliothèque" }));
        s.loaded("results", emptySearch);
        s.send(CommandPaletteMessage.PickedRow({ index: 0 })).expectExact(Router.Push);
        s.resolve(Router.Push, "blocked");
        s.loaded("results", emptySearch);
        s.expectExact(ConfirmBlockedNavigation.make({ href: "/library" }));
        s.resolve(ConfirmBlockedNavigation, Component.noop);
      }),
    ),
  );
});

test("command palette: shows empty message when nothing matches", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CommandPalette, {});
        s.loaded("results", emptySearch)
          .fireDocument("keydown", { key: "k", ctrl: true })
          .expectMount(FocusPalette())
          .type(HtmlLocator.label("Recherche"), "zzzz-introuvable")
          .loaded("results", emptySearch)
          .expect(Locator.text("Aucun résultat pour « zzzz-introuvable »."))
          .toExist();
      }),
    ),
  );
});

test("command palette: ignores g and / inside a modal and navigates on global /", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CommandPalette, {});
        s.loaded("results", emptySearch);
        s.fireDocument("keydown", { key: "g", modal: true }).expectIgnored();
        s.fireDocument("keydown", { key: "/", modal: true }).expectIgnored();

        s.fireDocument("keydown", { key: "/" }).expectDefaultPrevented();
        expect(s.pending[0]?.command.args).toMatchObject({ route: { _tag: "Library" } });
        s.resolve(Router.Push, "navigated");
        s.loaded("results", emptySearch);
        s.expectExact(FocusLibraryInput.make());
        s.resolve(FocusLibraryInput, Component.noop);
      }),
    ),
  );
});

test("command palette: lists current album action when a track is playing", async () => {
  await Effect.runPromise(
    withRouter(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(CommandPalette, {});
        s.loaded("results", emptySearch);
        s.subscription(
          "palette-player",
          CommandPaletteMessage.ChangedPlayingAlbum({ albumId: "album-42" }),
        );
        s.fireDocument("keydown", { key: "k", ctrl: true })
          .expectMount(FocusPalette())
          .expect(HtmlLocator.role("button", { name: /Aller à l'album en cours/ }))
          .toExist();
      }),
    ),
  );
});
