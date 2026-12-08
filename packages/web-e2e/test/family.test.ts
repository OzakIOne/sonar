import { Effect } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  makeCookieJarFetch,
  makeMemoryStorage,
  mountSonarApp,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;

beforeEach(async () => {
  backend = await startSonarBackend();
});

afterEach(async () => {
  await backend.dispose();
});

test("le propriétaire gère un compte famille isolé de ses données", async () => {
  const member = {
    username: `lea-${Date.now().toString(36)}`,
    displayName: "Léa",
    password: "mot de passe provisoire",
  };
  const ownerPlaylist = "Mix privé du propriétaire";

  const ownerJar = makeCookieJarFetch(backend.handler);
  const ownerStorage = makeMemoryStorage();
  const memberJar = makeCookieJarFetch(backend.handler);
  const memberStorage = makeMemoryStorage();

  const ownerApp: AppSession = await mountSonarApp(backend, {
    url: "/login",
    jar: ownerJar,
    storage: ownerStorage,
  });

  try {
    await ownerApp.signIn();

    await ownerApp.goto("/playlists");
    await ownerApp.waitFor(() =>
      Effect.runPromise(
        ownerApp.play().expect(HtmlLocator.label("Nom de la nouvelle playlist")).toExist(),
      ),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* ownerApp
          .play()
          .type(HtmlLocator.label("Nom de la nouvelle playlist"), ownerPlaylist);
        yield* ownerApp.play().click(HtmlLocator.role("button", { name: "Créer" }));
      }),
    );
    await ownerApp.waitFor(() =>
      Effect.runPromise(
        ownerApp
          .play()
          .expect(HtmlLocator.role("heading", { name: ownerPlaylist }))
          .toExist(),
      ),
    );

    await ownerApp.goto("/settings");
    const family = HtmlLocator.role("region", { name: "Famille" });
    await ownerApp.waitFor(() => Effect.runPromise(ownerApp.play().expect(family).toExist()));
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* ownerApp
          .play()
          .type(Locator.inside(family, HtmlLocator.label("Identifiant")), member.username);
        yield* ownerApp
          .play()
          .type(
            Locator.inside(family, HtmlLocator.label("Nom affiché (facultatif)")),
            member.displayName,
          );
        yield* ownerApp
          .play()
          .type(
            Locator.inside(family, HtmlLocator.label("Mot de passe provisoire")),
            member.password,
          );
        yield* ownerApp
          .play()
          .click(Locator.inside(family, HtmlLocator.role("button", { name: "Créer le compte" })));
      }),
    );
    await ownerApp.waitFor(() =>
      Effect.runPromise(ownerApp.play().expect(Locator.text("Compte de Léa créé.")).toExist()),
    );
    const accounts = Locator.inside(family, HtmlLocator.role("list", { name: "Comptes" }));
    await ownerApp.waitFor(() =>
      Effect.runPromise(
        ownerApp
          .play()
          .expect(Locator.inside(accounts, Locator.text(`@${member.username}`)))
          .toExist(),
      ),
    );
  } finally {
    await ownerApp.dispose();
  }

  const memberApp = await mountSonarApp(backend, {
    url: "/login",
    jar: memberJar,
    storage: memberStorage,
  });
  try {
    await memberApp.signIn(member);

    await memberApp.goto("/library");
    await memberApp.waitFor(() => {
      expect(
        memberApp.play().root.all(HtmlLocator.role("button", { name: /Lire / })).length,
      ).toBeGreaterThan(0);
    });

    await memberApp.goto("/playlists");
    await memberApp.waitFor(() =>
      Effect.runPromise(
        memberApp
          .play()
          .expect(HtmlLocator.role("heading", { name: "Playlists" }))
          .toExist(),
      ),
    );
    await Effect.runPromise(memberApp.play().expect(Locator.text(ownerPlaylist)).toBeAbsent());

    await memberApp.goto("/settings");
    await memberApp.waitFor(() =>
      Effect.runPromise(
        memberApp
          .play()
          .expect(HtmlLocator.role("heading", { name: "Lecture" }))
          .toExist(),
      ),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* memberApp
          .play()
          .expect(HtmlLocator.role("region", { name: "Famille" }))
          .toBeAbsent();
        yield* memberApp
          .play()
          .expect(HtmlLocator.role("button", { name: "Exporter" }))
          .toBeAbsent();
      }),
    );

    const userRequests = memberJar.requests.filter((entry) => entry.url.includes("/api/v1/users"));
    expect(userRequests).toEqual([]);
    expect((await memberJar.rawRequest("/sonar-api/api/v1/users")).status).toBe(403);
    expect((await memberJar.rawRequest("/sonar-api/api/v1/auth/me")).status).toBe(200);
  } finally {
    await memberApp.dispose();
  }

  const ownerDeleteApp = await mountSonarApp(backend, {
    url: "/settings",
    jar: ownerJar,
    storage: ownerStorage,
  });
  try {
    const family = HtmlLocator.role("region", { name: "Famille" });
    await ownerDeleteApp.waitFor(() =>
      Effect.runPromise(
        ownerDeleteApp
          .play()
          .expect(
            Locator.inside(
              family,
              HtmlLocator.role("button", { name: "Supprimer le compte de Léa" }),
            ),
          )
          .toExist(),
      ),
    );
    await Effect.runPromise(
      ownerDeleteApp
        .play()
        .click(
          Locator.inside(
            family,
            HtmlLocator.role("button", { name: "Supprimer le compte de Léa" }),
          ),
        ),
    );
    await ownerDeleteApp.waitFor(() =>
      Effect.runPromise(
        ownerDeleteApp
          .play()
          .expect(HtmlLocator.role("button", { name: "Supprimer définitivement" }))
          .toExist(),
      ),
    );
    await Effect.runPromise(
      ownerDeleteApp.play().click(HtmlLocator.role("button", { name: "Supprimer définitivement" })),
    );
    await ownerDeleteApp.waitFor(() =>
      Effect.runPromise(
        ownerDeleteApp.play().expect(Locator.text("Compte de Léa supprimé.")).toExist(),
      ),
    );

    expect((await memberJar.rawRequest("/sonar-api/api/v1/auth/me")).status).toBe(401);

    await ownerDeleteApp.goto("/playlists");
    await ownerDeleteApp.waitFor(() =>
      Effect.runPromise(ownerDeleteApp.play().expect(Locator.text(ownerPlaylist)).toExist()),
    );
  } finally {
    await ownerDeleteApp.dispose();
  }

  const memberAfterDelete = await mountSonarApp(backend, {
    url: "/settings",
    jar: memberJar,
    storage: memberStorage,
  });
  try {
    await memberAfterDelete.waitFor(() =>
      Effect.runPromise(
        memberAfterDelete
          .play()
          .expect(Locator.text("Tu n'es pas connecté sur cet appareil."))
          .toExist(),
      ),
    );
  } finally {
    await memberAfterDelete.dispose();
  }
});
