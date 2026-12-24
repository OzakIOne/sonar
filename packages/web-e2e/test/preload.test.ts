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

const preloadPanel = HtmlLocator.role("region", { name: "Précharger la suite" });
const tracksSlider = Locator.inside(preloadPanel, HtmlLocator.label("Pistes d'avance"));
const minutesSlider = Locator.inside(preloadPanel, HtmlLocator.label("Minutes d'avance"));
const playerBar = Locator.className("player");
const playerTitle = Locator.inside(playerBar, Locator.className("player-title"));

test("précharge deux pistes d'avance et passe à la suivante sans requête de flux", async () => {
  const downloads: Array<string> = [];
  app.jar.intercept(
    (url) => url.pathname.startsWith("/api/v1/download/"),
    async (request) => {
      downloads.push(new URL(request.url).pathname);
      return new Response(new Blob([new Uint8Array(16)], { type: "audio/flac" }));
    },
  );

  await app.goto("/settings");
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(tracksSlider).toHaveValue("3");
        yield* app.play().expect(minutesSlider).toHaveValue("5");
      }),
    ),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(minutesSlider, "0");
      yield* app.play().type(tracksSlider, "2");
      yield* app.play().expect(tracksSlider).toHaveValue("2");
      yield* app.play().expect(minutesSlider).toHaveValue("0");
    }),
  );

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(tracksSlider).toHaveValue("2");
        yield* app.play().expect(minutesSlider).toHaveValue("0");
      }),
    ),
  );

  await app.goto("/library");
  const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
  await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
  await Effect.runPromise(app.play().click(firstPlay));
  await app.waitFor(() => Effect.runPromise(app.play().expect(playerTitle).toExist()));
  const first = Locator.textOf(app.play().root.get(playerTitle));

  await app.waitFor(async () => {
    const bucket = await caches.open("sonar-preload-v1");
    expect((await bucket.keys()).length).toBe(2);
  });
  expect(downloads).toHaveLength(2);

  const streamsBefore = app.audio.streams.length;
  await Effect.runPromise(
    app
      .play()
      .click(nth(Locator.inside(playerBar, HtmlLocator.role("button", { name: /^Suivant/ })), 0)),
  );
  await app.waitFor(() => {
    expect(Locator.textOf(app.play().root.get(playerTitle))).not.toBe(first);
  });
  expect(app.audio.streams).toHaveLength(streamsBefore);
  expect(app.audio.active()?.src.startsWith("blob:")).toBe(true);
});
