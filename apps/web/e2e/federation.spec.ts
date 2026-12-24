import { env } from "node:process";
import { expect, test } from "@playwright/test";

import { expectNoSeriousViolations, signIn } from "./helpers.ts";

const backendUrl = `http://127.0.0.1:${env["SONAR_E2E_BACKEND_PORT"] ?? "8080"}`;

test("créer un accès, relier ce serveur à lui-même est refusé, puis révoquer", async ({ page }) => {
  await page.goto("/login");
  await signIn(page);
  await page.goto("/settings");
  const section = page.getByRole("region", { name: "Serveurs reliés" });
  await expect(section).toBeVisible();

  const grantName = section.locator("#federation-grant-name");
  await grantName.fill("MacBook");
  await grantName.press("Enter");
  const tokenBox = section.locator(".settings-federation-token");
  const token = (await tokenBox.locator("code").textContent()) ?? "";
  expect(token.length).toBeGreaterThan(20);
  await expect(section.getByRole("listitem").filter({ hasText: "MacBook" })).toBeVisible();
  await expectNoSeriousViolations(page, "serveurs reliés");

  await section.locator("#federation-peer-name").fill("Moi");
  await section.locator("#federation-peer-url").fill(backendUrl);
  await section.locator("#federation-peer-token").fill(token);
  await section.locator("#federation-peer-token").press("Enter");
  await expect(section.getByRole("alert")).toHaveText("C'est l'adresse de ce serveur.");
  await expect(section.locator("#federation-peer-token")).toHaveValue(token);

  await tokenBox.getByRole("button", { name: "Fermer" }).click();
  await expect(tokenBox).toHaveCount(0);
  await expect(section.getByText(token)).toHaveCount(0);

  await section
    .getByRole("listitem")
    .filter({ hasText: "MacBook" })
    .getByRole("button", { name: "Révoquer" })
    .click();
  await page.getByRole("button", { name: "Oui, révoquer" }).click();
  await expect(section.getByRole("listitem").filter({ hasText: "MacBook" })).toHaveCount(0);
});
