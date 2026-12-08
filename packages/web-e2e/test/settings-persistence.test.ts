import { Effect } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  makeMemoryStorage,
  mountSonarApp,
  nth,
  startSonarBackend,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;

beforeEach(async () => {
  backend = await startSonarBackend();
});

afterEach(async () => {
  await backend.dispose();
});

const eqPanel = HtmlLocator.role("region", { name: "Égaliseur" });
const normPanel = HtmlLocator.role("region", { name: "Normalisation du volume (EBU R128)" });
const transitionsPanel = HtmlLocator.role("region", { name: "Transitions entre pistes" });
const boostPanel = HtmlLocator.role("region", { name: "Amplification du volume" });
const volumeSlider = Locator.inside(Locator.className("player"), HtmlLocator.label("Volume"));

test("les réglages audio survivent à un rechargement réel et mettent à jour le lecteur", async () => {
  const app = await mountSonarApp(backend, { url: "/login" });
  try {
    await app.signIn();
    await app.goto("/library");
    const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
    await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
    await Effect.runPromise(app.play().click(firstPlay));
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(volumeSlider).toHaveAttribute("max", "1")),
    );

    await app.goto("/settings");
    await app.waitFor(() =>
      Effect.runPromise(
        app
          .play()
          .expect(Locator.inside(eqPanel, HtmlLocator.role("status")))
          .toHaveText("Désactivé."),
      ),
    );

    const band32 = Locator.inside(eqPanel, HtmlLocator.label("Bande 32 Hz"));
    const preset = Locator.inside(eqPanel, HtmlLocator.label("Préréglage"));
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .click(Locator.inside(eqPanel, HtmlLocator.role("button", { name: "Activer" })));
        yield* app.play().change(preset, "bass");
        yield* app.play().type(band32, "8");
        yield* app.play().expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : +8 dB");

        yield* app
          .play()
          .click(Locator.inside(normPanel, HtmlLocator.role("switch", { name: "Activer" })));
        yield* app
          .play()
          .expect(Locator.inside(normPanel, HtmlLocator.role("status")))
          .toHaveText("Activée (cible -14 LUFS).");

        yield* app
          .play()
          .click(
            Locator.inside(transitionsPanel, HtmlLocator.role("button", { name: "Désactiver" })),
          );
        const crossfade = Locator.inside(
          transitionsPanel,
          HtmlLocator.label("Fondu enchaîné (crossfade)"),
        );
        yield* app.play().type(crossfade, "5");
        yield* app.play().expect(crossfade).toHaveAttribute("aria-valuetext", "5 s");

        yield* app
          .play()
          .click(Locator.inside(boostPanel, HtmlLocator.role("switch", { name: "Activer" })));
        yield* app.play().expect(volumeSlider).toHaveAttribute("max", "2");
        yield* app.play().type(volumeSlider, "1.5");
        yield* app.play().expect(volumeSlider).toHaveAttribute("aria-valuetext", "Volume 150 %");
      }),
    );

    await app.reload();
    await app.waitFor(() =>
      Effect.runPromise(
        app
          .play()
          .expect(Locator.inside(eqPanel, HtmlLocator.role("status")))
          .toHaveText("Activé."),
      ),
    );

    const crossfade = Locator.inside(
      transitionsPanel,
      HtmlLocator.label("Fondu enchaîné (crossfade)"),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(band32).toHaveAttribute("aria-valuetext", "32 Hz : +8 dB");
        yield* app.play().expect(preset).toHaveValue("custom");
        yield* app
          .play()
          .expect(Locator.inside(normPanel, HtmlLocator.role("status")))
          .toHaveText("Activée (cible -14 LUFS).");
        yield* app
          .play()
          .expect(Locator.inside(transitionsPanel, HtmlLocator.role("status")))
          .toHaveText("Enchaînement sans coupure désactivé.");
        yield* app.play().expect(crossfade).toHaveAttribute("aria-valuetext", "5 s");
        yield* app
          .play()
          .expect(Locator.inside(boostPanel, HtmlLocator.role("status")))
          .toHaveText("Activée (plafond à 200 %).");
        yield* app.play().expect(volumeSlider).toHaveAttribute("max", "2");
        yield* app.play().expect(volumeSlider).toHaveAttribute("aria-valuetext", "Volume 150 %");

        yield* app
          .play()
          .click(Locator.inside(boostPanel, HtmlLocator.role("switch", { name: "Désactiver" })));
        yield* app.play().expect(volumeSlider).toHaveAttribute("max", "1");
        yield* app.play().expect(volumeSlider).toHaveAttribute("aria-valuetext", "Volume 100 %");
      }),
    );
  } finally {
    await app.dispose();
  }
});

test("un refus de quota localStorage laisse les réglages fonctionnels sans erreur", async () => {
  const storage = makeMemoryStorage();
  storage.failSet = true;
  const app = await mountSonarApp(backend, { url: "/login", storage });
  try {
    await app.signIn();
    await app.goto("/settings");
    const status = Locator.inside(normPanel, HtmlLocator.role("status"));
    await app.waitFor(() => Effect.runPromise(app.play().expect(status).toHaveText("Désactivée.")));
    await Effect.runPromise(
      app.play().click(Locator.inside(normPanel, HtmlLocator.role("switch", { name: "Activer" }))),
    );
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(status).toHaveText("Activée (cible -14 LUFS).")),
    );
  } finally {
    await app.dispose();
  }
});
