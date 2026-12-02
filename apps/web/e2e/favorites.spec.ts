import { expect, test, type Page } from "@playwright/test";

const openTracks = async (page: Page) => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
  await page.goto("/library");
  await page.getByRole("searchbox").fill("nuit");
  await expect(page.getByText(/^2 morceaux\b/)).toBeVisible();
};

const favoriteRoute = "**/api/v1/tracks/*/favorite";

const gate = () => {
  let resume: (() => void) | undefined;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return { wait, open: () => resume?.() };
};

test("un favori au clavier reste en cours après un changement de piste et survit au rechargement", async ({
  page,
}) => {
  await openTracks(page);
  const player = page.locator(".player");
  const title = player.locator(".player-title");
  const favorite = player.getByRole("button", { name: "Favori", exact: true });
  const first = page.getByRole("button", { name: "Lire Nuit Blanche", exact: true });
  const second = page.getByRole("button", { name: "Lire Nuit Blanche (Remix)", exact: true });
  const release = gate();
  await page.route(favoriteRoute, async (route) => {
    if (route.request().method() === "PUT") await release.wait;
    await route.continue();
  });

  await first.click();
  await player.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await favorite.focus();
  try {
    await page.keyboard.press("Space");
    await expect(favorite).toHaveAttribute("aria-busy", "true");
    await expect(favorite).toBeDisabled();
    await expect(favorite).toBeFocused();
    await expect(favorite).toHaveAttribute("aria-pressed", "false");

    await second.click();
    await expect(title).toHaveText("Nuit Blanche (Remix)");
    await player.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(favorite).toHaveAttribute("aria-pressed", "false");
    await expect(favorite).toBeEnabled();

    await first.click();
    await expect(title).toHaveText("Nuit Blanche");
    await player.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(favorite).toHaveAttribute("aria-pressed", "false");
    await expect(favorite).toBeDisabled();
  } finally {
    release.open();
  }
  await expect(favorite).toHaveAttribute("aria-pressed", "true");

  await page.reload();
  await expect(title).toHaveText("Nuit Blanche");
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
});

test("un échec laisse le favori confirmé intact et permet de réessayer", async ({ page }) => {
  await openTracks(page);
  await page.getByRole("button", { name: "Lire Nuit Blanche", exact: true }).click();
  const player = page.locator(".player");
  await player.getByRole("button", { name: "Pause", exact: true }).click();
  const favorite = player.getByRole("button", { name: "Favori", exact: true });
  const reject = gate();
  await page.route(
    favoriteRoute,
    async (route) => {
      await reject.wait;
      await route.fulfill({ status: 503 });
    },
    { times: 1 },
  );
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  try {
    await favorite.click();
    await expect(favorite).toBeDisabled();
    await expect(favorite).toBeFocused();
  } finally {
    reject.open();
  }
  await expect(page.getByText("Impossible de modifier le favori.")).toBeVisible();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
  await expect(favorite).toBeEnabled();
  await expect(favorite).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(favorite).toHaveAttribute("aria-pressed", "true");
  await favorite.click();
  await expect(favorite).toHaveAttribute("aria-pressed", "false");
});

test.describe("sur téléphone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("le favori est utilisable depuis la feuille de lecture", async ({ page }) => {
    await openTracks(page);
    await page.getByRole("button", { name: "Lire Nuit Blanche", exact: true }).click();
    const mini = page.locator(".player-mini");
    await mini.getByRole("button", { name: "Pause", exact: true }).click();
    await expect(mini.getByRole("button", { name: "Favori", exact: true })).toHaveCount(0);
    await mini.locator(".player-mini-open").click();
    const favorite = page
      .locator(".player-sheet")
      .getByRole("button", { name: "Favori", exact: true });
    await expect(favorite).toHaveAttribute("aria-pressed", "false");
    await favorite.click();
    await expect(favorite).toHaveAttribute("aria-pressed", "true");
    await favorite.click();
    await expect(favorite).toHaveAttribute("aria-pressed", "false");
  });
});
