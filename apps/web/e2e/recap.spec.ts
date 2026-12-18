import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { CsrfEnvelope, TrackList } from "@sonar/api-client/schemas";
import { Schema } from "effect";

const PNG_SIGNATURE = "89504e470d0a1a0a";

test("le récapitulatif annuel s'exporte en PNG 9:16", async ({ page }) => {
  const login = await page.request.post("/sonar-api/api/v1/auth/login", {
    data: { username: "owner", password: "correct horse" },
  });
  expect(login.status(), await login.text()).toBe(200);
  const csrfToken = Schema.decodeUnknownSync(CsrfEnvelope)(await login.json()).csrfToken;
  const [played] = Schema.decodeUnknownSync(TrackList)(
    await (await page.request.get("/sonar-api/api/v1/tracks?limit=1&sort=title")).json(),
  ).items;
  if (played === undefined) throw new Error("Recap needs a fixture track");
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

  await page.goto("/recap");
  const year = new Date().getFullYear();
  await expect(page.getByRole("heading", { name: `Mon année ${year}` })).toBeVisible();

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
});
