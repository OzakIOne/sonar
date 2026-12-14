// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Scene, role, text } from "sigil/test";
import { beforeEach, expect, test, vi } from "vitest";
import type { HandoffState } from "../lib/handoff.ts";
import { makeState } from "../lib/state.ts";
import { HandoffPanel, type HandoffController } from "./handoff-panel.ts";

const makeBaseState = (overrides: Partial<HandoffState> = {}): HandoffState => ({
  registered: true,
  playerId: "player-local",
  playerName: "Navigateur bureau",
  phase: "idle",
  activeOffer: null,
  offers: [],
  remoteOfferId: null,
  remoteDestinationName: null,
  lastNotice: null,
  error: null,
  ...overrides,
});

const handoffMockState = makeState<HandoffState>(makeBaseState());
const refreshOffersMock = vi.fn(async () => undefined);
const publishOfferMock = vi.fn(async () => undefined);
const claimOfferMock = vi.fn(async (_offer: HandoffState["offers"][number]) => undefined);
const sendRemoteCommandMock = vi.fn(
  async (_action: "play" | "pause" | "next" | "previous") => undefined,
);
const exitRemoteModeMock = vi.fn(() => undefined);

const testController: HandoffController = {
  state: () => handoffMockState.get(),
  changes: () => handoffMockState.changes(),
  refreshOffers: () => refreshOffersMock(),
  publishOffer: () => publishOfferMock(),
  claimOffer: (offer) => claimOfferMock(offer),
  sendRemoteCommand: (action) => sendRemoteCommandMock(action),
  exitRemoteMode: () => exitRemoteModeMock(),
};

const offerAlpha = {
  state: "offered" as const,
  offerId: "offer-1",
  sourcePlayerId: "player-salon",
  sourceName: "Enceinte Salon",
  controlVersion: 2,
  expiresAt: "2026-12-04T15:00:00Z",
};

const offerBeta = {
  state: "offered" as const,
  offerId: "offer-2",
  sourcePlayerId: "player-phone",
  sourceName: "Téléphone",
  controlVersion: 1,
  expiresAt: "2026-12-04T15:05:00Z",
};

beforeEach(() => {
  handoffMockState.set(makeBaseState());
  refreshOffersMock.mockClear();
  publishOfferMock.mockClear();
  claimOfferMock.mockClear();
  sendRemoteCommandMock.mockClear();
  exitRemoteModeMock.mockClear();
});

