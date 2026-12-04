import { Command, Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import type { Steps } from "@effect/ui/testing/Steps";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { HandoffPanel } from "./handoff-panel.ts";

type HandoffModel = Component.Model<typeof HandoffPanel>;

const noopCommand = (name: string) => Command.make(name, {}, () => Effect.succeed(Component.noop));

const RefreshOffers = noopCommand("handoff/RefreshOffers");
const PublishOffer = noopCommand("handoff/PublishOffer");
const ClaimOffer = noopCommand("handoff/ClaimOffer");
const RemoteControl = noopCommand("handoff/RemoteControl");
const ExitRemote = noopCommand("handoff/ExitRemote");

const baseModel = (overrides: Partial<HandoffModel> = {}): HandoffModel => ({
  playerName: "Navigateur bureau",
  phase: "idle",
  activeOfferId: null,
  offers: [],
  remoteDestinationName: null,
  lastNotice: null,
  error: null,
  ...overrides,
});

const offerAlpha = {
  offerId: "offer-1",
  sourcePlayerId: "player-salon",
  sourceName: "Enceinte Salon",
  controlVersion: 2,
  expiresAt: "2026-12-04T15:00:00Z",
};

const offerBeta = {
  offerId: "offer-2",
  sourcePlayerId: "player-phone",
  sourceName: "Téléphone",
  controlVersion: 1,
  expiresAt: "2026-12-04T15:05:00Z",
};

const nth = (locator: Locator.Locator, index: number): Locator.Locator => ({
  description: `${locator.description}[${index}]`,
  all: (root) => {
    const match = locator.all(root)[index];
    return match === undefined ? [] : [match];
  },
});

const expectArgs = (s: Steps<typeof HandoffPanel>, expectedArgs: unknown) => {
  expect(s.pending[0]?.command.args).toEqual(expectedArgs);
};

test("handoff panel: init refreshes offers, empty state disables publish when canPublish is false, and close emits RequestedClose", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(HandoffPanel, { canPublish: false });
        s.expectExact(RefreshOffers).resolve(RefreshOffers, Component.noop);

        s.subscription("handoff-state", { _tag: "SyncedState", next: baseModel() })
          .expect(HtmlLocator.role("region", { name: "Transfert d'écoute" }))
          .toExist()
          .expect(Locator.text("Navigateur bureau"))
          .toExist()
          .expect(Locator.text("Aucun autre appareil ne propose sa lecture."))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Proposer cet appareil" }))
          .toBeDisabled()
          .click(HtmlLocator.role("button", { name: "Actualiser" }))
          .expectExact(RefreshOffers)
          .resolve(RefreshOffers, Component.noop)
          .click(HtmlLocator.role("button", { name: "Fermer" }))
          .emitted({ _tag: "RequestedClose" });
      }),
    ),
  );
});

test("handoff panel: publish offer dispatches command and phase transitions update button labels and notices", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(HandoffPanel, { canPublish: true });
        s.expectExact(RefreshOffers).resolve(RefreshOffers, Component.noop);

        s.subscription("handoff-state", { _tag: "SyncedState", next: baseModel() })
          .expect(HtmlLocator.role("button", { name: "Proposer cet appareil" }))
          .toBeDisabled(false)
          .click(HtmlLocator.role("button", { name: "Proposer cet appareil" }))
          .expectExact(PublishOffer)
          .resolve(PublishOffer, Component.noop);

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ phase: "offering", activeOfferId: "offer-self" }),
        })
          .expect(HtmlLocator.role("button", { name: "Offre en attente de reprise…" }))
          .toBeDisabled();

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ phase: "confirming", activeOfferId: "offer-self" }),
        })
          .expect(HtmlLocator.role("button", { name: "Arrêt local et transfert en cours…" }))
          .toBeDisabled();

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ phase: "idle", lastNotice: "granted" }),
        })
          .expect(HtmlLocator.role("status"))
          .toHaveText("Lecture reprise sur cet appareil.");

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({
            phase: "idle",
            lastNotice: "transferred",
            remoteDestinationName: "Salon",
          }),
        })
          .expect(HtmlLocator.role("status"))
          .toHaveText("Lecture transférée à Salon.");

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ phase: "idle", lastNotice: "expired" }),
        })
          .expect(HtmlLocator.role("status"))
          .toHaveText("L'offre de transfert a expiré.");
      }),
    ),
  );
});

