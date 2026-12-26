import { Me, TrackList, WeeklyMix } from "@sonar/api-client/schemas";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  OWNER_CREDENTIALS,
  makeGate,
  mountSonarApp,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

const weekStart = "2026-11-30T00:00:00Z";
const selectionButton = HtmlLocator.role("button", { name: "Voir la sélection" });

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

const openDiscovery = async () => {
  await app.goto("/discover");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "Mon mix de la semaine" }))
        .toExist(),
    ),
  );
};

const fixtureMix = async () => {
  const response = await app.jar.rawRequest("/sonar-api/api/v1/tracks?limit=3&sort=title");
  expect(response.ok).toBe(true);
  const tracks = Schema.decodeUnknownSync(TrackList)(await response.json()).items.toReversed();
  expect(tracks).toHaveLength(3);
  return {
    state: "ready",
    weekStart,
    items: tracks.map((track) => ({
      id: track.id,
      title: track.title,
      artistNames: track.artists.map((artist) => artist.name),
      coverId: track.coverId,
      durationMs: track.durationMs,
    })),
  } satisfies typeof WeeklyMix.Type;
};

test("la carte charge à la demande sans lecture puis lance la file dans l’ordre du mix", async () => {
  const mix = await fixtureMix();
  let requests = 0;
  const release = makeGate();
  app.jar.intercept(
    (url) => url.pathname === "/api/v1/mixes/weekly",
    async () => {
      requests += 1;
      await release.wait;
      return Response.json(mix);
    },
  );

  await openDiscovery();
  expect(requests).toBe(0);
  const providerSearch = HtmlLocator.role("searchbox", { name: "Rechercher chez un fournisseur" });
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(providerSearch, "sonar");
      yield* app.play().focus(selectionButton);
      yield* app.play().click(selectionButton);
    }),
  );

  try {
    await app.waitFor(() =>
      Effect.runPromise(
        app
          .play()
          .expect(HtmlLocator.role("progressbar", { name: "Chargement du mix…" }))
          .toExist(),
      ),
    );
  } finally {
    release.open();
  }

  const mixRowTitles = Locator.inside(
    Locator.className("weekly-mix-tracks"),
    Locator.inside(Locator.className("title"), Locator.tag("span")),
  );
  await app.waitFor(() => {
    expect(
      app
        .play()
        .root.all(mixRowTitles)
        .map((node) => Locator.textOf(node)),
    ).toEqual(mix.items.map((track) => track.title));
  });
  await Effect.runPromise(app.play().expect(providerSearch).toHaveValue("sonar"));
  expect(requests).toBe(1);
  expect(app.audio.streams).toEqual([]);

  await Effect.runPromise(app.play().click(HtmlLocator.role("button", { name: "Lire le mix" })));
  const [first, ...rest] = mix.items;
  if (first === undefined) throw new Error("Missing fixture mix track");
  await app.waitFor(() => {
    expect(app.audio.streams.at(0)).toContain(`/stream/${first.id}`);
  });

  await app.goto("/queue");
  const upNextRows = Locator.inside(
    HtmlLocator.role("region", { name: /À suivre/ }),
    HtmlLocator.role("listitem"),
  );
  await app.waitFor(() => {
    expect(app.play().root.all(upNextRows)).toHaveLength(rest.length);
  });
  expect(
    app
      .play()
      .root.all(upNextRows)
      .map((row) => row.attrs?.["data-queue-title"]),
  ).toEqual(rest.map((track) => track.title));
});

