import { Component } from "@effect/ui";
import { HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { afterEach, expect, test, vi } from "vitest";
import { hasInteractiveFocus } from "../lib/shortcuts.ts";
import {
  CyclePlaybackRate,
  JumpToQueuePosition,
  PlayerBar,
  PlayerBarMessage,
  RemoveQueuePosition,
  RetryStream,
  SeekBySeconds,
  SeekToPosition,
} from "./player-bar.ts";

const reading = (overrides: Partial<Parameters<typeof PlayerBarMessage.ReadPlayer>[0]> = {}) =>
  PlayerBarMessage.ReadPlayer({
    track: {
      trackId: "t1",
      title: "Nuit Blanche",
      artists: [{ id: "ar1", name: "QB9" }],
      albumId: "a1",
      albumTitle: "NB",
      coverId: null,
      durationMs: 200_000,
    },
    playing: true,
    status: "ready",
    position: 20,
    buffered: 60,
    volume: 0.5,
    volumeBoost: false,
    muted: false,
    rate: 1,
    shuffle: false,
    repeat: "off",
    upNext: [
      {
        position: 1,
        trackId: "t2",
        title: "Deuxième",
        artists: "DollWog",
        durationMs: 180_000,
      },
    ],
    queueLength: 3,
    currentIndex: 1,
    queueRemainingMs: 360_000,
    nextTitle: "Deuxième",
    ...overrides,
  });

test("player bar: a read keeps the panels open and the preview survives the playback ticks", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading()).expectNone();
        s.send(PlayerBarMessage.ClickedQueue()).expectNone();
        s.send(PlayerBarMessage.StartedScrub({ seconds: 120 })).expectNone();
        expect(s.model.queueOpen).toBe(true);
        expect(s.model.scrub).toBe(120);

        s.send(reading({ position: 21 })).expectNone();
        expect(s.model.position).toBe(21);
        expect(s.model.queueOpen).toBe(true);
        expect(s.model.scrub).toBe(120);

        s.send(
          reading({
            track: {
              trackId: "t9",
              title: "Autre",
              artists: [{ id: "ar2", name: "Étienne" }],
              albumId: null,
              albumTitle: null,
              coverId: null,
              durationMs: 180_000,
            },
          }),
        ).expectNone();
        expect(s.model.scrub).toBeNull();
      }),
    ),
  );
});

test("player bar: one panel is open at a time and escape closes it", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading()).expectNone();
        s.send(PlayerBarMessage.ClickedHelp()).expectNone();
        expect(s.model.helpOpen).toBe(true);
        expect(s.model.queueOpen).toBe(false);
        expect(s.model.panelVia).toBe("pointer");

        s.send(PlayerBarMessage.ClickedQueue()).expectNone();
        expect(s.model.queueOpen).toBe(true);
        expect(s.model.helpOpen).toBe(false);
        expect(s.model.panelVia).toBe("pointer");

        s.send(PlayerBarMessage.PressedShortcut({ key: "escape" })).expectNone();
        expect(s.model.queueOpen).toBe(false);
      }),
    ),
  );
});

test("player bar: keyboard shortcuts mark panels as keyboard-opened and escape is ignored when closed", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PlayerBar, {});
        s.subscription("player", reading());
        s.fireDocument("keydown", { key: "Escape" }).expectIgnored();

        s.fireDocument("keydown", { key: "?" }).expectDefaultPrevented();
        s.expect(Locator.attr("data-via", "keyboard")).toExist();
        s.expect(Locator.tag("dl")).toExist();
        s.expect(Locator.tag("kbd")).toExist();
        s.expect(Locator.text("Ouvrir la palette de commandes")).toExist();
        s.expect(Locator.text("Chercher dans la bibliothèque")).toExist();
        s.expect(Locator.text("Aller à : Albums")).toExist();

        s.fireDocument("keydown", { key: "Escape" }).expectDefaultPrevented();
        s.expect(Locator.tag("dl")).toHaveCount(0);
        s.fireDocument("keydown", { key: "?", modal: true }).expectIgnored();
      }),
    ),
  );
});

