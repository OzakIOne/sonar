import { AlbumList, CsrfEnvelope, Playlist, TrackList } from "@sonar/api-client/schemas";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  OWNER_CREDENTIALS,
  mountSonarApp,
  nth,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

type FixtureTrack = (typeof TrackList.Type)["items"][number];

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

const signInApi = async () => {
  const login = await app.jar.rawRequest("/sonar-api/api/v1/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(OWNER_CREDENTIALS),
  });
  expect(login.status).toBe(200);
  const csrfToken = Schema.decodeUnknownSync(CsrfEnvelope)(await login.json()).csrfToken;
  await app.reload("/");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "Accueil" }))
        .toExist(),
    ),
  );
  return csrfToken;
};

const albumTracks = async () => {
  const albums = Schema.decodeUnknownSync(AlbumList)(
    await (await app.jar.rawRequest("/sonar-api/api/v1/albums?limit=10&sort=title")).json(),
  ).items;
  const [first, second] = albums;
  if (first === undefined || second === undefined) throw new Error("Needs two fixture albums");
  const tracksOf = async (albumId: string) =>
    Schema.decodeUnknownSync(TrackList)(
      await (
        await app.jar.rawRequest(`/sonar-api/api/v1/tracks?albumId=${albumId}&limit=50`)
      ).json(),
    ).items.toSorted((left, right) => (left.trackNo ?? 0) - (right.trackNo ?? 0));
  return {
    album: first,
    tracks: await tracksOf(first.id),
    other: await tracksOf(second.id),
  };
};

const createPlaylist = async (options: {
  readonly csrfToken: string;
  readonly name: string;
  readonly tracks: ReadonlyArray<FixtureTrack>;
}) => {
  const response = await app.jar.rawRequest("/sonar-api/api/v1/playlists", {
    method: "POST",
    headers: { "content-type": "application/json", "x-sonar-csrf": options.csrfToken },
    body: JSON.stringify({
      name: options.name,
      items: options.tracks.map((track) => ({ trackId: track.id })),
    }),
  });
  expect(response.status).toBe(201);
  return Schema.decodeUnknownSync(Playlist)(await response.json());
};

const queueBadge = Locator.inside(
  Locator.className("player-side"),
  Locator.className("player-btn-badge"),
);

test("autoplay prolonge une file d'un seul morceau avec des morceaux proches", async () => {
  const csrfToken = await signInApi();
  const { tracks } = await albumTracks();
  const [seed] = tracks;
  if (seed === undefined) throw new Error("Needs an album track");
  const playlist = await createPlaylist({ csrfToken, name: "P7 autoplay", tracks: [seed] });

  await app.goto(`/playlists/${playlist.id}`);
  const playBtn = HtmlLocator.role("button", { name: "Lire" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(playBtn).toExist()));
  await Effect.runPromise(app.play().click(playBtn));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.className("player-title")).toHaveText(seed.title)),
  );
  await app.waitFor(() => {
    const count = Number(Locator.textOf(app.play().root.get(queueBadge)));
    expect(count).toBeGreaterThan(1);
  });
});

test("la radio d'un album mélange l'album et des morceaux d'ailleurs", async () => {
  const csrfToken = await signInApi();
  const { album, tracks, other } = await albumTracks();
  const [outsider] = other;
  if (outsider === undefined) throw new Error("Needs a second album track");
  await createPlaylist({ csrfToken, name: "P7 radio", tracks: [...tracks, outsider] });

  await app.goto(`/albums/${album.id}`);
  const moreBtn = HtmlLocator.role("button", { name: "Plus d'actions" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(moreBtn).toExist()));
  await Effect.runPromise(app.play().click(moreBtn));
  const radioItem = HtmlLocator.role("menuitem", { name: "Lancer la radio" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(radioItem).toExist()));
  await Effect.runPromise(app.play().click(radioItem));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Radio lancée")).toExist()),
  );

  await app.goto("/queue");
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text(outsider.title)).toExist()),
  );
});

