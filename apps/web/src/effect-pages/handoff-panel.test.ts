// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Scene, role, text } from "sigil/test";
import { beforeEach, expect, test, vi } from "vitest";
import type { HandoffState } from "../lib/handoff.ts";
import { makeState } from "../lib/state.ts";
import { deviceNameOf } from "../lib/handoff-registration.ts";
import { HandoffPanel, HandoffPrompt, type HandoffController } from "./handoff-panel.ts";

const makeBaseState = (overrides: Partial<HandoffState> = {}): HandoffState => ({
  registered: true,
  playerId: "player-local",
  playerName: "Navigateur bureau",
  phase: "idle",
  activeOffer: null,
  offers: [],
  players: [],
  remoteOfferId: null,
  remoteDestinationName: null,
  lastNotice: null,
  error: null,
  dismissedOfferIds: [],
  ...overrides,
});

const handoffMockState = makeState<HandoffState>(makeBaseState());
const refreshOffersMock = vi.fn(async () => undefined);
const publishOfferMock = vi.fn(async () => undefined);
const claimOfferMock = vi.fn(async (_offer: HandoffState["offers"][number]) => undefined);
const sendRemoteCommandMock = vi.fn(
  async (_action: "play" | "pause" | "next" | "previous") => undefined,
);
const takeOverFromMock = vi.fn(async (_playerId: string) => undefined);
const sendToPlayerMock = vi.fn(async (_playerId: string) => undefined);
const exitRemoteModeMock = vi.fn(() => undefined);

const testController: HandoffController = {
  state: () => handoffMockState.get(),
  changes: () => handoffMockState.changes(),
  refreshOffers: () => refreshOffersMock(),
  publishOffer: () => publishOfferMock(),
  claimOffer: (offer) => claimOfferMock(offer),
  sendRemoteCommand: (action) => sendRemoteCommandMock(action),
  takeOverFrom: (playerId) => takeOverFromMock(playerId),
  sendToPlayer: (playerId) => sendToPlayerMock(playerId),
  exitRemoteMode: () => exitRemoteModeMock(),
  dismissOffer: (offerId) => {
    handoffMockState.set({
      ...handoffMockState.get(),
      dismissedOfferIds: [...handoffMockState.get().dismissedOfferIds, offerId],
    });
  },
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
  takeOverFromMock.mockClear();
  sendToPlayerMock.mockClear();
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
      yield* scene.expect(role("region", { name: "Écouter sur un autre appareil" })).toBeVisible;
      yield* scene.expect(text("Cet appareil : Navigateur bureau")).toBeVisible;
      yield* scene.expect(text("Aucun appareil n'envoie sa lecture pour l'instant.")).toBeVisible;
      yield* scene.expect(role("button", { name: "Envoyer vers un autre appareil" })).toBeAbsent;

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

      yield* scene.expect(role("button", { name: "Envoyer vers un autre appareil" })).toBeEnabled;
      yield* scene.click(role("button", { name: "Envoyer vers un autre appareil" }));
      expect(publishOfferMock).toHaveBeenCalledTimes(1);

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "offering" }));
        }),
      );
      yield* scene.expect(role("button", { name: "En attente d'un autre appareil…" })).toBeDisabled;

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "confirming" }));
        }),
      );
      yield* scene.expect(role("button", { name: "Transfert en cours…" })).toBeDisabled;

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "idle", lastNotice: "granted" }));
        }),
      );
      yield* scene.expect(role("status")).toHaveText("La lecture a repris sur cet appareil.");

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
      yield* scene.expect(role("status")).toHaveText("Lecture envoyée vers Salon.");

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "idle", lastNotice: "expired" }));
        }),
      );
      yield* scene
        .expect(role("status"))
        .toHaveText("Le transfert n'a pas abouti à temps. Réessaie.");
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

      yield* scene.expect(text("Aucun appareil n'envoie sa lecture pour l'instant.")).toBeAbsent;
      yield* scene.expect(text("Enceinte Salon joue de la musique")).toBeVisible;
      yield* scene.expect(text("Téléphone joue de la musique")).toBeVisible;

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
      yield* scene.expect(role("status")).toHaveText("Récupération de la lecture…");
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

      yield* scene.expect(text("La musique joue sur MacBook Salon")).toBeVisible;
      yield* scene.expect(text("Cet appareil sert de télécommande.")).toBeVisible;
      yield* scene.expect(role("button", { name: "Envoyer vers un autre appareil" })).toBeAbsent;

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

      yield* scene.click(role("button", { name: "Arrêter la télécommande" }));
      expect(exitRemoteModeMock).toHaveBeenCalledTimes(1);

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ phase: "remote", remoteDestinationName: null }));
        }),
      );
      yield* scene.expect(text("La musique joue sur Sonar")).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("handoff panel: connected devices of the account can be listened to here or sent the music", async () => {
  const phone = { playerId: "phone", name: "iPhone · Safari", trackTitle: "Dael", playing: true };
  const laptop = { playerId: "laptop", name: "Mac · Chrome", trackTitle: null, playing: false };
  await Effect.runPromise(
    Effect.gen(function* () {
      handoffMockState.set(makeBaseState({ players: [phone, laptop] }));
      const scene = yield* Scene.make(
        HandoffPanel({ canPublish: true, controller: testController }),
      );

      yield* scene.expect(text("Joue Dael")).toBeVisible;
      yield* scene.expect(text("Connecté")).toBeVisible;
      yield* scene.expect(role("button", { name: "Écouter ici ce que joue Mac · Chrome" }))
        .toBeAbsent;
      yield* scene.click(role("button", { name: "Écouter ici ce que joue iPhone · Safari" }));
      expect(takeOverFromMock).toHaveBeenCalledWith("phone");
      yield* scene.click(role("button", { name: "Envoyer la lecture vers Mac · Chrome" }));
      expect(sendToPlayerMock).toHaveBeenCalledWith("laptop");

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(
            makeBaseState({ players: [{ ...phone, playing: false }], phase: "remote" }),
          );
        }),
      );
      yield* scene.expect(text("En pause : Dael")).toBeVisible;
      yield* scene.expect(role("button", { name: "Écouter ici ce que joue iPhone · Safari" }))
        .toBeEnabled;
      yield* scene.expect(role("button", { name: "Envoyer la lecture vers iPhone · Safari" }))
        .toBeAbsent;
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

      yield* scene
        .expect(role("alert"))
        .toHaveText("Transfert impossible pour le moment. Réessaie.");

      yield* scene.run(
        Effect.sync(() => {
          handoffMockState.set(makeBaseState({ error: null }));
        }),
      );
      yield* scene.expect(role("alert")).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("handoff prompt: offers to listen here, claims on accept and disappears once dismissed", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      handoffMockState.set(makeBaseState({ offers: [offerAlpha] }));
      const scene = yield* Scene.make(
        HandoffPrompt({ hidden: () => false, controller: testController }),
      );

      yield* scene.expect(text("Enceinte Salon joue de la musique")).toBeVisible;
      yield* scene.click(role("button", { name: "Écouter ici" }));
      expect(claimOfferMock).toHaveBeenCalledWith(offerAlpha);

      yield* scene.click(role("button", { name: "Ignorer" }));
      yield* scene.expect(text("Enceinte Salon joue de la musique")).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("device names tell an iPhone from a Mac", () => {
  expect(
    deviceNameOf(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    ),
  ).toBe("iPhone · Safari");
  expect(
    deviceNameOf(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    ),
  ).toBe("Mac · Chrome");
});
