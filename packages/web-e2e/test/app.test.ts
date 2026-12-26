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
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Nouveautés")).toExist()),
  );
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

test("la recherche rapide ouvre la palette et la bibliothèque", async () => {
  await Effect.runPromise(
    app.play().click(nth(HtmlLocator.role("button", { name: /Rechercher/ }), 0)),
  );
  const palette = HtmlLocator.role("dialog", { name: "Palette de commandes" });
  const search = Locator.inside(palette, HtmlLocator.role("combobox", { name: "Recherche" }));
  await app.waitFor(() => Effect.runPromise(app.play().expect(search).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(search, "morceaux");
      yield* app.play().press("Enter");
    }),
  );
  await app.waitFor(() => {
    expect(app.router().location().url).toMatch(/\/library$/);
  });
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Nuit Blanche")).toExist()),
  );
});

test("bibliothèque, recherche et lecture", async () => {
  await app.goto("/library");
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(HtmlLocator.role("heading", { name: "Morceaux" }))
          .toExist();
        yield* app.play().expect(Locator.text("12 morceaux")).toExist();
      }),
    ),
  );

  await Effect.runPromise(
    app.play().type(HtmlLocator.role("searchbox", { name: "Recherche" }), "nuit"),
  );
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("2 morceaux")).toExist()),
  );

  await Effect.runPromise(
    app.play().click(HtmlLocator.role("button", { name: "Lire Nuit Blanche" })),
  );
  const playerTitle = Locator.inside(
    Locator.className("player"),
    Locator.className("player-title"),
  );
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(playerTitle).toHaveText("Nuit Blanche")),
  );
  expect(app.audio.mediaSession.metadata?.title).toBe("Nuit Blanche");

  const queueToggle = Locator.inside(
    Locator.className("player"),
    HtmlLocator.role("button", { name: /File d'attente/ }),
  );
  await Effect.runPromise(app.play().press("f"));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(queueToggle).toHaveAttribute("aria-expanded", "true")),
  );
  await Effect.runPromise(app.play().press("Escape"));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(queueToggle).toHaveAttribute("aria-expanded", "false")),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().press("g");
      yield* app.play().press("f");
    }),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "File d'attente" }))
        .toExist(),
    ),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().expect(queueToggle).toHaveAttribute("aria-expanded", "false");
      yield* app.play().expect(playerTitle).toHaveText("Nuit Blanche");
    }),
  );
  expect(app.audio.mediaSession.metadata?.title).toBe("Nuit Blanche");
});

test("album, playlists et réglages", async () => {
  await app.goto("/albums");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "Albums" }))
        .toExist(),
    ),
  );
  const firstAlbumLink = nth(Locator.inside(Locator.className("album-tile"), Locator.tag("a")), 0);
  await app.waitFor(() => Effect.runPromise(app.play().expect(firstAlbumLink).toExist()));
  const href = app.play().root.get(firstAlbumLink).attrs?.["href"] ?? "";
  expect(href).toMatch(/^\/albums\//);
  await app.goto(href);
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Tags de l'album")).toExist()),
  );
  await Effect.runPromise(app.play().expect(Locator.text("invalid_limit")).toBeAbsent());

  await app.goto("/playlists");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "Playlists" }))
        .toExist(),
    ),
  );

  await app.goto("/settings");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "Réglages" }))
        .toExist(),
    ),
  );
});

test("tags : création puis application à un album", async () => {
  await app.goto("/tags");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "Tags" }))
        .toExist(),
    ),
  );

  const openCreate = HtmlLocator.role("button", { name: "Créer un tag" });
  if (app.play().root.query(openCreate) !== undefined) {
    await Effect.runPromise(app.play().click(openCreate));
  }
  const facet = HtmlLocator.role("combobox", { name: "Catégorie" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(facet).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().change(facet, "bpm");
      yield* app.play().expect(facet).toHaveValue("bpm");
      yield* app.play().change(facet, "custom");
    }),
  );

  const tagName = `E2E Album ${Date.now()}`;
  const nameInput = HtmlLocator.label("Nom");
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(nameInput, tagName);
      yield* app.play().submit(nameInput);
    }),
  );
  await app.waitFor(() => Effect.runPromise(app.play().expect(Locator.text(tagName)).toExist()));

  await app.goto("/albums");
  const firstAlbumLink = nth(Locator.inside(Locator.className("album-tile"), Locator.tag("a")), 0);
  await app.waitFor(() => Effect.runPromise(app.play().expect(firstAlbumLink).toExist()));
  await app.goto(app.play().root.get(firstAlbumLink).attrs?.["href"] ?? "/albums");
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Tags de l'album")).toExist()),
  );

  const panel = nth(Locator.className("tag-panel"), 0);
  const picker = Locator.inside(panel, HtmlLocator.role("combobox", { name: "Ajouter un tag" }));
  await Effect.runPromise(app.play().type(picker, tagName));
  const option = Locator.inside(panel, HtmlLocator.role("option", { name: new RegExp(tagName) }));
  await app.waitFor(() => Effect.runPromise(app.play().expect(option).toExist()));
  await Effect.runPromise(app.play().click(option));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(panel, HtmlLocator.role("button", { name: `Retirer ${tagName}` })))
        .toExist(),
    ),
  );
});

