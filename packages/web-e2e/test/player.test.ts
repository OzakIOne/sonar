import { Effect } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  mountSonarApp,
  nth,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;
let app: AppSession;

beforeEach(async () => {
  backend = await startSonarBackend();
  app = await mountSonarApp(backend, { url: "/login" });
  await app.signIn();
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

const positionSeconds = (): number => {
  const label = Locator.textOf(app.play().root.get(nth(Locator.className("player-time"), 0)));
  const [minutes, seconds] = label.split(":").map(Number);
  return (minutes ?? 0) * 60 + (seconds ?? 0);
};

test(
  "la barre de lecture pilote piste, modes, volume, position et panneaux",
  { timeout: 15_000 },
  async () => {
    await app.goto("/library");
    const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
    await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
    await Effect.runPromise(app.play().click(firstPlay));

    const playerBar = Locator.className("player");
    const titleNode = Locator.inside(playerBar, Locator.className("player-title"));
    await app.waitFor(() => Effect.runPromise(app.play().expect(titleNode).toExist()));
    const first = Locator.textOf(app.play().root.get(titleNode));
    expect(app.audio.mediaSession.playbackState).toBe("playing");

    const nextBtn = nth(
      Locator.inside(playerBar, HtmlLocator.role("button", { name: /^Suivant/ })),
      0,
    );
    const prevBtn = nth(
      Locator.inside(playerBar, HtmlLocator.role("button", { name: /^Précédent/ })),
      0,
    );
    await Effect.runPromise(app.play().click(nextBtn));
    await app.waitFor(() => {
      expect(Locator.textOf(app.play().root.get(titleNode))).not.toBe(first);
    });
    await Effect.runPromise(app.play().click(prevBtn));
    await app.waitFor(() => Effect.runPromise(app.play().expect(titleNode).toHaveText(first)));

    const shuffle = Locator.inside(
      playerBar,
      HtmlLocator.role("button", { name: "Lecture aléatoire" }),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(shuffle).toHaveAttribute("aria-pressed", "false");
        yield* app.play().click(shuffle);
        yield* app.play().expect(shuffle).toHaveAttribute("aria-pressed", "true");
        yield* app.play().click(shuffle);
        yield* app.play().expect(shuffle).toHaveAttribute("aria-pressed", "false");
      }),
    );

    const repeatOff = Locator.inside(
      playerBar,
      HtmlLocator.role("button", { name: "Répétition désactivée" }),
    );
    const repeatAll = Locator.inside(
      playerBar,
      HtmlLocator.role("button", { name: "Répéter la file" }),
    );
    const repeatOne = Locator.inside(
      playerBar,
      HtmlLocator.role("button", { name: "Répéter la piste" }),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(repeatOff).toHaveAttribute("aria-pressed", "false");
        yield* app.play().click(repeatOff);
        yield* app.play().expect(repeatAll).toHaveAttribute("aria-pressed", "true");
        yield* app.play().click(repeatAll);
        yield* app.play().expect(repeatOne).toExist();
        yield* app
          .play()
          .expect(Locator.inside(playerBar, Locator.className("player-badge")))
          .toHaveText("1");
        yield* app.play().click(repeatOne);
        yield* app.play().expect(repeatOff).toHaveAttribute("aria-pressed", "false");
      }),
    );

    await Effect.runPromise(
      app
        .play()
        .click(nth(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Pause" })), 0)),
    );
    expect(app.audio.mediaSession.playbackState).toBe("paused");

    const seek = Locator.inside(playerBar, HtmlLocator.label("Position de lecture"));
    const seekMax = Number(app.play().root.get(seek).attrs?.["max"] ?? "0");
    expect(seekMax).toBeGreaterThan(1);
    await Effect.runPromise(app.play().change(seek, String(seekMax)));
    await app.waitFor(() => {
      expect(positionSeconds()).toBe(seekMax);
    });
    await Effect.runPromise(app.play().change(seek, "0"));
    await app.waitFor(() => {
      expect(positionSeconds()).toBe(0);
    });

    const volume = Locator.inside(playerBar, HtmlLocator.label("Volume"));
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().type(volume, "0");
        yield* app.play().expect(volume).toHaveValue("0");
        yield* app
          .play()
          .click(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Couper le son" })));
        yield* app
          .play()
          .expect(
            Locator.inside(playerBar, HtmlLocator.role("button", { name: "Rétablir le son" })),
          )
          .toHaveAttribute("aria-pressed", "true");
        yield* app
          .play()
          .click(
            Locator.inside(playerBar, HtmlLocator.role("button", { name: "Rétablir le son" })),
          );
        yield* app
          .play()
          .expect(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Couper le son" })))
          .toHaveAttribute("aria-pressed", "false");
      }),
    );

    await Effect.runPromise(
      app
        .play()
        .click(
          Locator.inside(playerBar, HtmlLocator.role("button", { name: "Avancer de 10 secondes" })),
        ),
    );
    await app.waitFor(() => {
      expect(positionSeconds()).toBeGreaterThan(0);
    });
    const skipped = positionSeconds();
    await Effect.runPromise(
      app
        .play()
        .click(
          Locator.inside(playerBar, HtmlLocator.role("button", { name: "Reculer de 10 secondes" })),
        ),
    );
    await app.waitFor(() => {
      expect(positionSeconds()).toBeLessThan(skipped);
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(Locator.inside(playerBar, Locator.className("player-seek-buffer")))
          .toExist();
        yield* app
          .play()
          .expect(volume)
          .toHaveAttribute("aria-valuetext", /\d+\s*%$/);
      }),
    );

    const queueToggle = Locator.inside(
      playerBar,
      HtmlLocator.role("button", { name: /File d'attente/ }),
    );
    const queuePanel = Locator.inside(playerBar, Locator.className("player-panel--queue"));
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(queueToggle).toHaveAttribute("aria-expanded", "false");
        yield* app.play().click(queueToggle);
        yield* app.play().expect(queueToggle).toHaveAttribute("aria-expanded", "true");
        yield* app.play().expect(queuePanel).toExist();
      }),
    );

    const firstAhead = nth(Locator.inside(queuePanel, Locator.className("player-panel-row")), 0);
    const aheadTitle = Locator.textOf(
      app
        .play()
        .root.get(
          Locator.inside(
            Locator.inside(firstAhead, Locator.className("player-panel-title")),
            Locator.tag("span"),
          ),
        ),
    );
    await Effect.runPromise(
      app.play().click(nth(Locator.inside(firstAhead, HtmlLocator.role("button")), 0)),
    );
    await app.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* app.play().expect(titleNode).toHaveText(aheadTitle);
          yield* app.play().expect(queuePanel).toBeAbsent();
        }),
      ),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().click(queueToggle);
        yield* app.play().expect(queuePanel).toExist();
        yield* app.play().press("Escape");
        yield* app.play().expect(queuePanel).toBeAbsent();
      }),
    );

    const helpPanel = Locator.inside(playerBar, Locator.className("player-panel--help"));
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .click(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Raccourcis" })));
        yield* app.play().expect(helpPanel).toExist();
        yield* app.play().press("Escape");
        yield* app.play().expect(helpPanel).toBeAbsent();
      }),
    );

    await app.goto("/queue");
    const rows = Locator.inside(Locator.className("queue-list"), Locator.className("queue-row"));
    await app.waitFor(() => {
      expect(app.play().root.all(rows).length).toBeGreaterThanOrEqual(2);
    });
    const secondRowTitle = Locator.textOf(
      app.play().root.get(Locator.inside(nth(rows, 1), Locator.className("queue-row-title"))),
    );
    await Effect.runPromise(
      app
        .play()
        .click(
          Locator.inside(
            nth(rows, 1),
            HtmlLocator.role("button", { name: `Lire ${secondRowTitle}` }),
          ),
        ),
    );
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(titleNode).toHaveText(secondRowTitle)),
    );
  },
);
