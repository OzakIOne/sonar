import { checkSleepTimer } from "@sonar/web/testing";
import { Effect } from "effect";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  HtmlLocator,
  Locator,
  mountSonarApp,
  nth,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

const playerBar = Locator.className("player");
const trackTitle = Locator.inside(playerBar, Locator.className("player-title"));
const timerForm = HtmlLocator.role("form", { name: "Minuteur de sommeil" });
const minutesField = Locator.inside(timerForm, HtmlLocator.label("Durée en minutes"));
const timerStatus = Locator.inside(timerForm, HtmlLocator.role("status"));

let backend: SonarBackend;
let app: AppSession;

beforeEach(async () => {
  backend = await startSonarBackend();
  app = await mountSonarApp(backend, { url: "/login" });
  await app.signIn();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await app.dispose();
  await backend.dispose();
});

const startQueue = async () => {
  await app.goto("/library");
  const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
  await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
  await Effect.runPromise(app.play().click(firstPlay));
  await app.waitFor(() => {
    expect(app.audio.mediaSession.playbackState).toBe("playing");
  });
};

const openSettings = async () => {
  await app.goto("/settings");
  await app.waitFor(() => Effect.runPromise(app.play().expect(timerForm).toExist()));
};

const startTimed = async (minutes: string) => {
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(minutesField, minutes);
      yield* app.play().submit(minutesField);
    }),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(timerStatus)
        .toHaveText(/^Arrêt prévu/),
    ),
  );
};

test("la durée est validée au clavier et l'annulation survit au rechargement", async () => {
  await openSettings();
  await Effect.runPromise(app.play().expect(minutesField).toHaveAttribute("aria-invalid", "false"));
  await Effect.runPromise(
    app
      .play()
      .click(
        Locator.inside(timerForm, HtmlLocator.role("button", { name: "Arrêter en fin de piste" })),
      ),
  );
  for (const invalid of ["", "0", "-3", "1.5", "1e2", "99999999999999999999999"]) {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().type(minutesField, invalid);
        yield* app.play().submit(minutesField);
        yield* app.play().expect(minutesField).toHaveAttribute("aria-invalid", "true");
        yield* app
          .play()
          .expect(
            Locator.inside(timerForm, Locator.text("Saisis un nombre entier positif de minutes.")),
          )
          .toExist();
        yield* app.play().expect(timerStatus).toHaveText("Arrêt à la prochaine fin de piste.");
      }),
    );
  }

  await startTimed("13");
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().expect(minutesField).toHaveAttribute("aria-invalid", "false");
      yield* app.play().expect(minutesField).toHaveAttribute("aria-describedby", false);
    }),
  );

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(timerStatus)
        .toHaveText(/^Arrêt prévu/),
    ),
  );

  await Effect.runPromise(
    app
      .play()
      .click(
        Locator.inside(timerForm, HtmlLocator.role("button", { name: "Annuler le minuteur" })),
      ),
  );
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(timerStatus).toHaveText("Minuteur inactif.")),
  );

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(timerStatus).toHaveText("Minuteur inactif.")),
  );
});

test("une échéance réelle met en pause la lecture sans changer la file", async () => {
  let now = Date.UTC(2026, 11, 2, 20);
  vi.spyOn(Date, "now").mockImplementation(() => now);

  await startQueue();
  const title = Locator.textOf(app.play().root.get(trackTitle));
  await openSettings();
  await startTimed("1");

  now += 59_999;
  expect(checkSleepTimer()).toBe(false);
  expect(app.audio.mediaSession.playbackState).toBe("playing");

  now += 30_001;
  expect(checkSleepTimer()).toBe(true);
  await app.settle();
  expect(app.audio.mediaSession.playbackState).toBe("paused");
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().expect(timerStatus).toHaveText("Minuteur inactif.");
      yield* app.play().expect(trackTitle).toHaveText(title);
    }),
  );

  await Effect.runPromise(
    app
      .play()
      .click(nth(Locator.inside(playerBar, HtmlLocator.role("button", { name: /^Suivant/ })), 0)),
  );
  await app.waitFor(() => {
    expect(Locator.textOf(app.play().root.get(trackTitle))).not.toBe(title);
    expect(app.audio.mediaSession.playbackState).toBe("playing");
  });
});

test("une échéance dépassée au rechargement ne relance pas la lecture", async () => {
  let now = Date.UTC(2026, 11, 2, 20);
  vi.spyOn(Date, "now").mockImplementation(() => now);

  await startQueue();
  const title = Locator.textOf(app.play().root.get(trackTitle));
  await Effect.runPromise(
    app
      .play()
      .click(nth(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Pause" })), 0)),
  );
  await openSettings();
  await startTimed("1");

  now += 60_001;
  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(timerStatus).toHaveText("Minuteur inactif.");
        yield* app.play().expect(trackTitle).toHaveText(title);
        yield* app
          .play()
          .expect(nth(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Lire" })), 0))
          .toExist();
      }),
    ),
  );
  expect(app.audio.mediaSession.playbackState).not.toBe("playing");
});

test("la fin naturelle arrête une piste répétée mais pas un saut manuel", async () => {
  await startQueue();
  const first = Locator.textOf(app.play().root.get(trackTitle));
  const pause = nth(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Pause" })), 0);
  const playBtn = nth(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Lire" })), 0);
  const nextBtn = nth(
    Locator.inside(playerBar, HtmlLocator.role("button", { name: /^Suivant/ })),
    0,
  );

  await Effect.runPromise(app.play().click(pause));
  await openSettings();
  const trackEnd = Locator.inside(
    timerForm,
    HtmlLocator.role("button", { name: "Arrêter en fin de piste" }),
  );
  await Effect.runPromise(app.play().click(trackEnd));
  await Effect.runPromise(app.play().expect(trackEnd).toHaveAttribute("aria-pressed", "true"));

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(trackEnd).toHaveAttribute("aria-pressed", "true")),
  );

  await Effect.runPromise(app.play().click(nextBtn));
  await app.waitFor(() => {
    expect(Locator.textOf(app.play().root.get(trackTitle))).not.toBe(first);
    expect(app.audio.mediaSession.playbackState).toBe("playing");
  });
  const title = Locator.textOf(app.play().root.get(trackTitle));

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app
        .play()
        .click(
          Locator.inside(playerBar, HtmlLocator.role("button", { name: "Répétition désactivée" })),
        );
      yield* app
        .play()
        .click(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Répéter la file" })));
      yield* app.play().click(pause);
      yield* app.play().expect(trackEnd).toHaveAttribute("aria-pressed", "true");
      yield* app.play().click(playBtn);
    }),
  );

  app.audio.emitEnded();
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(timerStatus).toHaveText("Minuteur inactif.")),
  );
  expect(app.audio.mediaSession.playbackState).toBe("paused");
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().expect(trackTitle).toHaveText(title);
      yield* app
        .play()
        .expect(Locator.inside(playerBar, HtmlLocator.role("button", { name: "Répéter la piste" })))
        .toExist();
    }),
  );
});
