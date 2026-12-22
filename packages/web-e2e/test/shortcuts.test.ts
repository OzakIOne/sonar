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

const playerBar = Locator.className("player");
const shortcutsSection = HtmlLocator.role("region", { name: "Raccourcis du lecteur" });
const captureBox = Locator.inside(shortcutsSection, HtmlLocator.role("textbox"));
const editButton = (action: string) =>
  Locator.inside(
    shortcutsSection,
    HtmlLocator.role("button", { name: `Modifier le raccourci : ${action}` }),
  );
const muteAction = "Couper ou rétablir le son";
const shuffleAction = "Lecture aléatoire";
const muteButton = Locator.inside(
  playerBar,
  HtmlLocator.role("button", { name: /^(Couper|Rétablir) le son$/ }),
);
const shuffleButton = Locator.inside(
  playerBar,
  HtmlLocator.role("button", { name: shuffleAction }),
);

const pressGlobal = (
  app: AppSession,
  key: string,
  details: { readonly alt?: boolean; readonly ctrl?: boolean; readonly shift?: boolean } = {},
) =>
  Effect.runPromise(
    app.play().press(key, {
      alt: details.alt ?? false,
      ctrl: details.ctrl ?? false,
      shift: details.shift ?? false,
    }),
  );

const startCapture = async (app: AppSession, action: string) => {
  await Effect.runPromise(app.play().click(editButton(action)));
  await app.waitFor(() =>
    Effect.runPromise(
      app.play().expect(captureBox).toHaveAccessibleName(`Nouveau raccourci : ${action}`),
    ),
  );
  await Effect.runPromise(app.play().focus(captureBox));
};

const assign = async (
  app: AppSession,
  options: { readonly action: string; readonly key: string; readonly alt?: boolean },
) => {
  await startCapture(app, options.action);
  await Effect.runPromise(
    app.play().keydown(captureBox, options.key, { alt: options.alt ?? false }),
  );
  await app.waitFor(() => Effect.runPromise(app.play().expect(captureBox).toBeAbsent()));
};

const expectMuted = (app: AppSession, muted: boolean) =>
  Effect.runPromise(app.play().expect(muteButton).toHaveAttribute("aria-pressed", String(muted)));

let backend: SonarBackend;
let app: AppSession;

