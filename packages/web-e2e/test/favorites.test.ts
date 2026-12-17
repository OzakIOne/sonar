import { Effect } from "effect";
import { afterEach, beforeEach, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  makeGate,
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
  await app.goto("/library");
  const search = HtmlLocator.role("searchbox", { name: "Recherche" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(search).toExist()));
  await Effect.runPromise(app.play().type(search, "nuit"));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("2 morceaux")).toExist()),
  );
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

const playerBar = Locator.className("player");
const playerTitle = Locator.inside(playerBar, Locator.className("player-title"));
const favoriteButton = nth(
  Locator.inside(playerBar, HtmlLocator.role("button", { name: "Favori" })),
  0,
);
const pauseButton = nth(
  Locator.inside(playerBar, HtmlLocator.role("button", { name: "Pause" })),
  0,
);

test("un favori au clavier reste en cours après un changement de piste et survit au rechargement", async () => {
  const first = HtmlLocator.role("button", { name: "Lire Nuit Blanche" });
  const second = HtmlLocator.role("button", { name: "Lire Nuit Blanche (Remix)" });
  const release = makeGate();
  app.jar.intercept(
    (url, method) => method === "PUT" && /^\/api\/v1\/tracks\/[^/]+\/favorite$/.test(url.pathname),
    async (_request, proceed) => {
      await release.wait;
      return proceed();
    },
  );

  await Effect.runPromise(app.play().click(first));
  await app.waitFor(() => Effect.runPromise(app.play().expect(pauseButton).toExist()));
  await Effect.runPromise(app.play().click(pauseButton));
  await Effect.runPromise(
    app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "false"),
  );

  try {
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().focus(favoriteButton);
        yield* app.play().click(favoriteButton);
      }),
    );
    await app.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* app.play().expect(favoriteButton).toHaveAttribute("aria-busy", "true");
          yield* app.play().expect(favoriteButton).toHaveAttribute("aria-disabled", "true");
          yield* app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "true");
        }),
      ),
    );

    await Effect.runPromise(app.play().click(second));
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(playerTitle).toHaveText("Nuit Blanche (Remix)")),
    );
    await Effect.runPromise(app.play().click(pauseButton));
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "false");
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-disabled", false);
      }),
    );

    await Effect.runPromise(app.play().click(first));
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(playerTitle).toHaveText("Nuit Blanche")),
    );
    await Effect.runPromise(app.play().click(pauseButton));
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "true");
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-disabled", "true");
      }),
    );
  } finally {
    release.open();
  }

  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "true");
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-disabled", false);
      }),
    ),
  );

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(playerTitle).toHaveText("Nuit Blanche");
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "true");
      }),
    ),
  );

  await Effect.runPromise(app.play().click(favoriteButton));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "false")),
  );
});

test("un échec laisse le favori confirmé intact et permet de réessayer", async () => {
  await Effect.runPromise(
    app.play().click(HtmlLocator.role("button", { name: "Lire Nuit Blanche" })),
  );
  await app.waitFor(() => Effect.runPromise(app.play().expect(pauseButton).toExist()));
  await Effect.runPromise(app.play().click(pauseButton));

  const reject = makeGate();
  app.jar.intercept(
    (url) => /^\/api\/v1\/tracks\/[^/]+\/favorite$/.test(url.pathname),
    async () => {
      await reject.wait;
      return new Response(null, { status: 503 });
    },
    { times: 1 },
  );

  await Effect.runPromise(
    app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "false"),
  );
  try {
    await Effect.runPromise(app.play().click(favoriteButton));
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(favoriteButton).toHaveAttribute("aria-disabled", "true")),
    );
  } finally {
    reject.open();
  }

  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app.play().expect(Locator.text("Impossible de modifier le favori.")).toExist();
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "false");
        yield* app.play().expect(favoriteButton).toHaveAttribute("aria-disabled", false);
      }),
    ),
  );

  await Effect.runPromise(app.play().click(favoriteButton));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "true")),
  );
  await Effect.runPromise(app.play().click(favoriteButton));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(favoriteButton).toHaveAttribute("aria-pressed", "false")),
  );
});

test("le favori est utilisable depuis la feuille de lecture mobile", async () => {
  await Effect.runPromise(
    app.play().click(HtmlLocator.role("button", { name: "Lire Nuit Blanche" })),
  );
  const mini = Locator.className("player-mini");
  await app.waitFor(() => Effect.runPromise(app.play().expect(mini).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().click(Locator.inside(mini, HtmlLocator.role("button", { name: "Pause" })));
      yield* app
        .play()
        .expect(Locator.inside(mini, HtmlLocator.role("button", { name: "Favori" })))
        .toBeAbsent();
      yield* app.play().click(Locator.inside(mini, Locator.className("player-mini-open")));
    }),
  );

  const sheetFavorite = Locator.inside(
    Locator.className("player-sheet"),
    HtmlLocator.role("button", { name: "Favori" }),
  );
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(sheetFavorite).toHaveAttribute("aria-pressed", "false")),
  );
  await Effect.runPromise(app.play().click(sheetFavorite));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(sheetFavorite).toHaveAttribute("aria-pressed", "true")),
  );
  await Effect.runPromise(app.play().click(sheetFavorite));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(sheetFavorite).toHaveAttribute("aria-pressed", "false")),
  );
});