test("player bar: desktop links open album and artist and mobile sheet toggles cleanly", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(PlayerBar, {});
        scene.subscription("player", reading());
        scene.expect(Locator.attr("href", "/albums/a1")).toExist();
        scene.expect(Locator.attr("href", "/artists/ar1")).toExist();
        scene.expect(Locator.attr("class", "player-position")).toHaveCount(0);

        const story = yield* Story.make(PlayerBar, {});
        story.send(reading()).expectNone();
        story.send(PlayerBarMessage.ClickedQueue()).expectNone();
        expect(story.model.queueOpen).toBe(true);
        story.send(PlayerBarMessage.RequestedOpenSheet()).expectNone();
        expect(story.model.sheetOpen).toBe(true);
        expect(story.model.queueOpen).toBe(false);

        story.send(PlayerBarMessage.RequestedCloseSheet()).expectNone();
        expect(story.model.sheetOpen).toBe(false);

        story.send(PlayerBarMessage.RequestedOpenSheet()).expectNone();
        story.send(reading({ track: null })).expectNone();
        expect(story.model.sheetOpen).toBe(false);
      }),
    ),
  );
});

test("player bar: scrubbing previews, then commits a seek", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading()).expectNone();
        s.send(PlayerBarMessage.StartedScrub({ seconds: 95 })).expectNone();
        expect(s.model.scrub).toBe(95);
        expect(s.pending).toHaveLength(0);

        s.send(PlayerBarMessage.CommittedScrub({ seconds: 95 })).expectExact(SeekToPosition);
        expect(s.pending[0]?.command.args).toEqual({ seconds: 95 });
        s.resolve(SeekToPosition, Component.noop);
        expect(s.model.scrub).toBeNull();
      }),
    ),
  );
});

test("player bar: the skip buttons seek ten seconds either way", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading()).expectNone();

        s.send(PlayerBarMessage.SeekedBackward()).expectExact(SeekBySeconds);
        expect(s.pending[0]?.command.args).toEqual({ delta: -10 });
        s.resolve(SeekBySeconds, Component.noop);

        s.send(PlayerBarMessage.SeekedForward()).expectExact(SeekBySeconds);
        expect(s.pending[0]?.command.args).toEqual({ delta: 10 });
        s.resolve(SeekBySeconds, Component.noop);
      }),
    ),
  );
});

test("player bar: the queue panel removes a row and jumps to one", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading()).expectNone();
        s.send(PlayerBarMessage.ClickedQueue()).expectNone();

        s.send(PlayerBarMessage.RemovedFromQueue({ position: 2 })).expectExact(RemoveQueuePosition);
        expect(s.pending[0]?.command.args).toEqual({ position: 2 });
        s.resolve(RemoveQueuePosition, Component.noop);
        expect(s.model.queueOpen).toBe(true);

        s.send(PlayerBarMessage.JumpedTo({ position: 1 })).expectExact(JumpToQueuePosition);
        expect(s.pending[0]?.command.args).toEqual({ position: 1 });
        s.resolve(JumpToQueuePosition, Component.noop);
        expect(s.model.queueOpen).toBe(false);
      }),
    ),
  );
});

test("player bar: an error state offers a retry and it runs the command", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading({ status: "error", playing: false })).expectNone();
        expect(s.model.status).toBe("error");
        s.send(PlayerBarMessage.ClickedRetry()).expectExact(RetryStream);
        s.resolve(RetryStream, Component.noop);
      }),
    ),
  );
});

test("player bar: the rate button cycles the playback speed", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading()).expectNone();
        s.send(reading({ rate: 1.5 })).expectNone();
        expect(s.model.rate).toBe(1.5);
        s.send(PlayerBarMessage.ClickedRate()).expectExact(CyclePlaybackRate);
        s.resolve(CyclePlaybackRate, Component.noop);
      }),
    ),
  );
});

test("player bar: the duration toggles between elapsed and remaining", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading()).expectNone();
        expect(s.model.showRemaining).toBe(false);
        s.send(PlayerBarMessage.ClickedDuration()).expectNone();
        expect(s.model.showRemaining).toBe(true);
        s.send(PlayerBarMessage.ClickedDuration()).expectNone();
        expect(s.model.showRemaining).toBe(false);
      }),
    ),
  );
});

