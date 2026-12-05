import { createHash, randomBytes } from "node:crypto";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { Schema } from "effect";

const PingEnvelope = Schema.Struct({
  "subsonic-response": Schema.Struct({
    status: Schema.Literals(["ok", "failed"]),
    error: Schema.optional(Schema.Struct({ code: Schema.Number })),
  }),
});
const decodePing = Schema.decodeUnknownSync(PingEnvelope);

const signIn = async (page: Page) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

const ping = async ({
  page,
  username,
  password,
}: {
  page: Page;
  username: string;
  password: string;
}) => {
  const salt = randomBytes(8).toString("hex");
  const token = createHash("md5")
    .update(password + salt)
    .digest("hex");
  const query = new URLSearchParams({
    u: username,
    t: token,
    s: salt,
    v: "1.16.1",
    c: "sonar-e2e",
    f: "json",
  });
  const response = await page.request.get(`/sonar-api/rest/ping.view?${query.toString()}`);
  return decodePing(await response.json())["subsonic-response"];
};

const seriousViolations = async (page: Page) => {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  return results.violations
    .filter((violation) => violation.impact === "critical" || violation.impact === "serious")
    .map((item) => ({ id: item.id, nodes: item.nodes.map((node) => node.target) }));
};

test("un mot de passe Subsonic généré dans les réglages ouvre /rest puis se révoque", async ({
  page,
  context,
}) => {
  await signIn(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: new URL(page.url()).origin,
  });
  await page.goto("/settings");
  const panel = page.getByRole("region", { name: "Clients Subsonic" });
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText(new URL(page.url()).origin, { exact: true })).toBeVisible();
  await expect(panel.getByText("owner", { exact: true })).toBeVisible();
  await expect(panel.getByRole("status")).toHaveText("Aucun mot de passe généré.");

  await panel.getByRole("button", { name: "Générer un mot de passe" }).click();
  const secret = panel.locator("#subsonic-password");
  await expect(secret).toHaveText(/^[A-Za-z0-9_-]{24}$/);
  await expect(panel.getByText("il ne sera plus affiché")).toBeVisible();
  await expect(panel.getByRole("status")).toHaveText(/^Généré le /);
  const password = (await secret.textContent()) ?? "";
  expect(await seriousViolations(page)).toEqual([]);

  await panel.getByRole("button", { name: "Copier" }).click();
  await expect(page.getByText("Mot de passe copié.")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(password);

  expect(await ping({ page, username: "owner", password })).toEqual({ status: "ok" });

  await page.reload();
  await expect(panel.getByRole("status")).toHaveText(/^Généré le /);
  await expect(panel.locator("#subsonic-password")).toHaveCount(0);

  await panel.getByRole("button", { name: "Révoquer" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog.getByText("Révoquer le mot de passe Subsonic ?")).toBeVisible();
  await dialog.getByRole("button", { name: "Oui, révoquer" }).click();
  await expect(panel.getByRole("status")).toHaveText("Aucun mot de passe généré.");

  const revoked = await ping({ page, username: "owner", password });
  expect(revoked.status).toBe("failed");
  expect(revoked.error?.code).toBe(40);
});
