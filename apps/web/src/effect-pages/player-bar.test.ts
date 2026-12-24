// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { Outlet, Route, Router } from "sigil/router";
import { Scene, role, text } from "sigil/test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { rootRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import {
  clearQueue,
  playQueue,
  player,
  seekTo,
  setRate,
  setVolume,
  setVolumeBoost,
} from "../lib/player.ts";
import { hasInteractiveFocus } from "../lib/shortcuts.ts";
import { toastsLayer } from "../lib/toast.ts";
import { PlayerBar } from "./player-bar.ts";

const testRouterLayer = Router.layer({
  root: rootRoute,
  pages: [Route.page(rootRoute, () => Outlet())],
});

const trackOne = {
  id: "t1",
  title: "Nuit Blanche",
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  durationMs: 200_000,
};

const trackTwo = {
  id: "t2",
  title: "Deuxième",
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists: [{ id: "ar2", name: "DollWog" }],
  durationMs: 180_000,
};

const trackThree = {
  id: "t3",
  title: "Troisième",
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  durationMs: 180_000,
};

beforeEach(() => {
  clearQueue();
  setRate(1);
  setVolumeBoost(false);
  setVolume(0.5);
});

afterEach(() => {
  clearQueue();
  setRate(1);
  setVolumeBoost(false);
  vi.unstubAllGlobals();
});

test("player bar: one panel is open at a time and escape closes it", async () => {
  playQueue({ tracks: [trackOne, trackTwo, trackThree], start: 0 });
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      yield* scene.click(role("button", { name: "Raccourcis" }));
      yield* scene.expect(role("dialog", { name: "Raccourcis" })).toBeVisible;
      expect(scene.root.querySelector('[data-via="pointer"]')).not.toBeNull();

      yield* scene.click(role("button", { name: /File d'attente/ }));
      yield* scene.expect(role("dialog", { name: "Raccourcis" })).toBeAbsent;
      yield* scene.expect(role("dialog", { name: "À suivre" })).toBeVisible;

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
        }),
      );
      yield* scene.expect(role("dialog", { name: "À suivre" })).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: keyboard shortcuts mark panels as keyboard-opened and ? shows help", async () => {
  playQueue({ tracks: [trackOne, trackTwo], start: 0 });
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true }),
          );
        }),
      );
      expect(scene.root.querySelector('[data-via="keyboard"]')).not.toBeNull();
      expect(scene.root.querySelector("dl")).not.toBeNull();
      expect(scene.root.querySelector("kbd")).not.toBeNull();
      yield* scene.expect(text("Ouvrir la palette de commandes")).toBeVisible;
      yield* scene.expect(text("Chercher dans la bibliothèque")).toBeVisible;
      yield* scene.expect(text("Aller à : Albums")).toBeVisible;

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
        }),
      );
      expect(scene.root.querySelector("dl")).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: desktop links open album and artist", async () => {
  playQueue({ tracks: [trackOne, trackTwo], start: 0 });
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      expect(scene.root.querySelector('a[href="/albums/a1"]')).not.toBeNull();
      expect(scene.root.querySelector('a[href="/artists/ar1"]')).not.toBeNull();
      expect(scene.root.querySelector(".player-position")).toBeNull();
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: queue panel removes a row and jumps to one", async () => {
  playQueue({ tracks: [trackOne, trackTwo, trackThree], start: 0 });
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      yield* scene.click(role("button", { name: /File d'attente/ }));
      yield* scene.click(role("button", { name: /Retirer Troisième/ }));
      expect(player.state().queue.map((item) => item.id)).toEqual(["t1", "t2"]);

      yield* scene.click(role("button", { name: "Lire Deuxième" }));
      expect(player.current()?.id).toBe("t2");
      yield* scene.expect(role("dialog", { name: "À suivre" })).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: queue panel keeps its list and scroll while the track plays", async () => {
  playQueue({ tracks: [trackOne, trackTwo, trackThree], start: 0 });
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });
      yield* scene.click(role("button", { name: /File d'attente/ }));
      const list = scene.root.querySelector(".player-panel-list");
      yield* scene.run(Effect.sync(() => seekTo(42)));
      yield* scene.run(Effect.sync(() => seekTo(43)));
      expect(player.state().position).toBe(43);
      expect(scene.root.querySelector(".player-panel-list")).toBe(list);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: the now playing sheet stays mounted while the track plays", async () => {
  playQueue({ tracks: [trackOne, trackTwo], start: 0 });
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });
      yield* scene.run(Effect.sync(() => seekTo(10)));
      const mini = scene.root.querySelector(".player-mini");
      yield* scene.run(Effect.sync(() => seekTo(11)));
      expect(scene.root.querySelector(".player-mini")).toBe(mini);
      yield* scene.click(role("button", { name: /Nuit Blanche/ }));
      const sheet = scene.root.querySelector(".player-sheet");
      expect(sheet).not.toBeNull();
      yield* scene.run(Effect.sync(() => seekTo(42)));
      yield* scene.run(Effect.sync(() => seekTo(43)));
      expect(scene.root.querySelector(".player-sheet")).toBe(sheet);
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: the rate menu offers presets and toggles elapsed/remaining", async () => {
  playQueue({ tracks: [trackOne], start: 0 });
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      yield* scene.click(role("button", { name: "Vitesse 1×" }));
      yield* scene.expect(role("dialog", { name: "Vitesse de lecture" })).toBeVisible;

      yield* scene.click(role("button", { name: "1,5×" }));
      expect(player.state().rate).toBe(1.5);
      yield* scene.expect(role("dialog", { name: "Vitesse de lecture" })).toBeAbsent;

      yield* scene.click(role("button", { name: "Temps restant" }));
      yield* scene.expect(role("button", { name: "Temps écoulé" })).toBeVisible;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: the rate menu fine-tunes with steps and the slider", async () => {
  playQueue({ tracks: [trackOne], start: 0 });
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      yield* scene.click(role("button", { name: "Vitesse 1×" }));
      yield* scene.click(role("button", { name: "Accélérer la lecture" }));
      expect(player.state().rate).toBe(1.05);
      yield* scene.click(role("button", { name: "Ralentir la lecture" }));
      yield* scene.click(role("button", { name: "Ralentir la lecture" }));
      expect(player.state().rate).toBe(0.95);

      const slider = scene.root.querySelector(".player-rate-range");
      expect(slider?.getAttribute("min")).toBe("0.5");
      expect(slider?.getAttribute("max")).toBe("2");
      expect(slider?.getAttribute("step")).toBe("0.05");

      yield* scene.run(
        Effect.sync(() => {
          if (!(slider instanceof HTMLInputElement)) throw new Error("no rate slider");
          slider.value = "1.2";
          slider.dispatchEvent(new InputEvent("input", { bubbles: true }));
        }),
      );
      expect(player.state().rate).toBe(1.2);
      yield* scene
        .expect(role("button", { name: "1,5×" }))
        .toHaveAttribute("aria-pressed", "false");

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
        }),
      );
      yield* scene.expect(role("dialog", { name: "Vitesse de lecture" })).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: ? opens shortcut help even with no current track", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "?", bubbles: true, cancelable: true }),
          );
        }),
      );
      yield* scene.expect(role("dialog", { name: "Raccourcis" })).toBeVisible;
      yield* scene.expect(text("Exécuter la règle")).toBeVisible;
      yield* scene.expect(text(/Déplacer le morceau dans la file/)).toBeVisible;

      yield* scene.run(
        Effect.sync(() => {
          document.dispatchEvent(
            new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
          );
        }),
      );
      yield* scene.expect(role("dialog", { name: "Raccourcis" })).toBeAbsent;
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: volume slider extends to 200% only when volume boost is enabled", async () => {
  playQueue({ tracks: [trackOne], start: 0 });
  setVolume(0.8);
  await Effect.runPromise(
    Effect.gen(function* () {
      const scene = yield* Scene.make(PlayerBar({}), {
        layers: [QueryClient.layer, toastsLayer, testRouterLayer],
      });

      const volumeSlider = scene.root.querySelector(".player-volume");
      expect(volumeSlider?.getAttribute("max")).toBe("1");
      expect(volumeSlider?.getAttribute("aria-valuetext")).toBe("Volume 80 %");

      yield* scene.run(
        Effect.sync(() => {
          setVolumeBoost(true);
          setVolume(1.5);
        }),
      );
      expect(volumeSlider?.getAttribute("max")).toBe("2");
      expect(volumeSlider?.getAttribute("aria-valuetext")).toBe("Volume 150 %");
    }).pipe(Effect.scoped, Effect.provide(TestClock.layer())),
  );
});

