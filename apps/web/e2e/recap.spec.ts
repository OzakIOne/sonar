import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { CsrfEnvelope, TrackList } from "@sonar/api-client/schemas";
import { Schema } from "effect";

const PNG_SIGNATURE = "89504e470d0a1a0a";

test("le récapitulatif annuel classe l'écoute et s'exporte en PNG 9:16", async ({ page }) => {
  const login = await page.request.post("/sonar-api/api/v1/auth/login", {
    data: { username: "owner", password: "correct horse" },
  });
  expect(login.status(), await login.text()).toBe(200);
  const csrfToken = Schema.decodeUnknownSync(CsrfEnvelope)(await login.json()).csrfToken;
  const [played] = Schema.decodeUnknownSync(TrackList)(
    await (await page.request.get("/sonar-api/api/v1/tracks?limit=1&sort=title")).json(),
  ).items;
  if (played === undefined) throw new Error("Recap needs a fixture track");
  for (const offsetMs of [0, 1_000]) {
    const scrobble = await page.request.post("/sonar-api/api/v1/scrobbles", {
      headers: { "x-sonar-csrf": csrfToken },
      data: {
        trackId: played.id,
        playedAt: new Date(Date.now() - offsetMs).toISOString(),
        durationPlayedMs: played.durationMs,
        source: "web",
      },
    });
    expect(scrobble.status(), await scrobble.text()).toBe(201);
  }

  await page.goto("/history");
  await page.getByRole("link", { name: "Mon année" }).click();
  await expect(page).toHaveURL(/\/recap$/);
  const year = new Date().getFullYear();
  await expect(page.getByRole("heading", { name: `Mon année ${year}` })).toBeVisible();
  const card = page.getByRole("article", { name: `Carte du récapitulatif ${year}` });
  await expect(card.getByRole("region", { name: "Top morceaux" })).toContainText(played.title);

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Télécharger l'image" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe(`sonar-recap-${year}.png`);
  const image = await readFile(await download.path());
  expect(image.subarray(0, 8).toString("hex")).toBe(PNG_SIGNATURE);
  expect({ width: image.readUInt32BE(16), height: image.readUInt32BE(20) }).toStrictEqual({
    width: 1080,
    height: 1920,
  });

  await page.getByRole("link", { name: `Année précédente ${year - 1}` }).click();
  await expect(page).toHaveURL(new RegExp(`/recap\\?year=${year - 1}$`));
  await expect(page.getByText(`Aucune écoute en ${year - 1}`)).toBeVisible();
});
