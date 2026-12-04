import { Command, Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { OfflinePage } from "./offline.ts";

type OfflineMsg = Component.Message<typeof OfflinePage>;

const LoadStorage = Command.make("LoadOfflineStorage", {}, () =>
  Effect.succeed<OfflineMsg | Component.Noop>(Component.noop),
);
const PlayEntry = Command.make("PlayOfflineEntry", {}, () =>
  Effect.succeed<OfflineMsg | Component.Noop>(Component.noop),
);
const RemoveEntry = Command.make("RemoveOfflineEntry", {}, () =>
  Effect.succeed<OfflineMsg | Component.Noop>(Component.noop),
);

const trackAlpha = {
  trackId: "t-1",
  title: "Nuit Blanche",
  artist: "QB9",
  albumTitle: "NB",
  durationMs: 210_000,
  sizeBytes: 5 * 1024 * 1024,
  addedAt: "2026-12-04T10:00:00Z",
};

const trackBeta = {
  trackId: "t-2",
  title: "Soleil",
  artist: "DollWog",
  albumTitle: "Matin",
  durationMs: 180_000,
  sizeBytes: 512 * 1024,
  addedAt: "2026-12-04T11:00:00Z",
};

test("offline: empty storage renders empty state with library CTA and unsupported browser alert", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(OfflinePage, {});
        s.expectExact(LoadStorage).resolve(LoadStorage, Component.noop);

        s.subscription("entries", {
          _tag: "ReadStorage",
          rows: [],
          usage: 0,
          quota: 0,
          supported: true,
        })
          .expect(Locator.text("Hors-ligne"))
          .toExist()
          .expect(Locator.text("Rien sur cet appareil"))
          .toExist()
          .expect(Locator.attr("href", "/library"))
          .toExist()
          .expect(Locator.text("Aller à la bibliothèque"))
          .toExist()
          .expect(HtmlLocator.role("alert"))
          .toBeAbsent();

        s.subscription("entries", {
          _tag: "ReadStorage",
          rows: [],
          usage: 0,
          quota: 0,
          supported: false,
        })
          .expect(HtmlLocator.role("alert"))
          .toHaveText("Ce navigateur ne permet pas d'écouter hors connexion.");
      }),
    ),
  );
});

test("offline: populated storage formats usage/quota and lists tracks with actions", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(OfflinePage, {});
        s.expectExact(LoadStorage).resolve(LoadStorage, Component.noop);

        s.subscription("entries", {
          _tag: "ReadStorage",
          rows: [trackAlpha, trackBeta],
          usage: 5 * 1024 * 1024,
          quota: 2 * 1024 * 1024 * 1024,
          supported: true,
        })
          .expect(Locator.text("5 Mo sur 2 Go"))
          .toExist()
          .expect(Locator.text("Nuit Blanche"))
          .toExist()
          .expect(Locator.text("QB9 · NB · 5 Mo"))
          .toExist()
          .expect(Locator.text("Soleil"))
          .toExist()
          .expect(Locator.text("DollWog · Matin · 512 Ko"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Lire Nuit Blanche" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Retirer Nuit Blanche de cet appareil" }))
          .toExist();

        s.subscription("entries", {
          _tag: "ReadStorage",
          rows: [trackAlpha],
          usage: 5 * 1024 * 1024,
          quota: 0,
          supported: true,
        })
          .expect(Locator.text("5 Mo utilisés"))
          .toExist();
      }),
    ),
  );
});

test("offline: play, remove and refresh dispatch commands and surface failure toasts", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(OfflinePage, {});
        s.expectExact(LoadStorage).resolve(LoadStorage, { _tag: "FailedRefresh" });

        s.subscription("entries", {
          _tag: "ReadStorage",
          rows: [trackAlpha],
          usage: 5 * 1024 * 1024,
          quota: 0,
          supported: true,
        })
          .click(HtmlLocator.role("button", { name: "Lire Nuit Blanche" }))
          .expectExact(PlayEntry);

        expect(s.pending[0]?.command.args).toEqual({ entry: trackAlpha });
        s.expect(HtmlLocator.role("button", { name: "Lire Nuit Blanche" })).toBeDisabled();

        s.resolve(PlayEntry, { _tag: "FailedPlay", locked: false }).resolve(
          ShowToast.make({
            message:
              "Fichier indisponible sur cet appareil. Télécharge-le à nouveau une fois en ligne.",
            tone: "danger",
          }),
          Component.noop,
        );

        s.click(HtmlLocator.role("button", { name: "Lire Nuit Blanche" }))
          .expectExact(PlayEntry)
          .resolve(PlayEntry, { _tag: "FailedPlay", locked: true })
          .resolve(
            ShowToast.make({
              message:
                "Reconnecte-toi au compte précédemment déconnecté pour lire les téléchargements.",
              tone: "danger",
            }),
            Component.noop,
          );

        s.click(
          HtmlLocator.role("button", { name: "Retirer Nuit Blanche de cet appareil" }),
        ).expectExact(RemoveEntry);
        expect(s.pending[0]?.command.args).toEqual({ trackId: "t-1" });
        s.resolve(RemoveEntry, { _tag: "FailedRemove" }).resolve(
          ShowToast.make({ message: "Impossible de retirer ce morceau.", tone: "danger" }),
          Component.noop,
        );

        s.click(HtmlLocator.role("button", { name: "Actualiser" }))
          .expectExact(LoadStorage)
          .resolve(LoadStorage, Component.noop);
      }),
    ),
  );
});

test("offline story: clicking play for an unknown trackId issues no command", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(OfflinePage, {});
        s.expectExact(LoadStorage).resolve(LoadStorage, Component.noop);
        s.send({
          _tag: "ReadStorage",
          rows: [trackAlpha],
          usage: 0,
          quota: 0,
          supported: true,
        }).expectNone();
        s.send({ _tag: "ClickedPlay", trackId: "missing" }).expectNone();
      }),
    ),
  );
});
