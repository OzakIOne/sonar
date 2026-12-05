import { expect, test, type Page } from "@playwright/test";
import { Me, TrackList, WeeklyMix } from "@sonar/api-client/schemas";
import { Schema } from "effect";

const weekStart = "2026-11-30T00:00:00Z";
const weeklyPath = "**/api/v1/mixes/weekly";
const streamPath = /\/api\/v1\/stream\//;
const selection = (page: Page) => page.getByRole("button", { name: "Voir la sélection" });

const gate = () => {
  let release: (() => void) | undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, resolve: () => release?.() };
};

const signIn = async (page: Page, username = "owner") => {
  await page.getByLabel("Identifiant").fill(username);
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

const openDiscovery = async (page: Page) => {
  await page.getByRole("link", { name: "Découvrir", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Mon mix de la semaine" })).toBeVisible();
};

const fixtureMix = async (page: Page) => {
  const response = await page.request.get("/sonar-api/api/v1/tracks?limit=3&sort=title");
  expect(response.ok()).toBe(true);
  const tracks = Schema.decodeUnknownSync(TrackList)(await response.json()).items.toReversed();
  expect(tracks).toHaveLength(3);
  return {
    state: "ready",
    weekStart,
    items: tracks.map((track) => ({
      id: track.id,
      title: track.title,
      artistNames: track.artists.map((artist) => artist.name),
      coverId: track.coverId,
      durationMs: track.durationMs,
    })),
  } satisfies typeof WeeklyMix.Type;
};

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await signIn(page);
});

test("la carte charge à la demande sans lecture puis lance la file dans l’ordre du mix", async ({
  page,
}) => {
  const mix = await fixtureMix(page);
  let requests = 0;
  const streams: string[] = [];
  const release = gate();
  page.on("request", (request) => {
    if (streamPath.test(request.url())) streams.push(request.url());
  });
  await page.route(weeklyPath, async (route) => {
    requests += 1;
    await release.promise;
    await route.fulfill({ json: mix });
  });
  await openDiscovery(page);
  expect(requests).toBe(0);
  const providerSearch = page.getByRole("searchbox", { name: "Rechercher chez un fournisseur" });
  await providerSearch.fill("sonar");
  await selection(page).focus();
  await page.keyboard.press("Enter");
  try {
    await expect(page.getByRole("progressbar", { name: "Chargement du mix…" })).toBeVisible();
  } finally {
    release.resolve();
  }
  await expect(page.locator(".weekly-mix-tracks li .title span")).toHaveText(
    mix.items.map((track) => track.title),
  );
  await expect(providerSearch).toHaveValue("sonar");
  expect(requests).toBe(1);
  expect(streams).toEqual([]);
  await page.getByRole("button", { name: "Lire le mix" }).click();
  const [first, ...rest] = mix.items;
  if (first === undefined) throw new Error("Missing fixture mix track");
  await expect.poll(() => streams.at(0)).toContain(`/stream/${first.id}`);
  await page.getByRole("link", { name: "File d'attente" }).first().click();
  await expect(page.getByRole("region", { name: /À suivre/ }).getByRole("listitem")).toHaveCount(
    rest.length,
  );
  expect(
    await page
      .getByRole("region", { name: /À suivre/ })
      .getByRole("listitem")
      .evaluateAll((rows) => rows.map((row) => row.getAttribute("data-queue-title"))),
  ).toEqual(rest.map((track) => track.title));
});

test("l’erreur propose de réessayer et les deux états vides restent distincts", async ({
  page,
}) => {
  let requests = 0;
  await page.route(weeklyPath, async (route) => {
    requests += 1;
    if (requests === 1) {
      await route.fulfill({ status: 500, json: { code: "fixture_failure" } });
      return;
    }
    await route.fulfill({
      json: {
        state: "empty",
        weekStart,
        reason: requests === 2 ? "insufficient_signal" : "no_candidate",
      },
    });
  });
  await openDiscovery(page);
  await selection(page).click();
  const card = page.locator(".weekly-mix");
  await expect(card.getByRole("alert")).toHaveText(/Impossible de charger le mix/);
  await card.getByRole("button", { name: "Réessayer" }).click();
  await expect(card.getByRole("status")).toHaveText(/Pas encore assez d’écoutes/);
  await expect(card.getByRole("button", { name: "Lire le mix" })).toHaveCount(0);
  await card.getByRole("button", { name: "Masquer la sélection" }).click();
  await selection(page).click();
  await expect(card.getByRole("status")).toHaveText(/Aucun morceau de ta bibliothèque/);
  await expect(card.getByRole("button", { name: "Lire le mix" })).toHaveCount(0);
});

test("changer de compte écarte la sélection et une lecture en préparation", async ({ page }) => {
  const mix = await fixtureMix(page);
  const start = gate();
  const release = gate();
  let secondAccount = false;
  const streams: string[] = [];
  page.on("request", (request) => {
    if (streamPath.test(request.url())) streams.push(request.url());
  });
  await page.route(weeklyPath, (route) =>
    route.fulfill({
      json: secondAccount ? { state: "empty", weekStart, reason: "no_candidate" } : mix,
    }),
  );
  await page.route(/\/api\/v1\/tracks\/[^/?]+$/, async (route) => {
    start.resolve();
    await release.promise;
    await route.continue();
  });
  await page.route("**/api/v1/auth/login", async (route) => {
    const response = await route.fetch({
      postData: { username: "owner", password: "correct horse" },
    });
    const me = Schema.decodeUnknownSync(Me)(await response.json());
    await route.fulfill({
      response,
      json: {
        ...me,
        user: {
          ...me.user,
          id: "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9d",
          username: "member",
          role: "member",
        },
      },
    });
  });
  await openDiscovery(page);
  await selection(page).click();
  await page.getByRole("button", { name: "Lire le mix" }).click();
  try {
    await start.promise;
    await page.getByRole("button", { name: "Se déconnecter" }).click();
    secondAccount = true;
    await signIn(page, "member");
    await expect(page.getByText("member", { exact: true })).toBeVisible();
    await openDiscovery(page);
    await expect(selection(page)).toHaveAttribute("aria-expanded", "false");
  } finally {
    release.resolve();
  }
  await selection(page).click();
  await expect(page.locator(".weekly-mix").getByRole("status")).toHaveText(
    /Aucun morceau de ta bibliothèque/,
  );
  await expect(page.getByRole("button", { name: "Lire le mix" })).toHaveCount(0);
  expect(streams).toEqual([]);
});

test("une déconnexion dans un autre onglet retire le mix déjà affiché", async ({ page }) => {
  const mix = await fixtureMix(page);
  await page.route(weeklyPath, (route) => route.fulfill({ json: mix }));
  await openDiscovery(page);
  await selection(page).click();
  await expect(page.getByRole("button", { name: "Lire le mix" })).toBeVisible();

  const otherTab = await page.context().newPage();
  await otherTab.goto("/");
  await otherTab.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("button", { name: "Lire le mix" })).toHaveCount(0);
  await expect(page.locator(".weekly-mix-tracks")).toHaveCount(0);
});