test("handoff panel: lists available offers, claims the clicked offer, and disables claim buttons while claiming", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(HandoffPanel, { canPublish: true });
        s.expectExact(RefreshOffers).resolve(RefreshOffers, Component.noop);

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ offers: [offerAlpha, offerBeta] }),
        })
          .expect(Locator.text("Aucun autre appareil ne propose sa lecture."))
          .toBeAbsent()
          .expect(Locator.text("Enceinte Salon"))
          .toExist()
          .expect(Locator.text("Téléphone"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Reprendre ici" }))
          .toHaveCount(2)
          .click(nth(HtmlLocator.role("button", { name: "Reprendre ici" }), 1))
          .expectExact(ClaimOffer);

        expectArgs(s, { offer: offerBeta });
        s.resolve(ClaimOffer, Component.noop);

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ phase: "claiming", offers: [offerAlpha, offerBeta] }),
        })
          .expect(HtmlLocator.role("button", { name: "Reprise de la lecture…" }))
          .toBeDisabled()
          .expect(nth(HtmlLocator.role("button", { name: "Reprendre ici" }), 0))
          .toBeDisabled();
      }),
    ),
  );
});

test("handoff panel: remote mode renders controls, dispatches playback actions, and exits remote mode", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(HandoffPanel, { canPublish: true });
        s.expectExact(RefreshOffers).resolve(RefreshOffers, Component.noop);

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ phase: "remote", remoteDestinationName: "MacBook Salon" }),
        })
          .expect(Locator.text("Télécommande active · MacBook Salon"))
          .toExist()
          .expect(
            Locator.text("L'audio est coupé sur cet appareil. Pilotez la lecture à distance :"),
          )
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Proposer cet appareil" }))
          .toBeAbsent();

        const actions: ReadonlyArray<readonly [string, "previous" | "play" | "pause" | "next"]> = [
          ["Précédent", "previous"],
          ["Lire", "play"],
          ["Pause", "pause"],
          ["Suivant", "next"],
        ];
        for (const [label, action] of actions) {
          s.click(HtmlLocator.role("button", { name: label })).expectExact(RemoteControl);
          expectArgs(s, { action });
          s.resolve(RemoteControl, Component.noop);
        }

        s.click(HtmlLocator.role("button", { name: "Quitter la télécommande" }))
          .expectExact(ExitRemote)
          .resolve(ExitRemote, Component.noop);

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ phase: "remote", remoteDestinationName: null }),
        })
          .expect(Locator.text("Télécommande active · Sonar"))
          .toExist();
      }),
    ),
  );
});

test("handoff panel: error state renders alert and clears when error returns to null", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(HandoffPanel, { canPublish: true });
        s.expectExact(RefreshOffers).resolve(RefreshOffers, Component.noop);

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ error: "network_down" }),
        })
          .expect(HtmlLocator.role("alert"))
          .toHaveText("Transfert indisponible pour le moment.");

        s.subscription("handoff-state", {
          _tag: "SyncedState",
          next: baseModel({ error: null }),
        })
          .expect(HtmlLocator.role("alert"))
          .toBeAbsent();
      }),
    ),
  );
});

test("handoff panel story: SyncedState replaces model and ClickedClaim issues ClaimOffer", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(HandoffPanel, { canPublish: true });
        s.expectExact(RefreshOffers).resolve(RefreshOffers, Component.noop);

        const synced = baseModel({
          playerName: "Studio",
          offers: [offerAlpha],
          error: "timeout",
        });
        s.send({ _tag: "SyncedState", next: synced }).expectNone();
        expect(s.model).toEqual(synced);

        s.send({ _tag: "ClickedClaim", offer: offerAlpha }).expectExact(ClaimOffer);
        expectArgs(s, { offer: offerAlpha });
        s.resolve(ClaimOffer, Component.noop);
      }),
    ),
  );
});