beforeEach(async () => {
  backend = await startSonarBackend();
  app = await mountSonarApp(backend, { url: "/login" });
  await app.signIn();
  await app.goto("/library");
  const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
  await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
  await Effect.runPromise(app.play().click(firstPlay));
  await app.waitFor(() => Effect.runPromise(app.play().expect(playerBar).toExist()));

  await pressGlobal(app, "g");
  await pressGlobal(app, "s");
  await app.waitFor(() => Effect.runPromise(app.play().expect(shortcutsSection).toExist()));
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

test("la touche active, l'aide et le contrôle changent ensemble et survivent au rechargement", async () => {
  await Effect.runPromise(app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", "M"));
  await assign(app, { action: muteAction, key: "x" });
  await Effect.runPromise(app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", "X"));

  await pressGlobal(app, "m");
  await Effect.runPromise(app.play().expectIgnored());
  await expectMuted(app, false);
  await pressGlobal(app, "x");
  await expectMuted(app, true);

  await pressGlobal(app, "?");
  const help = Locator.inside(playerBar, HtmlLocator.role("dialog", { name: "Raccourcis" }));
  await app.waitFor(() => Effect.runPromise(app.play().expect(help).toExist()));
  const muteHelpRow = Locator.make("mute shortcut row", (root) =>
    Locator.inside(help, Locator.className("shortcut-row"))
      .all(root)
      .filter((node) => Locator.textOf(node).includes(muteAction)),
  );
  await Effect.runPromise(
    app
      .play()
      .expect(Locator.inside(muteHelpRow, Locator.tag("kbd")))
      .toHaveText("X"),
  );
  await pressGlobal(app, "Escape");
  await app.waitFor(() => Effect.runPromise(app.play().expect(help).toBeAbsent()));

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", "X")),
  );
  await pressGlobal(app, "x");
  await expectMuted(app, false);

  await Effect.runPromise(
    app
      .play()
      .click(
        Locator.inside(
          shortcutsSection,
          HtmlLocator.role("switch", { name: `Désactiver le raccourci : ${muteAction}` }),
        ),
      ),
  );
  await Effect.runPromise(
    app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", false),
  );
  await pressGlobal(app, "x");
  await Effect.runPromise(app.play().expectIgnored());
  await expectMuted(app, false);
  await Effect.runPromise(app.play().click(muteButton));
  await expectMuted(app, true);

  await pressGlobal(app, "?");
  await app.waitFor(() => Effect.runPromise(app.play().expect(help).toExist()));
  await Effect.runPromise(app.play().expect(muteHelpRow).toBeAbsent());
  await pressGlobal(app, "Escape");
  await app.waitFor(() => Effect.runPromise(app.play().expect(help).toBeAbsent()));

  await Effect.runPromise(
    app
      .play()
      .click(
        Locator.inside(
          shortcutsSection,
          HtmlLocator.role("switch", { name: `Activer le raccourci : ${muteAction}` }),
        ),
      ),
  );
  await Effect.runPromise(app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", "M"));

  const nextButton = nth(
    Locator.inside(playerBar, HtmlLocator.role("button", { name: /^Suivant/ })),
    0,
  );
  await assign(app, { action: "Piste suivante", key: "n" });
  await Effect.runPromise(app.play().expect(nextButton).toHaveAttribute("aria-keyshortcuts", "N"));
  await Effect.runPromise(
    app
      .play()
      .click(
        Locator.inside(
          shortcutsSection,
          HtmlLocator.role("button", { name: "Rétablir les valeurs par défaut" }),
        ),
      ),
  );
  await Effect.runPromise(app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", "M"));
  await Effect.runPromise(
    app.play().expect(nextButton).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowRight"),
  );
  const titleBefore = Locator.textOf(app.play().root.get(Locator.className("player-title")));
  await pressGlobal(app, "ArrowRight", { alt: true });
  await app.waitFor(() => {
    expect(Locator.textOf(app.play().root.get(Locator.className("player-title")))).not.toBe(
      titleBefore,
    );
  });

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(nextButton).toHaveAttribute("aria-keyshortcuts", "Alt+ArrowRight");
        yield* app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", "M");
      }),
    ),
  );
});

test("les conflits, les touches réservées et Échap n'altèrent ni le lecteur ni les autres champs", async () => {
  const minutes = HtmlLocator.label("Durée en minutes");
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().focus(minutes);
      yield* app.play().type(minutes, "13m");
      yield* app.play().press("m");
      yield* app.play().expectIgnored();
      yield* app.play().expect(minutes).toHaveValue("13m");
    }),
  );
  await expectMuted(app, false);

  await startCapture(app, shuffleAction);
  await Effect.runPromise(app.play().keydown(captureBox, "M", { shift: true }));
  await Effect.runPromise(
    app
      .play()
      .expect(Locator.inside(shortcutsSection, HtmlLocator.role("status")))
      .toHaveText(new RegExp(muteAction)),
  );
  await expectMuted(app, false);

  for (const key of [
    { key: "g", ctrl: false },
    { key: "/", ctrl: false },
    { key: "k", ctrl: true },
    { key: "ArrowDown", ctrl: false },
  ]) {
    await Effect.runPromise(app.play().keydown(captureBox, key.key, { ctrl: key.ctrl }));
    await Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(shortcutsSection, HtmlLocator.role("status")))
        .toHaveText(/réservée/),
    );
  }
  await Effect.runPromise(
    app
      .play()
      .expect(HtmlLocator.role("dialog", { name: "Palette de commandes" }))
      .toBeAbsent(),
  );
  await Effect.runPromise(app.play().keydown(captureBox, "Escape"));
  await app.waitFor(() => Effect.runPromise(app.play().expect(captureBox).toBeAbsent()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().expect(shuffleButton).toHaveAttribute("aria-keyshortcuts", "S");
      yield* app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", "M");
      yield* app.play().expect(minutes).toHaveValue("13m");
    }),
  );

  await startCapture(app, shuffleAction);
  await Effect.runPromise(app.play().blur(captureBox));
  await app.waitFor(() => Effect.runPromise(app.play().expect(captureBox).toBeAbsent()));

  await pressGlobal(app, "f");
  const queueDialog = Locator.inside(playerBar, HtmlLocator.role("dialog", { name: "À suivre" }));
  await app.waitFor(() => Effect.runPromise(app.play().expect(queueDialog).toExist()));
  await pressGlobal(app, "Escape");
  await app.waitFor(() => Effect.runPromise(app.play().expect(queueDialog).toBeAbsent()));

  await pressGlobal(app, "g");
  await pressGlobal(app, "f");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "File d'attente" }))
        .toExist(),
    ),
  );
  await Effect.runPromise(app.play().expect(queueDialog).toBeAbsent());

  await pressGlobal(app, "k", { ctrl: true });
  const paletteInput = HtmlLocator.role("combobox", { name: "Recherche" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(paletteInput).toExist()));
  await Effect.runPromise(app.play().type(paletteInput, "m"));
  await pressGlobal(app, "Escape");
  await app.waitFor(() => Effect.runPromise(app.play().expect(paletteInput).toBeAbsent()));
  await expectMuted(app, false);
});