test("playlists : règle dans l'inspecteur, aperçu et pin", async () => {
  await app.goto("/playlists");
  const nameInput = HtmlLocator.label("Nom de la nouvelle playlist");
  await app.waitFor(() => Effect.runPromise(app.play().expect(nameInput).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(nameInput, "E2E Auto");
      yield* app.play().submit(nameInput);
    }),
  );

  await app.waitFor(() => {
    expect(app.router().location().url).toMatch(/^\/playlists\/.+/);
  });
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "E2E Auto" }))
        .toExist(),
    ),
  );

  const inspector = Locator.className("inspector");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(inspector, Locator.text("E2E Auto")))
        .toExist(),
    ),
  );
  await Effect.runPromise(
    app
      .play()
      .click(Locator.inside(inspector, HtmlLocator.role("button", { name: "Automatique" }))),
  );
  const ruleField = Locator.inside(inspector, HtmlLocator.role("textbox", { name: "Règle" }));
  await app.waitFor(() => Effect.runPromise(app.play().expect(ruleField).toExist()));
  await Effect.runPromise(app.play().type(ruleField, "sort:-playCount"));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(inspector, Locator.text("La règle trouve")))
        .toExist(),
    ),
  );
  await Effect.runPromise(
    app
      .play()
      .click(Locator.inside(inspector, HtmlLocator.role("button", { name: "Enregistrer" }))),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(
          Locator.inside(Locator.className("toast-region"), Locator.text("Règle enregistrée")),
        )
        .toExist(),
    ),
  );

  const pinButton = nth(HtmlLocator.role("button", { name: /^Épingler/ }), 0);
  await app.waitFor(() => Effect.runPromise(app.play().expect(pinButton).toExist()));
  await Effect.runPromise(app.play().click(pinButton));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(inspector, Locator.text("Épinglé")))
        .toExist(),
    ),
  );
});

test("plugins : liste et page d'exemple", async () => {
  app.jar.intercept(
    (url) => url.pathname === "/api/v1/plugins",
    async () =>
      Response.json({
        items: [
          {
            id: "listening-stats",
            name: "Listening stats",
            version: "1.0.0",
            description: "Statistiques locales d'écoute",
            enabled: true,
            actions: [
              { name: "summary", description: "Résumé" },
              { name: "reset", description: "Réinitialiser" },
            ],
          },
        ],
        total: 1,
        limit: 1,
        offset: 0,
      }),
  );
  app.jar.intercept(
    (url, method) =>
      method === "POST" && url.pathname === "/api/v1/plugins/listening-stats/actions/summary",
    async () =>
      Response.json({
        ok: true,
        result: {
          plays: 4,
          lastTitle: "Nuit Blanche",
          updatedAt: "2026-12-01T12:00:00Z",
        },
      }),
  );

  await app.goto("/plugins");
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(HtmlLocator.role("heading", { name: "Extensions" }))
          .toExist();
        yield* app.play().expect(Locator.text("Listening stats")).toExist();
      }),
    ),
  );

  await app.goto("/plugins/listening-stats");
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(HtmlLocator.role("heading", { name: "Statistiques d'écoute" }))
          .toExist();
        yield* app.play().expect(Locator.text("Écoutes enregistrées")).toExist();
      }),
    ),
  );
});

test("la palette navigue au clavier", async () => {
  await Effect.runPromise(app.play().press("k", { ctrl: true }));
  const palette = HtmlLocator.role("dialog", { name: "Palette de commandes" });
  const search = Locator.inside(palette, HtmlLocator.role("combobox", { name: "Recherche" }));
  await app.waitFor(() => Effect.runPromise(app.play().expect(search).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(search, "albums");
      yield* app.play().press("Enter");
    }),
  );
  await app.waitFor(() => {
    expect(app.router().location().url).toMatch(/\/albums$/);
  });
  await Effect.runPromise(app.play().expect(palette).toBeAbsent());
});

test("la déconnexion revient à la connexion sans données de session", async () => {
  await app.goto("/library");
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("12 morceaux")).toExist()),
  );
  await Effect.runPromise(app.play().click(HtmlLocator.role("button", { name: "Menu du compte" })));
  await Effect.runPromise(
    app.play().click(HtmlLocator.role("menuitem", { name: "Se déconnecter" })),
  );
  await app.waitFor(() => {
    expect(app.router().location().url).toMatch(/\/login$/);
  });
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(HtmlLocator.label("Identifiant")).toExist()),
  );
  await app.reload("/library");
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("12 morceaux")).toBeAbsent()),
  );
});

test("la bibliothèque garde le focus et l'URL quand on tape une recherche", async () => {
  await app.goto("/library");
  const search = HtmlLocator.role("searchbox", { name: "Recherche" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(search).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().focus(search);
      yield* app.play().type(search, "nuit");
      yield* app.play().expect(search).toBeFocused();
      yield* app.play().expect(search).toHaveValue("nuit");
    }),
  );
  await app.waitFor(() => {
    expect(app.router().location().url).toMatch(/\/library\?.*q=nuit/);
  });
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Nuit Blanche")).toExist()),
  );

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(search).toHaveValue("nuit");
        yield* app.play().expect(Locator.text("Nuit Blanche")).toExist();
      }),
    ),
  );
});

test("la requête DSL se restaure depuis l'URL", async () => {
  await app.goto("/query?query=sort%3Atitle");
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(HtmlLocator.role("textbox", { name: "Requête" }))
          .toHaveValue("sort:title");
        yield* app.play().expect(Locator.text("Nuit Blanche")).toExist();
      }),
    ),
  );
});

test("les séquences g ouvrent les pages au clavier", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().press("g");
      yield* app.play().press("a");
    }),
  );
  await app.waitFor(() => {
    expect(app.router().location().url).toMatch(/\/albums$/);
  });
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "Albums" }))
        .toExist(),
    ),
  );

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().press("g");
      yield* app.play().press("F", { shift: true });
    }),
  );
  await app.waitFor(() => {
    expect(app.router().location().url).toMatch(/\/queue$/);
  });
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "File d'attente" }))
        .toExist(),
    ),
  );
});