test("player bar: a read carries the queue position and the next title", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading({ currentIndex: 2, queueLength: 9, nextTitle: "Troisième" })).expectNone();
        expect(s.model.currentIndex).toBe(2);
        expect(s.model.queueLength).toBe(9);
        expect(s.model.nextTitle).toBe("Troisième");
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test("player bar: ? opens shortcut help even with no current track and F is ignored", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PlayerBar, {});
        s.subscription("player", reading({ track: null, playing: false }));

        s.fireDocument("keydown", { key: "f" }).expectIgnored();
        s.fireDocument("keydown", { key: "?" }).expectDefaultPrevented();
        s.expect(Locator.attr("role", "dialog")).toExist();
        s.expect(Locator.text("Exécuter la règle")).toExist();
        s.expect(Locator.text("Déplacer le morceau dans la file")).toExist();

        s.fireDocument("keydown", { key: "Escape" }).expectDefaultPrevented();
        s.expect(Locator.attr("role", "dialog")).toHaveCount(0);
      }),
    ),
  );
});

test("player bar: Space is ignored when an interactive element has focus", async () => {
  const focus = (tagName: string, role: string | null = null) => {
    vi.stubGlobal("document", {
      activeElement: {
        tagName,
        getAttribute: (name: string) => (name === "role" ? role : null),
      },
      querySelector: () => null,
    });
  };

  focus("BUTTON");
  expect(hasInteractiveFocus()).toBe(true);
  focus("SUMMARY");
  expect(hasInteractiveFocus()).toBe(true);
  focus("DIV", "button");
  expect(hasInteractiveFocus()).toBe(true);
  focus("DIV", "menuitem");
  expect(hasInteractiveFocus()).toBe(true);
  focus("DIV", null);
  expect(hasInteractiveFocus()).toBe(false);

  focus("BUTTON");
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PlayerBar, {});
        s.subscription("player", reading());
        s.fireDocument("keydown", { key: " " }).expectIgnored();
      }),
    ),
  );
});

test("player bar: volume slider extends to 200% only when volume boost is enabled", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(PlayerBar, {});
        s.subscription("player", reading({ volume: 0.8, volumeBoost: false }));
        s.expect(Locator.attr("max", "1")).toExist();
        s.expect(Locator.attr("aria-valuetext", "Volume 80 %")).toExist();

        s.subscription("player", reading({ volume: 1.5, volumeBoost: true }));
        s.expect(Locator.attr("max", "2")).toExist();
        s.expect(Locator.attr("aria-valuetext", "Volume 150 %")).toExist();
      }),
    ),
  );
});

test("player bar: the picker keeps the track chosen at opening and closes when playback stops", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlayerBar, {});
        s.send(reading({ track: null })).expectNone();
        s.send(PlayerBarMessage.ClickedAddToPlaylist()).expectNone();
        expect(s.model.playlistPicker).toBeNull();

        s.send(reading()).expectNone();
        s.send(PlayerBarMessage.ClickedAddToPlaylist()).expectNone();
        expect(s.model.playlistPicker).toEqual({ trackId: "t1", title: "Nuit Blanche" });

        s.send(
          reading({
            track: {
              trackId: "t2",
              title: "Deuxième",
              artists: [],
              albumId: null,
              albumTitle: null,
              coverId: null,
              durationMs: 1000,
            },
          }),
        ).expectNone();
        expect(s.model.playlistPicker).toEqual({ trackId: "t1", title: "Nuit Blanche" });

        s.send(reading({ track: null })).expectNone();
        expect(s.model.playlistPicker).toBeNull();
        s.send(reading()).expectNone();
        expect(s.model.playlistPicker).toBeNull();

        s.send(PlayerBarMessage.ClickedAddToPlaylist()).expectNone();
        s.send(PlayerBarMessage.ClosedPlaylistPicker()).expectNone();
        expect(s.model.playlistPicker).toBeNull();
      }),
    ),
  );
});