test("l’erreur propose de réessayer et les deux états vides restent distincts", async () => {
  let requests = 0;
  app.jar.intercept(
    (url) => url.pathname === "/api/v1/mixes/weekly",
    async () => {
      requests += 1;
      if (requests === 1) {
        return Response.json({ code: "fixture_failure" }, { status: 500 });
      }
      return Response.json({
        state: "empty",
        weekStart,
        reason: requests === 2 ? "insufficient_signal" : "no_candidate",
      });
    },
  );

  await openDiscovery();
  await Effect.runPromise(app.play().click(selectionButton));
  const card = Locator.className("weekly-mix");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(card, HtmlLocator.role("alert")))
        .toHaveText(/Impossible de charger le mix/),
    ),
  );
  await Effect.runPromise(
    app.play().click(Locator.inside(card, HtmlLocator.role("button", { name: "Réessayer" }))),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(card, HtmlLocator.role("status")))
        .toHaveText(/Pas encore assez d’écoutes/),
    ),
  );
  await Effect.runPromise(
    app
      .play()
      .expect(Locator.inside(card, HtmlLocator.role("button", { name: "Lire le mix" })))
      .toBeAbsent(),
  );
  await Effect.runPromise(
    app
      .play()
      .click(Locator.inside(card, HtmlLocator.role("button", { name: "Masquer la sélection" }))),
  );
  await Effect.runPromise(app.play().click(selectionButton));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(card, HtmlLocator.role("status")))
        .toHaveText(/Aucun morceau de ta bibliothèque/),
    ),
  );
  await Effect.runPromise(
    app
      .play()
      .expect(Locator.inside(card, HtmlLocator.role("button", { name: "Lire le mix" })))
      .toBeAbsent(),
  );
});

test("changer de compte écarte la sélection et une lecture en préparation", async () => {
  const mix = await fixtureMix();
  const start = makeGate();
  const release = makeGate();
  let secondAccount = false;

  app.jar.intercept(
    (url) => url.pathname === "/api/v1/mixes/weekly",
    async () =>
      Response.json(secondAccount ? { state: "empty", weekStart, reason: "no_candidate" } : mix),
  );
  app.jar.intercept(
    (url) => /^\/api\/v1\/tracks\/[^/?]+$/.test(url.pathname),
    async (_request, proceed) => {
      start.open();
      await release.wait;
      return proceed();
    },
  );
  app.jar.intercept(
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

  await openDiscovery();
  await Effect.runPromise(app.play().click(selectionButton));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("button", { name: "Lire le mix" }))
        .toExist(),
    ),
  );
  await Effect.runPromise(app.play().click(HtmlLocator.role("button", { name: "Lire le mix" })));

  try {
    await start.wait;
    await Effect.runPromise(
      app.play().click(HtmlLocator.role("button", { name: "Menu du compte" })),
    );
    await Effect.runPromise(
      app.play().click(HtmlLocator.role("menuitem", { name: "Se déconnecter" })),
    );
    secondAccount = true;
    await app.signIn({ ...OWNER_CREDENTIALS, username: "member" });
    await app.waitFor(() =>
      Effect.runPromise(
        app
          .play()
          .expect(HtmlLocator.role("button", { name: "Menu du compte" }))
          .toExist(),
      ),
    );
    await openDiscovery();
    await Effect.runPromise(
      app.play().expect(selectionButton).toHaveAttribute("aria-expanded", "false"),
    );
  } finally {
    release.open();
  }

  await Effect.runPromise(app.play().click(selectionButton));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(Locator.className("weekly-mix"), HtmlLocator.role("status")))
        .toHaveText(/Aucun morceau de ta bibliothèque/),
    ),
  );
  await Effect.runPromise(
    app
      .play()
      .expect(HtmlLocator.role("button", { name: "Lire le mix" }))
      .toBeAbsent(),
  );
  expect(app.audio.streams).toEqual([]);
});

test("une déconnexion dans un autre onglet retire le mix déjà affiché", async () => {
  const mix = await fixtureMix();
  app.jar.intercept(
    (url) => url.pathname === "/api/v1/mixes/weekly",
    async () => Response.json(mix),
  );

  await openDiscovery();
  await Effect.runPromise(app.play().click(selectionButton));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("button", { name: "Lire le mix" }))
        .toExist(),
    ),
  );

  const csrf = app.jar.cookies.get("sonar_csrf");
  await app.jar.rawRequest("/sonar-api/api/v1/auth/logout", {
    method: "POST",
    ...(csrf === undefined ? {} : { headers: { "x-sonar-csrf": csrf } }),
  });
  await app.broadcastAuthChange();

  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(HtmlLocator.role("button", { name: "Lire le mix" }))
          .toBeAbsent();
        yield* app.play().expect(Locator.className("weekly-mix-tracks")).toBeAbsent();
      }),
    ),
  );
});