test("handoff panel: init refreshes offers, empty state disables publish when canPublish is false, and close calls onClose", async () => {
  let closed = false;
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        HandoffPanel({
          canPublish: false,
          controller: testController,
          onClose: () => {
            closed = true;
          },
        }),
      );

      expect(refreshOffersMock).toHaveBeenCalledTimes(1);
      yield* scene.expect(role("region", { name: "Transfert d'écoute" })).toBeVisible;
      yield* scene.expect(text("Navigateur bureau")).toBeVisible;
      yield* scene.expect(text("Aucun autre appareil ne propose sa lecture.")).toBeVisible;
      yield* scene.expect(role("button", { name: "Proposer cet appareil" })).toBeDisabled;

      yield* scene.click(role("button", { name: "Actualiser" }));
      expect(refreshOffersMock).toHaveBeenCalledTimes(2);

      yield* scene.click(role("button", { name: "Fermer" }));
      expect(closed).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("handoff panel: publish offer dispatches action and phase transitions update button labels and notices", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(
        HandoffPanel({ canPublish: true, controller: testController }),
      );

      yield* scene.expect(role("button", { name: "Proposer cet appareil" })).toBeEnabled;
      yield* scene.click(role("button", { name: "Proposer cet appareil" }));
      expect(publishOfferMock).toHaveBeenCalledTimes(1);

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "offering" }));
        }),
      );
      yield* scene.expect(role("button", { name: "Offre en attente de reprise…" })).toBeDisabled;

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "confirming" }));
        }),
      );
      yield* scene.expect(role("button", { name: "Arrêt local et transfert en cours…" }))
        .toBeDisabled;

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "idle", lastNotice: "granted" }));
        }),
      );
      yield* scene.expect(role("status")).toHaveText("Lecture reprise sur cet appareil.");

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(
            makeBaseState({
              phase: "idle",
              lastNotice: "transferred",
              remoteDestinationName: "Salon",
            }),
          );
        }),
      );
      yield* scene.expect(role("status")).toHaveText("Lecture transférée à Salon.");

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "idle", lastNotice: "expired" }));
        }),
      );
      yield* scene.expect(role("status")).toHaveText("L'offre de transfert a expiré.");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("handoff panel: lists available offers, claims the clicked offer, and disables claim buttons while claiming", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      handoffMockState.set(makeBaseState({ offers: [offerAlpha, offerBeta] }));
      const scene = yield* Scene.make(
        HandoffPanel({ canPublish: true, controller: testController }),
      );

      yield* scene.expect(text("Aucun autre appareil ne propose sa lecture.")).toBeAbsent;
      yield* scene.expect(text("Enceinte Salon")).toBeVisible;
      yield* scene.expect(text("Téléphone")).toBeVisible;

      const buttons = Array.from(scene.root.querySelectorAll("li button"));
      expect(buttons.length).toBe(2);
      const secondButton = buttons[1];
      expect(secondButton).toBeDefined();
      yield* scene.run(
        Effect.sync(() => {
          if (secondButton instanceof HTMLButtonElement) secondButton.click();
        }),
      );
      expect(claimOfferMock).toHaveBeenCalledWith(offerBeta);

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(
            makeBaseState({ phase: "claiming", offers: [offerAlpha, offerBeta] }),
          );
        }),
      );
      yield* scene.expect(role("button", { name: "Reprise de la lecture…" })).toBeDisabled;
      const firstButton = scene.root.querySelector("li button");
      expect(firstButton instanceof HTMLButtonElement && firstButton.disabled).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("handoff panel: remote mode renders controls, dispatches playback actions, and exits remote mode", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      handoffMockState.set(
        makeBaseState({ phase: "remote", remoteDestinationName: "MacBook Salon" }),
      );
      const scene = yield* Scene.make(
        HandoffPanel({ canPublish: true, controller: testController }),
      );

      yield* scene.expect(text("Télécommande active · MacBook Salon")).toBeVisible;
      yield* scene.expect(
        text("L'audio est coupé sur cet appareil. Pilotez la lecture à distance :"),
      ).toBeVisible;
      yield* scene.expect(role("button", { name: "Proposer cet appareil" })).toBeAbsent;

      const actions: ReadonlyArray<readonly [string, "previous" | "play" | "pause" | "next"]> = [
        ["Précédent", "previous"],
        ["Lire", "play"],
        ["Pause", "pause"],
        ["Suivant", "next"],
      ];
      for (const [buttonLabel, action] of actions) {
        yield* scene.click(role("button", { name: buttonLabel }));
        expect(sendRemoteCommandMock).toHaveBeenLastCalledWith(action);
      }

      yield* scene.click(role("button", { name: "Quitter la télécommande" }));
      expect(exitRemoteModeMock).toHaveBeenCalledTimes(1);

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "remote", remoteDestinationName: null }));
        }),
      );
      yield* scene.expect(text("Télécommande active · Sonar")).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("handoff panel: error state renders alert and clears when error returns to null", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      handoffMockState.set(makeBaseState({ error: "network_down" }));
      const scene = yield* Scene.make(
        HandoffPanel({ canPublish: true, controller: testController }),
      );

      yield* scene.expect(role("alert")).toHaveText("Transfert indisponible pour le moment.");

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ error: null }));
        }),
      );
      yield* scene.expect(role("alert")).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
