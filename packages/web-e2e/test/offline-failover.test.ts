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
const playerBar = Locator.className("player");
const playerTitle = Locator.inside(playerBar, Locator.className("player-title"));
const banner = Locator.className("player-offline-banner");

test("hors ligne sans copie locale : bannière, boucle sur la piste courante, reprise au retour du réseau", async () => {
  await app.goto("/settings");
  await app.waitFor(() => Effect.runPromise(app.play().expect(preloadPanel).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app
        .play()
        .type(Locator.inside(preloadPanel, HtmlLocator.label("Pistes d'avance")), "0");
      yield* app
        .play()
        .type(Locator.inside(preloadPanel, HtmlLocator.label("Minutes d'avance")), "0");
      yield* app
        .play()
        .expect(Locator.inside(preloadPanel, HtmlLocator.role("status")))
        .toHaveText("Désactivé (0)");
    }),
  );

  await app.goto("/library");
  const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
  await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
  await Effect.runPromise(app.play().click(firstPlay));
  await app.waitFor(() => Effect.runPromise(app.play().expect(playerTitle).toExist()));
  const titleAtCutoff = Locator.textOf(app.play().root.get(playerTitle));

  app.audio.active()?.dispatch("error");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(banner)
        .toHaveText(/^Hors ligne — piste absente du cache local\./),
    ),
  );
  expect(Locator.textOf(app.play().root.get(playerTitle))).toBe(titleAtCutoff);

  app.audio.emitEnded();
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(banner)
        .toHaveText("Hors ligne — lecture en boucle en attendant le réseau."),
    ),
  );
  expect(Locator.textOf(app.play().root.get(playerTitle))).toBe(titleAtCutoff);

  app.audio.active()?.dispatch("progress");
  await app.waitFor(() => Effect.runPromise(app.play().expect(banner).toBeAbsent()));
});
