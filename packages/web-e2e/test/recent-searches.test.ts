import { Me } from "@sonar/api-client/schemas";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  OWNER_CREDENTIALS,
  makeGate,
  makeMemoryStorage,
  mountSonarApp,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

const recentRegion = HtmlLocator.role("region", { name: "Recherches récentes" });
const recentTermButtons = Locator.inside(
  Locator.inside(recentRegion, HtmlLocator.role("list")),
  HtmlLocator.role("button"),
);
const searchInput = HtmlLocator.role("searchbox", { name: "Recherche" });
const searchSubmit = Locator.inside(
  HtmlLocator.role("search", { name: "Morceaux" }),
  HtmlLocator.role("button", { name: "Rechercher" }),
);

const termTexts = (app: AppSession): ReadonlyArray<string> =>
  app
    .play()
    .root.all(recentTermButtons)
    .map((node) => Locator.textOf(node));

const filtersOf = (app: AppSession): URLSearchParams =>
  new URL(app.router().location().url, "http://sonar.test").searchParams;

const openLibrary = async (app: AppSession) => {
  await app.goto("/library");
  await app.waitFor(() => Effect.runPromise(app.play().expect(searchInput).toExist()));
};

const signOut = async (app: AppSession) => {
  await Effect.runPromise(app.play().click(HtmlLocator.role("button", { name: "Menu du compte" })));
  await Effect.runPromise(
    app.play().click(HtmlLocator.role("menuitem", { name: "Se déconnecter" })),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("button", { name: "Se connecter" }))
        .toExist(),
    ),
  );
};

let backend: SonarBackend;

beforeEach(async () => {
  backend = await startSonarBackend();
});

afterEach(async () => {
  await backend.dispose();
});

test("la recherche en direct ne s’enregistre pas ; validation, rappel et effacement persistent", async () => {
  const app = await mountSonarApp(backend, { url: "/login" });
  try {
    await app.signIn();
    const tagId = "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9d";
    const literalTerm = "<b>horizon</b>";

    await app.goto(`/library?q=lien&sort=artist&tagId=${tagId}`);
    await app.waitFor(() => Effect.runPromise(app.play().expect(searchInput).toHaveValue("lien")));
    await Effect.runPromise(app.play().expect(recentRegion).toBeAbsent());

    await Effect.runPromise(app.play().type(searchInput, "frappe seule"));
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(Locator.text("Rien ne correspond")).toExist()),
    );
    await app.waitFor(() => {
      expect(filtersOf(app).get("q")).toBe("frappe seule");
    });

    await app.reload();
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(searchInput).toHaveValue("frappe seule")),
    );
    await Effect.runPromise(app.play().expect(recentRegion).toBeAbsent());

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().type(searchInput, "horizon");
        yield* app.play().submit(searchInput);
      }),
    );
    await app.waitFor(() => {
      expect(termTexts(app)).toEqual(["horizon"]);
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().type(searchInput, literalTerm);
        yield* app.play().click(searchSubmit);
      }),
    );
    await app.waitFor(() => {
      expect(termTexts(app)).toEqual([literalTerm, "horizon"]);
    });
    await Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(recentRegion, Locator.tag("b")))
        .toBeAbsent(),
    );

    await app.reload();
    await app.waitFor(() => {
      expect(termTexts(app)).toEqual([literalTerm, "horizon"]);
    });

    await Effect.runPromise(
      app
        .play()
        .click(Locator.inside(recentRegion, HtmlLocator.role("button", { name: "horizon" }))),
    );
    await app.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* app.play().expect(searchInput).toHaveValue("horizon");
          yield* app.play().expect(Locator.text("Aucun résultat pour « horizon ».")).toExist();
        }),
      ),
    );
    expect(termTexts(app)).toEqual(["horizon", literalTerm]);
    await app.waitFor(() => {
      expect(filtersOf(app).get("q")).toBe("horizon");
    });
    expect(filtersOf(app).get("sort")).toBe("artist");
    expect(filtersOf(app).get("tagId")).toBe(tagId);

    const urlBeforeClear = app.router().location().url;
    await Effect.runPromise(
      app
        .play()
        .click(
          Locator.inside(
            recentRegion,
            HtmlLocator.role("button", { name: "Effacer les recherches récentes" }),
          ),
        ),
    );
    await app.waitFor(() => Effect.runPromise(app.play().expect(recentRegion).toBeAbsent()));
    await Effect.runPromise(app.play().expect(searchInput).toHaveValue("horizon"));
    expect(app.router().location().url).toBe(urlBeforeClear);

    await app.reload();
    await app.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* app.play().expect(searchInput).toHaveValue("horizon");
          yield* app.play().expect(recentRegion).toBeAbsent();
        }),
      ),
    );
  } finally {
    await app.dispose();
  }
});

