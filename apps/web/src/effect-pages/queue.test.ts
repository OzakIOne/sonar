import { Component } from "@effect/ui";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { SortableList, SortableListEvents } from "@effect/ui-kit";
import { Effect } from "effect";
import { expect, test } from "vitest";
import {
  ClearQueue,
  FocusQueueRow,
  MoveInQueue,
  MoveToNextInQueue,
  PlayFromQueue,
  QueuePage,
  QueuePageMessage,
  RemoveFromQueue,
  type QueueRow,
} from "./queue.ts";

const makeRow = (options: {
  readonly orderIndex: number;
  readonly id: string;
  readonly title: string;
  readonly artists?: string;
  readonly durationMs?: number;
}): QueueRow => ({
  key: `${options.id}:0`,
  orderIndex: options.orderIndex,
  position: options.orderIndex,
  trackId: options.id,
  title: options.title,
  artists: options.artists ?? "QB9",
  albumId: "a1",
  albumTitle: "Nuit Blanche",
  coverId: null,
  durationMs: options.durationMs ?? 200_000,
});

const populated = QueuePageMessage.ReadQueue({
  rows: [
    makeRow({ orderIndex: 0, id: "t0", title: "Ouverture", durationMs: 120_000 }),
    makeRow({ orderIndex: 1, id: "t1", title: "Nuit Blanche", durationMs: 200_000 }),
    makeRow({ orderIndex: 2, id: "t2", title: "Deuxième", durationMs: 180_000 }),
    makeRow({ orderIndex: 3, id: "t3", title: "Troisième", durationMs: 240_000 }),
  ],
  cursor: 1,
  playing: true,
  shuffle: false,
  repeat: "off",
});

test("queue: empty state offers a link to the library without a keyboard legend", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(QueuePage, {});
        s.subscription(
          "queue",
          QueuePageMessage.ReadQueue({
            rows: [],
            cursor: -1,
            playing: false,
            shuffle: false,
            repeat: "off",
          }),
        );
        s.expect(Locator.text("Rien à écouter pour l'instant")).toExist();
        s.expect(Locator.attr("href", "/library")).toExist();
        s.expect(Locator.text("Parcourir la bibliothèque")).toExist();
        s.expect(Locator.text("Alt+")).toHaveCount(0);
      }),
    ),
  );
});

test("queue: splits into En cours, À suivre and Déjà écoutés with count and durations", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(QueuePage, {});
        s.subscription("queue", populated);
        s.expect(Locator.text("4 pistes · 12 min")).toExist();
        s.expect(Locator.text("En cours")).toExist();
        s.expect(Locator.text("À suivre (2)")).toExist();
        s.expect(Locator.text("Déjà écoutés")).toExist();
        s.expect(Locator.text("3:20")).toExist();
        s.expect(Locator.text("4:00")).toExist();
        s.expect(Locator.attr("aria-current", "true")).toHaveCount(1);
        s.expect(Locator.attr("draggable", "true")).toHaveCount(2);
        s.expect(Locator.attr("aria-label", "Lire Nuit Blanche")).toExist();
        s.childEmit(
          SortableList,
          "up-next-sortable",
          SortableListEvents.Reordered({ from: 1, to: 0 }),
        ).expectExact(MoveInQueue);
        expect(s.pending[0]?.command.args).toEqual({ from: 3, to: 2 });
        s.resolve(MoveInQueue, Component.noop);
      }),
    ),
  );
});

test("queue: move buttons reorder within À suivre and reject out-of-bounds moves", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueuePage, {});
        s.send(populated).expectNone();

        s.send(
          QueuePageMessage.ClickedMove({
            from: 3,
            to: 2,
            key: "t3:0",
            title: "Troisième",
            keepFocus: false,
          }),
        ).expectExact(MoveInQueue);
        expect(s.pending[0]?.command.args).toEqual({ from: 3, to: 2 });
        expect(s.model.announcement).toBe("Troisième est maintenant en position 1.");
        expect(s.model.focusTarget).toBeNull();
        s.resolve(MoveInQueue, Component.noop);

        s.send(
          QueuePageMessage.ClickedMove({
            from: 2,
            to: 1,
            key: "t2:0",
            title: "Deuxième",
            keepFocus: false,
          }),
        ).expectNone();
      }),
    ),
  );
});

test("queue: Alt+ArrowUp and Alt+ArrowDown on a focused row reorder and announce", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(QueuePage, {});
        s.subscription("queue", populated);

        s.fire(Locator.text("Troisième", { exact: true }), "keydown", {
          key: "ArrowUp",
          alt: true,
        }).expectDefaultPrevented();
        s.expect(Locator.text("Troisième est maintenant en position 1.")).toExist();
        expect(s.pending[0]?.command.args).toEqual({ from: 3, to: 2 });
        s.resolve(MoveInQueue, Component.noop);
        s.subscription(
          "queue",
          QueuePageMessage.ReadQueue({
            rows: [
              makeRow({ orderIndex: 0, id: "t0", title: "Ouverture", durationMs: 120_000 }),
              makeRow({ orderIndex: 1, id: "t1", title: "Nuit Blanche", durationMs: 200_000 }),
              makeRow({ orderIndex: 2, id: "t3", title: "Troisième", durationMs: 240_000 }),
              makeRow({ orderIndex: 3, id: "t2", title: "Deuxième", durationMs: 180_000 }),
            ],
            cursor: 1,
            playing: true,
            shuffle: false,
            repeat: "off",
          }),
        );
        s.mounted(FocusQueueRow({ orderIndex: 2 }), QueuePageMessage.CompletedFocus());

        s.fire(Locator.text("Troisième", { exact: true }), "keydown", {
          key: "ArrowUp",
          alt: true,
        }).expectDefaultPrevented();
        expect(s.pending).toHaveLength(0);
        s.fire(Locator.text("Troisième", { exact: true }), "keydown", {
          key: "ArrowDown",
          alt: true,
        }).expectDefaultPrevented();
        expect(s.pending[0]?.command.args).toEqual({ from: 2, to: 3 });
        s.resolve(MoveInQueue, Component.noop);
      }),
    ),
  );
});

test("queue: play next, play, remove and clear dispatch their commands", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(QueuePage, {});
        s.send(populated).expectNone();

        s.send(QueuePageMessage.ClickedPlayNext({ from: 3, title: "Troisième" })).expectExact(
          MoveToNextInQueue,
        );
        expect(s.pending[0]?.command.args).toEqual({ from: 3 });
        s.resolve(MoveToNextInQueue, Component.noop);

        s.send(QueuePageMessage.ClickedPlay({ position: 2 })).expectExact(PlayFromQueue);
        expect(s.pending[0]?.command.args).toEqual({ position: 2 });
        s.resolve(PlayFromQueue, Component.noop);

        s.send(QueuePageMessage.ClickedRemove({ position: 2 })).expectExact(RemoveFromQueue);
        expect(s.pending[0]?.command.args).toEqual({ position: 2 });
        s.resolve(RemoveFromQueue, Component.noop);

        s.send(QueuePageMessage.ClickedClear()).expectExact(ClearQueue);
        s.resolve(ClearQueue, Component.noop);
      }),
    ),
  );
});