test("player bar: a failed change keeps the last confirmed favorite", async () => {
  playQueue({ tracks: [trackOne], start: 0 });
  vi.spyOn(api.library, "track").mockResolvedValue({
    ...trackOne,
    trackNo: 1,
    discNo: null,
    addedAt: "",
    releaseDate: null,
    isrc: null,
    mbid: null,
    path: "/x",
    format: "flac",
    bitRate: null,
    sampleRate: null,
    channels: null,
    sizeBytes: 1,
    explicit: false,
    favorite: false,
    playCount: 0,
    lastPlayedAt: null,
    tags: [],
  });
  vi.spyOn(api.library, "setFavorite")
    .mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce(new Error("offline"));

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(PlayerBar({ userId: "u1" }), {
          layers: [QueryClient.layer, toastsLayer, testRouterLayer],
        });
        const heart = role("button", { name: "Favori" });
        yield* scene.expect(heart).toHaveAttribute("aria-pressed", "false");
        yield* scene.click(heart);
        yield* scene.expect(heart).toHaveAttribute("aria-pressed", "true");
        yield* scene.click(heart);
        yield* scene.expect(heart).toHaveAttribute("aria-pressed", "true");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("player bar: hasInteractiveFocus detects interactive elements", () => {
  const focus = (tagName: string, roleAttr: string | null = null) => {
    vi.stubGlobal("document", {
      activeElement: {
        tagName,
        getAttribute: (name: string) => (name === "role" ? roleAttr : null),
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
});
