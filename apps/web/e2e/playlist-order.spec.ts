import { expect, test, type Page } from "@playwright/test";
import { CsrfEnvelope, Playlist, TrackList } from "@sonar/api-client/schemas";
import { Schema } from "effect";

const openPlaylist = async (page: Page) => {
  const login = await page.request.post("/sonar-api/api/v1/auth/login", {
    data: { username: "owner", password: "correct horse" },
  });
  expect(login.status(), await login.text()).toBe(200);
  const { csrfToken } = Schema.decodeUnknownSync(CsrfEnvelope)(await login.json());
  const library = await page.request.get("/sonar-api/api/v1/tracks?limit=3");
  const { items } = Schema.decodeUnknownSync(TrackList)(await library.json());
  const [first, second, third] = items;
  if (first === undefined || second === undefined || third === undefined) {
    throw new Error("Playlist order test requires three fixture tracks");
  }
  const response = await page.request.post("/sonar-api/api/v1/playlists", {
    headers: { "x-sonar-csrf": csrfToken },
    data: { name: "Ordre des morceaux", items: items.map((track) => ({ trackId: track.id })) },
  });
  expect(response.status()).toBe(201);
  const playlist = Schema.decodeUnknownSync(Playlist)(await response.json());
  await page.goto(`/playlists/${playlist.id}`);
  const titles = page.locator(".playlist-row .title > span");
  await expect(titles).toHaveText([first.title, second.title, third.title]);
  return { playlist, first, second, third, titles };
};

test("keyboard move uses confirmed order, keeps focus and survives reload and playback", async ({
  page,
}) => {
  const { first, second, third, titles } = await openPlaylist(page);
  const moveUp = page.getByRole("button", { name: `Monter ${second.title}`, exact: true });
  const status = page.locator(".playlist-detail").getByRole("status");
  await moveUp.focus();
  await page.keyboard.press("Enter");
  await expect(titles).toHaveText([second.title, first.title, third.title]);
  await expect(moveUp).toBeFocused();
  await expect(moveUp).toBeDisabled();
  await expect(status).toHaveCount(1);
  await expect(status).toHaveText(`${second.title} déplacé en position 1.`);
  await page.reload();
  await expect(titles).toHaveText([second.title, first.title, third.title]);
  await page.getByRole("button", { name: "Lire", exact: true }).click();
  await expect(page.locator(".player-title")).toHaveText(second.title);
});

test("failed readback leaves order intact and retries GET without a second PATCH", async ({
  page,
}) => {
  const { playlist, first, second, third, titles } = await openPlaylist(page);
  const status = page.locator(".playlist-detail").getByRole("status");
  const moveDown = page.getByRole("button", { name: `Descendre ${first.title}`, exact: true });
  let patches = 0;
  await page.route(
    `**/api/v1/playlists/${playlist.id}/items*`,
    async (route) => {
      if (patches === 1) {
        await route.fulfill({ status: 503 });
        return;
      }
      await route.continue();
    },
    { times: 1 },
  );
  await page.route(`**/api/v1/playlists/${playlist.id}/items/*`, async (route) => {
    if (route.request().method() === "PATCH") patches += 1;
    await route.continue();
  });
  await moveDown.click();
  await expect(status).toContainText("Impossible de vérifier le nouvel ordre");
  await expect(titles).toHaveText([first.title, second.title, third.title]);
  await expect(moveDown).toBeDisabled();
  await page.getByRole("button", { name: "Recharger l’ordre" }).focus();
  await page.keyboard.press("Enter");
  await expect(titles).toHaveText([second.title, first.title, third.title]);
  await expect(status).toHaveText("Ordre actualisé.");
  await expect(page.locator(".playlist-detail")).toBeFocused();
  expect(patches).toBe(1);
});

test("an ambiguous PATCH response requires readback before another move", async ({ page }) => {
  const { playlist, first, second, third, titles } = await openPlaylist(page);
  const status = page.locator(".playlist-detail").getByRole("status");
  const moveDown = page.getByRole("button", { name: `Descendre ${first.title}`, exact: true });
  await page.route(`**/api/v1/playlists/${playlist.id}/items/${first.id}`, async (route) => {
    const response = await route.fetch();
    expect(response.status()).toBe(200);
    await route.fulfill({ status: 503 });
  });
  await moveDown.click();
  await expect(status).toContainText("Impossible de vérifier le nouvel ordre");
  await expect(titles).toHaveText([first.title, second.title, third.title]);
  await expect(moveDown).toBeDisabled();
  await page.getByRole("button", { name: "Recharger l’ordre" }).click();
  await expect(titles).toHaveText([second.title, first.title, third.title]);
});
