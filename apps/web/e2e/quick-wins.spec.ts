import { expect, test, type Page } from "@playwright/test";
import { AlbumList, CsrfEnvelope, Playlist, TrackList } from "@sonar/api-client/schemas";
import { Schema } from "effect";

type FixtureTrack = (typeof TrackList.Type)["items"][number];

const signIn = async (page: Page) => {
  const login = await page.request.post("/sonar-api/api/v1/auth/login", {
    data: { username: "owner", password: "correct horse" },
  });
  expect(login.status(), await login.text()).toBe(200);
  return Schema.decodeUnknownSync(CsrfEnvelope)(await login.json()).csrfToken;
};

const albumTracks = async (page: Page) => {
  const albums = Schema.decodeUnknownSync(AlbumList)(
    await (await page.request.get("/sonar-api/api/v1/albums?limit=10&sort=title")).json(),
  ).items;
  const [first, second] = albums;
  if (first === undefined || second === undefined) throw new Error("P7 needs two fixture albums");
  const tracksOf = async (albumId: string) =>
    Schema.decodeUnknownSync(TrackList)(
      await (await page.request.get(`/sonar-api/api/v1/tracks?albumId=${albumId}&limit=50`)).json(),
    ).items.toSorted((left, right) => (left.trackNo ?? 0) - (right.trackNo ?? 0));
  return {
    album: first,
    tracks: await tracksOf(first.id),
    other: await tracksOf(second.id),
  };
};

const createPlaylist = async (options: {
  readonly page: Page;
  readonly csrfToken: string;
  readonly name: string;
  readonly tracks: ReadonlyArray<FixtureTrack>;
}) => {
  const response = await options.page.request.post("/sonar-api/api/v1/playlists", {
    headers: { "x-sonar-csrf": options.csrfToken },
    data: { name: options.name, items: options.tracks.map((track) => ({ trackId: track.id })) },
  });
  expect(response.status()).toBe(201);
  return Schema.decodeUnknownSync(Playlist)(await response.json());
};

const queueBadge = (page: Page) => page.locator(".player-side .player-btn-badge");

test("autoplay prolonge une file d'un seul morceau avec des morceaux proches", async ({ page }) => {
  const csrfToken = await signIn(page);
  const { tracks } = await albumTracks(page);
  const [seed] = tracks;
  if (seed === undefined) throw new Error("P7 needs an album track");
  const playlist = await createPlaylist({ page, csrfToken, name: "P7 autoplay", tracks: [seed] });
  await page.goto(`/playlists/${playlist.id}`);
  await page.getByRole("button", { name: "Lire", exact: true }).click();
  await expect(page.locator(".player-title")).toHaveText(seed.title);
  await expect.poll(async () => Number(await queueBadge(page).textContent())).toBeGreaterThan(1);
});

test("la radio d'un album mélange l'album et des morceaux d'ailleurs", async ({ page }) => {
  const csrfToken = await signIn(page);
  const { album, tracks, other } = await albumTracks(page);
  const [outsider] = other;
  if (outsider === undefined) throw new Error("P7 needs a second album track");
  await createPlaylist({ page, csrfToken, name: "P7 radio", tracks: [...tracks, outsider] });
  await page.goto(`/albums/${album.id}`);
  await page.getByRole("button", { name: "Plus d'actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Lancer la radio" }).click();
  await expect(page.getByText(/Radio lancée \(\d+ morceaux\)/)).toBeVisible();
  await page.goto("/queue");
  await expect(page.getByText(outsider.title).first()).toBeVisible();
});

test("garder un album hors-ligne puis le retirer", async ({ page }) => {
  await signIn(page);
  const { album, tracks } = await albumTracks(page);
  await page.goto(`/albums/${album.id}`);
  await page.getByRole("button", { name: "Plus d'actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Garder hors-ligne" }).click();
  await expect(page.getByText(`${tracks.length} morceaux gardés hors-ligne`)).toBeVisible();
  await page.goto("/offline");
  for (const track of tracks) await expect(page.getByText(track.title).first()).toBeVisible();
  await page.goto(`/albums/${album.id}`);
  await page.getByRole("button", { name: "Plus d'actions", exact: true }).click();
  await page.getByRole("menuitem", { name: "Retirer du hors-ligne" }).click();
  await expect(page.getByText(`${tracks.length} morceaux retirés du hors-ligne`)).toBeVisible();
});

test("ajouter le morceau en cours à une nouvelle playlist depuis la barre de lecture", async ({
  page,
}) => {
  await signIn(page);
  const { album, tracks } = await albumTracks(page);
  const [first] = tracks;
  if (first === undefined) throw new Error("P7 needs an album track");
  await page.goto(`/albums/${album.id}`);
  await page.getByRole("button", { name: "Lire", exact: true }).click();
  await expect(page.locator(".player-title")).toHaveText(first.title);
  await page.getByRole("button", { name: "Pause", exact: true }).first().click();
  const current = (await page.locator(".player-title").textContent()) ?? "";
  await page.locator(".player-now").getByRole("button", { name: "Ajouter à une playlist" }).click();
  const dialog = page.getByRole("dialog", { name: "Ajouter à une playlist" });
  await expect(dialog.getByRole("heading", { name: "Ajouter à une playlist" })).toBeVisible();
  await expect(dialog.getByText(current)).toBeVisible();
  await dialog.getByRole("textbox", { name: "Nouvelle playlist" }).fill("P7 depuis le dock");
  await dialog.getByRole("button", { name: "Nouvelle playlist" }).click();
  await expect(page).toHaveURL(/\/playlists\//);
  await expect(page.getByRole("heading", { name: "P7 depuis le dock" })).toBeVisible();
  await expect(page.locator(".playlist-row .title > span")).toHaveText([current]);
});

test("l'historique montre l'écoute du jour", async ({ page }) => {
  const csrfToken = await signIn(page);
  const { tracks } = await albumTracks(page);
  const [played] = tracks;
  if (played === undefined) throw new Error("P7 needs an album track");
  const scrobble = await page.request.post("/sonar-api/api/v1/scrobbles", {
    headers: { "x-sonar-csrf": csrfToken },
    data: {
      trackId: played.id,
      playedAt: new Date().toISOString(),
      durationPlayedMs: played.durationMs,
      source: "web",
    },
  });
  expect(scrobble.status(), await scrobble.text()).toBe(201);
  await page.goto("/");
  await page.getByRole("link", { name: "Historique" }).first().click();
  await expect(page).toHaveURL(/\/history$/);
  await expect(page.getByRole("heading", { name: "Aujourd'hui" })).toBeVisible();
  await expect(page.getByText(played.title).first()).toBeVisible();
});
