import { CsrfEnvelope, Playlist, TrackList } from "@sonar/api-client/schemas";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  OWNER_CREDENTIALS,
  mountSonarApp,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;
let app: AppSession;

beforeEach(async () => {
  backend = await startSonarBackend();
  app = await mountSonarApp(backend, { url: "/login" });
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

const openPlaylist = async () => {
  const login = await app.jar.rawRequest("/sonar-api/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(OWNER_CREDENTIALS),
  });
  expect(login.status).toBe(200);
  const { csrfToken } = Schema.decodeUnknownSync(CsrfEnvelope)(await login.json());
  const library = await app.jar.rawRequest("/sonar-api/api/v1/tracks?limit=3");
  const { items } = Schema.decodeUnknownSync(TrackList)(await library.json());
  const [first, second, third] = items;
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error("Playlist order test requires three fixture tracks");
  }
  const response = await app.jar.rawRequest("/sonar-api/api/v1/playlists", {
    method: "POST",
    headers: { "content-type": "application/json", "x-sonar-csrf": csrfToken },
    body: JSON.stringify({
      name: "Ordre des morceaux",
      items: items.map((track) => ({ trackId: track.id })),
    }),
  });
  expect(response.status).toBe(201);
  const playlist = Schema.decodeUnknownSync(Playlist)(await response.json());
  await app.reload(`/playlists/${playlist.id}`);

  const rowTitleLocator = Locator.inside(
    Locator.className("playlist-row"),
    Locator.inside(Locator.className("title"), Locator.tag("span")),
  );
  const titles = () =>
    app
      .play()
      .root.all(rowTitleLocator)
      .map((node) => Locator.textOf(node));
  await app.waitFor(() => {
    expect(titles()).toEqual([first.title, second.title, third.title]);
  });
  return { playlist, first, second, third, titles };
};

test("keyboard move uses confirmed order, keeps focus and survives reload and playback", async () => {
  const { first, second, third, titles } = await openPlaylist();
  const moveUp = HtmlLocator.role("button", { name: `Monter ${second.title}` });
  const detail = Locator.className("playlist-detail");
  const status = Locator.inside(detail, HtmlLocator.role("status"));

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().focus(moveUp);
      yield* app.play().click(moveUp);
    }),
  );

  await app.waitFor(() => {
    expect(titles()).toEqual([second.title, first.title, third.title]);
  });
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().expect(moveUp).toHaveAttribute("aria-disabled", "true");
      yield* app.play().expect(status).toHaveText(`${second.title} déplacé en position 1.`);
    }),
  );

  await app.reload();
  await app.waitFor(() => {
    expect(titles()).toEqual([second.title, first.title, third.title]);
  });

  await Effect.runPromise(app.play().click(HtmlLocator.role("button", { name: "Lire" })));
  await app.waitFor(() =>
    Effect.runPromise(
      app.play().expect(Locator.className("player-title")).toHaveText(second.title),
    ),
  );
});

test("failed readback leaves order intact and retries GET without a second PATCH", async () => {
  const { playlist, first, second, third, titles } = await openPlaylist();
  const detail = Locator.className("playlist-detail");
  const status = Locator.inside(detail, HtmlLocator.role("status"));
  const moveDown = HtmlLocator.role("button", { name: `Descendre ${first.title}` });

  let patches = 0;
  let failedReadback = false;
  app.jar.intercept(
    (url, method) =>
      method === "PATCH" && url.pathname.startsWith(`/api/v1/playlists/${playlist.id}/items/`),
    async (_request, proceed) => {
      patches += 1;
      return proceed();
    },
  );
  app.jar.intercept(
    (url, method) =>
      method === "GET" &&
      url.pathname === `/api/v1/playlists/${playlist.id}/items` &&
      patches === 1 &&
      !failedReadback,
    async () => {
      failedReadback = true;
      return new Response(null, { status: 503 });
    },
    { times: 1 },
  );

  await Effect.runPromise(app.play().click(moveDown));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(status)
        .toHaveText(/Impossible de vérifier le nouvel ordre/),
    ),
  );
  expect(titles()).toEqual([first.title, second.title, third.title]);
  await Effect.runPromise(app.play().expect(moveDown).toHaveAttribute("aria-disabled", "true"));

  const retryButton = HtmlLocator.role("button", { name: "Recharger l’ordre" });
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().focus(retryButton);
      yield* app.play().click(retryButton);
    }),
  );
  await app.waitFor(() => {
    expect(titles()).toEqual([second.title, first.title, third.title]);
  });
  await Effect.runPromise(app.play().expect(status).toHaveText("Ordre actualisé."));
  expect(patches).toBe(1);
});

test("an ambiguous PATCH response requires readback before another move", async () => {
  const { playlist, first, second, third, titles } = await openPlaylist();
  const detail = Locator.className("playlist-detail");
  const status = Locator.inside(detail, HtmlLocator.role("status"));
  const moveDown = HtmlLocator.role("button", { name: `Descendre ${first.title}` });

  app.jar.intercept(
    (url, method) =>
      method === "PATCH" && url.pathname === `/api/v1/playlists/${playlist.id}/items/${first.id}`,
    async (_request, proceed) => {
      const response = await proceed();
      expect(response.status).toBe(200);
      return new Response(null, { status: 503 });
    },
  );

  await Effect.runPromise(app.play().click(moveDown));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(status)
        .toHaveText(/Impossible de vérifier le nouvel ordre/),
    ),
  );
  expect(titles()).toEqual([first.title, second.title, third.title]);
  await Effect.runPromise(app.play().expect(moveDown).toHaveAttribute("aria-disabled", "true"));

  await Effect.runPromise(
    app.play().click(HtmlLocator.role("button", { name: "Recharger l’ordre" })),
  );
  await app.waitFor(() => {
    expect(titles()).toEqual([second.title, first.title, third.title]);
  });
});