test("garder un album hors-ligne puis le retirer", async () => {
  await signInApi();
  app.jar.intercept(
    (url) => /^\/api\/v1\/download\/[^/]+$/.test(url.pathname),
    async () =>
      new Response(new Uint8Array([1, 2, 3, 4]), {
        status: 200,
        headers: { "content-type": "audio/flac" },
      }),
  );
  const { album, tracks } = await albumTracks();

  await app.goto(`/albums/${album.id}`);
  const moreBtn = HtmlLocator.role("button", { name: "Plus d'actions" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(moreBtn).toExist()));
  await Effect.runPromise(app.play().click(moreBtn));
  await Effect.runPromise(
    app.play().click(HtmlLocator.role("menuitem", { name: "Garder hors-ligne" })),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.text(`${tracks.length} morceaux gardés hors-ligne`))
        .toExist(),
    ),
  );

  await app.goto("/offline");
  for (const track of tracks) {
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(Locator.text(track.title)).toExist()),
    );
  }

  await app.goto(`/albums/${album.id}`);
  await app.waitFor(() => Effect.runPromise(app.play().expect(moreBtn).toExist()));
  await Effect.runPromise(app.play().click(moreBtn));
  await Effect.runPromise(
    app.play().click(HtmlLocator.role("menuitem", { name: "Retirer du hors-ligne" })),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.text(`${tracks.length} morceaux retirés du hors-ligne`))
        .toExist(),
    ),
  );
});

test("ajouter le morceau en cours à une nouvelle playlist depuis la barre de lecture", async () => {
  await signInApi();
  const { album, tracks } = await albumTracks();
  const [first] = tracks;
  if (first === undefined) throw new Error("Needs an album track");

  await app.goto(`/albums/${album.id}`);
  const playBtn = HtmlLocator.role("button", { name: "Lire" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(playBtn).toExist()));
  await Effect.runPromise(app.play().click(playBtn));
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.className("player-title")).toHaveText(first.title)),
  );
  await Effect.runPromise(app.play().click(nth(HtmlLocator.role("button", { name: "Pause" }), 0)));
  const current = Locator.textOf(app.play().root.get(Locator.className("player-title")));

  await Effect.runPromise(
    app
      .play()
      .click(
        Locator.inside(
          Locator.className("player-now"),
          HtmlLocator.role("button", { name: /^Ajouter à une playlist/ }),
        ),
      ),
  );
  const dialog = HtmlLocator.role("dialog", { name: /^Ajouter à une playlist/ });
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(
            Locator.inside(
              dialog,
              HtmlLocator.role("heading", { name: /^Ajouter à une playlist/ }),
            ),
          )
          .toExist();
        yield* app
          .play()
          .expect(Locator.inside(dialog, Locator.text(current)))
          .toExist();
      }),
    ),
  );
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app
        .play()
        .type(
          Locator.inside(dialog, HtmlLocator.role("textbox", { name: "Nouvelle playlist" })),
          "P7 depuis le dock",
        );
      yield* app
        .play()
        .click(Locator.inside(dialog, HtmlLocator.role("button", { name: "Nouvelle playlist" })));
    }),
  );

  await app.waitFor(() => {
    expect(app.router().location().url).toMatch(/^\/playlists\//);
  });
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(HtmlLocator.role("heading", { name: "P7 depuis le dock" }))
        .toExist(),
    ),
  );
  const rowTitleLocator = Locator.inside(
    Locator.className("playlist-row"),
    Locator.inside(Locator.className("title"), Locator.tag("span")),
  );
  await app.waitFor(() => {
    expect(
      app
        .play()
        .root.all(rowTitleLocator)
        .map((node) => Locator.textOf(node)),
    ).toEqual([current]);
  });
});

test("l'historique montre l'écoute du jour", async () => {
  const csrfToken = await signInApi();
  const { tracks } = await albumTracks();
  const [played] = tracks;
  if (played === undefined) throw new Error("Needs an album track");

  const scrobble = await app.jar.rawRequest("/sonar-api/api/v1/scrobbles", {
    method: "POST",
    headers: { "content-type": "application/json", "x-sonar-csrf": csrfToken },
    body: JSON.stringify({
      trackId: played.id,
      playedAt: new Date().toISOString(),
      durationPlayedMs: played.durationMs,
      source: "web",
    }),
  });
  expect(scrobble.status).toBe(201);

  await app.goto("/history");
  await app.waitFor(() =>
    Effect.runPromise(
      Effect.gen(function* () {
        yield* app
          .play()
          .expect(HtmlLocator.role("heading", { name: "Aujourd'hui" }))
          .toExist();
        yield* app.play().expect(Locator.text(played.title)).toExist();
      }),
    ),
  );
});