test("la déconnexion masque l’historique et seul le même compte le retrouve", async () => {
  const app = await mountSonarApp(backend, { url: "/login" });
  try {
    await app.signIn();
    await openLibrary(app);
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().type(searchInput, "privé");
        yield* app.play().submit(searchInput);
      }),
    );
    await app.waitFor(() => {
      expect(termTexts(app)).toEqual(["privé"]);
    });

    const csrf = app.jar.cookies.get("sonar_csrf");
    await app.jar.rawRequest("/sonar-api/api/v1/auth/logout", {
      method: "POST",
      ...(csrf === undefined ? {} : { headers: { "x-sonar-csrf": csrf } }),
    });
    await app.broadcastAuthChange();
    await app.waitFor(() => Effect.runPromise(app.play().expect(recentRegion).toBeAbsent()));

    await app.goto("/login");
    const stopIntercept = app.jar.intercept(
      (url, method) => method === "POST" && url.pathname === "/api/v1/auth/login",
      async () => {
        const response = await backend.handler(
          new Request("http://sonar.test/api/v1/auth/login", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(OWNER_CREDENTIALS),
          }),
        );
        const me = Schema.decodeUnknownSync(Me)(await response.json());
        const headers = new Headers(response.headers);
        headers.set("content-type", "application/json");
        return new Response(
          JSON.stringify({
            ...me,
            user: {
              ...me.user,
              id: "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9d",
              username: "member",
              role: "member",
            },
          }),
          { status: response.status, headers },
        );
      },
    );
    await app.signIn({ ...OWNER_CREDENTIALS, username: "member" });
    await openLibrary(app);
    await Effect.runPromise(app.play().expect(recentRegion).toBeAbsent());
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().type(searchInput, "autre compte");
        yield* app.play().submit(searchInput);
      }),
    );
    await app.waitFor(() => {
      expect(termTexts(app)).toEqual(["autre compte"]);
    });

    await signOut(app);
    stopIntercept();
    await app.signIn();
    await openLibrary(app);
    await app.waitFor(() => {
      expect(termTexts(app)).toEqual(["privé"]);
    });
  } finally {
    await app.dispose();
  }
});

test("la recherche reste utilisable quand le stockage est refusé", async () => {
  const storage = makeMemoryStorage();
  storage.failGet = true;
  storage.failSet = true;
  const app = await mountSonarApp(backend, { url: "/login", storage });
  try {
    await app.signIn();
    await openLibrary(app);
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().type(searchInput, "introuvable");
        yield* app.play().submit(searchInput);
      }),
    );
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(Locator.text("Rien ne correspond")).toExist()),
    );
    await Effect.runPromise(app.play().expect(recentRegion).toBeAbsent());
    await app.waitFor(() => {
      expect(filtersOf(app).get("q")).toBe("introuvable");
    });
  } finally {
    await app.dispose();
  }
});

test("un effacement refusé conserve les termes et peut être réessayé", async () => {
  const app = await mountSonarApp(backend, { url: "/login" });
  try {
    await app.signIn();
    await openLibrary(app);
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().type(searchInput, "horizon");
        yield* app.play().submit(searchInput);
      }),
    );
    await app.waitFor(() => {
      expect(termTexts(app)).toEqual(["horizon"]);
    });

    app.storage.failRemove = (key) => key.startsWith("sonar:library:recent-searches:");
    const clearButton = Locator.inside(
      recentRegion,
      HtmlLocator.role("button", { name: "Effacer les recherches récentes" }),
    );
    const before = app.router().location().url;
    await Effect.runPromise(app.play().click(clearButton));
    await app.waitFor(() =>
      Effect.runPromise(
        app
          .play()
          .expect(Locator.inside(recentRegion, HtmlLocator.role("alert")))
          .toHaveText("Impossible d’effacer les recherches récentes. Réessaie."),
      ),
    );
    expect(termTexts(app)).toEqual(["horizon"]);
    expect(app.router().location().url).toBe(before);

    app.storage.failRemove = false;
    await Effect.runPromise(app.play().click(clearButton));
    await app.waitFor(() => Effect.runPromise(app.play().expect(recentRegion).toBeAbsent()));
    await Effect.runPromise(app.play().expect(searchInput).toHaveValue("horizon"));

    await app.reload();
    await app.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* app.play().expect(searchInput).toHaveValue("horizon");
          yield* app.play().expect(recentRegion).toBeAbsent();
        }),
      ),
    );
  } finally {
    await app.dispose();
  }
});

test("le filtrage reste actif pendant la vérification de session sans perdre le focus", async () => {
  const app = await mountSonarApp(backend, { url: "/login" });
  try {
    await app.signIn();
    const sessionGate = makeGate();
    app.jar.intercept(
      (url) => url.pathname === "/api/v1/auth/me",
      async (_request, proceed) => {
        await sessionGate.wait;
        return proceed();
      },
      { times: 1 },
    );

    try {
      await app.reload("/library");
      await app.waitFor(() =>
        Effect.runPromise(
          app
            .play()
            .expect(Locator.text("Vérification de la session avant d’activer l’historique…"))
            .toExist(),
        ),
      );
      await Effect.runPromise(app.play().expect(searchSubmit).toBeDisabled());
      await Effect.runPromise(
        Effect.gen(function* () {
          yield* app.play().focus(searchInput);
          yield* app.play().type(searchInput, "session lente");
        }),
      );
      await app.waitFor(() =>
        Effect.runPromise(
          app.play().expect(Locator.text("Aucun résultat pour « session lente ».")).toExist(),
        ),
      );
      await Effect.runPromise(app.play().expect(searchInput).toBeFocused());
    } finally {
      sessionGate.open();
    }
    await app.waitFor(() => Effect.runPromise(app.play().expect(searchSubmit).toBeDisabled(false)));
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(searchInput).toBeFocused();
        yield* app.play().expect(searchInput).toHaveValue("session lente");
        yield* app.play().expect(recentRegion).toBeAbsent();
        yield* app.play().submit(searchInput);
      }),
    );
    await app.waitFor(() => {
      expect(termTexts(app)).toEqual(["session lente"]);
    });
  } finally {
    await app.dispose();
  }
});