test("Espace réaffectée laisse les boutons focalisés s'activer normalement", async () => {
  await assign(app, { action: "Lire ou mettre en pause", key: "b" });
  await assign(app, { action: muteAction, key: " " });
  await Effect.runPromise(
    app.play().expect(muteButton).toHaveAttribute("aria-keyshortcuts", "Space"),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().focus(shuffleButton);
      yield* app.play().click(shuffleButton);
    }),
  );
  await Effect.runPromise(app.play().expect(shuffleButton).toHaveAttribute("aria-pressed", "true"));
  await expectMuted(app, false);

  await pressGlobal(app, "k", { ctrl: true });
  const palette = HtmlLocator.role("dialog", { name: "Palette de commandes" });
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(
          Locator.inside(palette, HtmlLocator.role("option", { name: /^Lecture \/ Pause\s*B$/ })),
        )
        .toExist(),
    ),
  );
});

test("deux onglets gardent les changements indépendants du même profil", async () => {
  await assign(app, { action: muteAction, key: "x" });
  const storedRaw = app.storage.getItem("sonar.player.shortcuts");
  expect(storedRaw).toContain('"mute":{"key":"x","alt":false}');

  const otherTab = await mountSonarApp(backend, {
    url: "/settings",
    jar: app.jar,
    storage: app.storage,
  });
  try {
    await otherTab.waitFor(() =>
      Effect.runPromise(otherTab.play().expect(shortcutsSection).toExist()),
    );
    await assign(otherTab, { action: shuffleAction, key: "z", alt: true });
    await otherTab.reload();
    await otherTab.waitFor(() =>
      Effect.runPromise(otherTab.play().expect(shortcutsSection).toExist()),
    );
    const muteRow = Locator.make("mute listitem", (root) =>
      Locator.inside(shortcutsSection, HtmlLocator.role("listitem"))
        .all(root)
        .filter((node) => Locator.textOf(node).includes(muteAction)),
    );
    const shuffleRow = Locator.make("shuffle listitem", (root) =>
      Locator.inside(shortcutsSection, HtmlLocator.role("listitem"))
        .all(root)
        .filter((node) => Locator.textOf(node).includes(shuffleAction)),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* otherTab
          .play()
          .expect(Locator.inside(muteRow, Locator.tag("kbd")))
          .toHaveText("X");
        const keys = otherTab
          .play()
          .root.all(Locator.inside(shuffleRow, Locator.tag("kbd")))
          .map((node) => Locator.textOf(node));
        expect(keys).toEqual(["Alt", "Z"]);
      }),
    );
  } finally {
    await otherTab.dispose();
  }
});
