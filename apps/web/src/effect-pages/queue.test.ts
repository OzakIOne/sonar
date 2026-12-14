// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { Scene, role, text } from "sigil/test";
import { afterEach, beforeEach, expect, test } from "vitest";
import { clearQueue, playQueue, player } from "../lib/player.ts";
import { toastsLayer } from "../lib/toast.ts";
import { QueuePage } from "./queue.ts";

const makeTrack = (options: {
  readonly id: string;
  readonly title: string;
  readonly durationMs?: number;
}) => ({
  id: options.id,
  title: options.title,
  albumId: "a1",
  albumTitle: "Nuit Blanche",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  durationMs: options.durationMs ?? 200_000,
});

const populateQueue = () => {
  playQueue({
    tracks: [
      makeTrack({ id: "t0", title: "Ouverture", durationMs: 120_000 }),
      makeTrack({ id: "t1", title: "Nuit Blanche", durationMs: 200_000 }),
      makeTrack({ id: "t2", title: "Deuxième", durationMs: 180_000 }),
      makeTrack({ id: "t3", title: "Troisième", durationMs: 240_000 }),
    ],
    start: 1,
  });
};

beforeEach(() => {
  clearQueue();
});

afterEach(() => {
  clearQueue();
});

test("queue: empty state offers a link to the library without a keyboard legend", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(QueuePage());
      yield* scene.expect(text("Rien à écouter pour l'instant")).toBeVisible;
      yield* scene
        .expect(role("link", { name: "Parcourir la bibliothèque" }))
        .toHaveAttribute("href", "/library");
      yield* scene.expect(text("Alt+")).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("queue: splits into En cours, À suivre and Déjà écoutés with count and durations", async () => {
  populateQueue();
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(QueuePage());
      yield* scene.expect(text("4 pistes · 12 min")).toBeVisible;
      yield* scene.expect(text("En cours")).toBeVisible;
      yield* scene.expect(text("À suivre (2)")).toBeVisible;
      yield* scene.expect(text("Déjà écoutés")).toBeVisible;
      yield* scene.expect(text("3:20")).toBeVisible;
      yield* scene.expect(text("4:00")).toBeVisible;
      expect(scene.root.querySelectorAll('[aria-current="true"]').length).toBe(1);
      expect(scene.root.querySelectorAll('[draggable="true"]').length).toBe(2);
      yield* scene.expect(role("button", { name: "Lire Nuit Blanche" })).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("queue: move buttons reorder within À suivre and announce", async () => {
  populateQueue();
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(QueuePage());
      yield* scene.click(role("button", { name: "Monter Troisième" }));
      yield* scene.expect(text("Troisième est maintenant en position 1.")).toBeVisible;

      const orderIds = player.state().order.map((pos) => player.state().queue[pos]?.id);
      expect(orderIds).toEqual(["t0", "t1", "t3", "t2"]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("queue: Alt+ArrowUp and Alt+ArrowDown on a focused row reorder and announce", async () => {
  populateQueue();
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(QueuePage());
      const thirdRow = scene.root.querySelector('[data-queue-title="Troisième"]');
      expect(thirdRow).not.toBeNull();

      yield* scene.run(
        Effect.sync(() => {
          thirdRow?.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "ArrowUp",
              altKey: true,
              bubbles: true,
              cancelable: true,
            }),
          );
        }),
      );
      yield* scene.expect(text("Troisième est maintenant en position 1.")).toBeVisible;
      expect(player.state().order.map((pos) => player.state().queue[pos]?.id)).toEqual([
        "t0",
        "t1",
        "t3",
        "t2",
      ]);

      const movedRow = scene.root.querySelector('[data-queue-title="Troisième"]');
      yield* scene.run(
        Effect.sync(() => {
          movedRow?.dispatchEvent(
            new KeyboardEvent("keydown", {
              key: "ArrowDown",
              altKey: true,
              bubbles: true,
              cancelable: true,
            }),
          );
        }),
      );
      expect(player.state().order.map((pos) => player.state().queue[pos]?.id)).toEqual([
        "t0",
        "t1",
        "t2",
        "t3",
      ]);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("queue: play next, play, remove and clear update player state", async () => {
  populateQueue();
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(QueuePage(), { layers: [toastsLayer] });

      yield* scene.click(role("button", { name: "Lire Troisième ensuite" }));
      expect(player.state().order.map((pos) => player.state().queue[pos]?.id)).toEqual([
        "t0",
        "t1",
        "t3",
        "t2",
      ]);

      yield* scene.click(role("button", { name: "Retirer Deuxième de la file" }));
      expect(player.state().order.map((pos) => player.state().queue[pos]?.id)).toEqual([
        "t0",
        "t1",
        "t3",
      ]);

      yield* scene.click(role("button", { name: "Lire Troisième" }));
      expect(player.current()?.id).toBe("t3");

      yield* scene.click(role("button", { name: "Vider la file" }));
      expect(player.state().queue).toEqual([]);
      yield* scene.expect(text("Rien à écouter pour l'instant")).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});
