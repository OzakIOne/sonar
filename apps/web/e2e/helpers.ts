import { AxeBuilder } from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

export type Credentials = {
  readonly username: string;
  readonly password: string;
};

export const ownerCredentials: Credentials = {
  username: "owner",
  password: "correct horse",
};

export const signIn = async (
  page: Page,
  credentials: Credentials = ownerCredentials,
): Promise<void> => {
  await page.getByLabel("Identifiant").fill(credentials.username);
  await page.getByLabel("Mot de passe").fill(credentials.password);
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

export const gate = () => {
  let openGate: (() => void) | undefined;
  const wait = new Promise<void>((resolve) => {
    openGate = resolve;
  });
  return { wait, open: () => openGate?.() };
};

export const playbackState = (page: Page) =>
  page.evaluate(() => navigator.mediaSession.playbackState);

export const expectNoSeriousViolations = async (page: Page, label?: string): Promise<void> => {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).analyze();
  const serious = results.violations
    .filter((violation) => violation.impact === "critical" || violation.impact === "serious")
    .map((violation) => ({ id: violation.id, nodes: violation.nodes.map((node) => node.target) }));
  expect(serious, label).toEqual([]);
};
