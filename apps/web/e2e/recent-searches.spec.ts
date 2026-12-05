import { expect, test, type Page } from "@playwright/test";
import { Me } from "@sonar/api-client/schemas";
import { Schema } from "effect";

const recent = (page: Page) => page.getByRole("region", { name: "Recherches récentes" });
const terms = (page: Page) => recent(page).getByRole("list").getByRole("button");
const search = (page: Page) => page.getByRole("searchbox", { name: "Recherche" });
const submit = (page: Page) =>
  page.getByRole("search", { name: "Morceaux" }).getByRole("button", { name: "Rechercher" });
const signOut = async (page: Page) => {
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("button", { name: "Se connecter" })).toBeVisible();
};

const signIn = async (page: Page, username = "owner") => {
  await page.getByLabel("Identifiant").fill(username);
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

const openLibrary = async (page: Page) => {
  await page.getByRole("link", { name: "Morceaux", exact: true }).first().click();
  await expect(search(page)).toBeVisible();
};

test.beforeEach(async ({ page }) => {
  await page.goto("/login");
  await signIn(page);
});

test("la recherche en direct ne s’enregistre pas ; validation, rappel et effacement persistent", async ({
  page,
}) => {
  const tagId = "018bcfe5-8f4a-7c3e-9b2a-4d5e6f7a8b9d";
  const filters = () => new URL(page.url()).searchParams;
  const literalTerm = "<b>horizon</b>";
  await page.goto(`/library?q=lien&sort=artist&tagId=${tagId}`);
  await expect(search(page)).toHaveValue("lien");
  await expect(recent(page)).toHaveCount(0);
  await search(page).fill("frappe seule");
  await expect(page.getByText("Rien ne correspond")).toBeVisible();
  await expect.poll(() => filters().get("q")).toBe("frappe seule");
  await page.reload();
  await expect(search(page)).toHaveValue("frappe seule");
  await expect(recent(page)).toHaveCount(0);
  await search(page).fill("horizon");
  await search(page).press("Enter");
  await expect(terms(page)).toHaveText(["horizon"]);
  await search(page).fill(literalTerm);
  await submit(page).click();
  await expect(terms(page)).toHaveText([literalTerm, "horizon"]);
  await expect(recent(page).locator("b")).toHaveCount(0);
  await page.reload();
  await expect(terms(page)).toHaveText([literalTerm, "horizon"]);
  await recent(page).getByRole("button", { name: "horizon", exact: true }).press("Enter");
  await expect(search(page)).toHaveValue("horizon");
  await expect(page.getByText("Aucun résultat pour « horizon ».")).toBeVisible();
  await expect(terms(page)).toHaveText(["horizon", literalTerm]);
  await expect.poll(() => filters().get("q")).toBe("horizon");
  expect(filters().get("sort")).toBe("artist");
  expect(filters().get("tagId")).toBe(tagId);
  const urlBeforeClear = page.url();
  await recent(page)
    .getByRole("button", { name: "Effacer les recherches récentes" })
    .press("Enter");
  await expect(recent(page)).toHaveCount(0);
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toHaveValue("horizon");
  expect(page.url()).toBe(urlBeforeClear);
  await page.reload();
  await expect(search(page)).toHaveValue("horizon");
  await expect(recent(page)).toHaveCount(0);
});

test("la déconnexion masque l’historique et seul le même compte le retrouve", async ({ page }) => {
  await openLibrary(page);
  await search(page).fill("privé");
  await search(page).press("Enter");
  await expect(terms(page)).toHaveText(["privé"]);
  const otherTab = await page.context().newPage();
  await otherTab.goto("/");
  await signOut(otherTab);
  await expect(recent(page)).toHaveCount(0);
  await otherTab.close();

  await expect(page.getByRole("link", { name: "Se connecter" }).first()).toBeVisible();
  await page.goto("/login");
  const loginPath = "**/api/v1/auth/login";
  await page.route(loginPath, async (route) => {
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
  await signIn(page, "member");
  await expect(page.getByText("member", { exact: true })).toBeVisible();
  await openLibrary(page);
  await expect(recent(page)).toHaveCount(0);
  await search(page).fill("autre compte");
  await search(page).press("Enter");
  await expect(terms(page)).toHaveText(["autre compte"]);
  await signOut(page);
  await page.unroute(loginPath);
  await signIn(page);
  await openLibrary(page);
  await expect(terms(page)).toHaveText(["privé"]);
});

test("la recherche reste utilisable quand le stockage est refusé", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get: () => {
        throw new DOMException("Denied", "SecurityError");
      },
    });
  });
  await page.goto("/library");
  await search(page).fill("introuvable");
  await search(page).press("Enter");
  await expect(page.getByText("Rien ne correspond")).toBeVisible();
  await expect(recent(page)).toHaveCount(0);
  await expect.poll(() => new URL(page.url()).searchParams.get("q")).toBe("introuvable");
});

test("confirmer une composition ne valide pas la recherche", async ({ page }) => {
  await openLibrary(page);
  const query = () => new URL(page.url()).searchParams.get("q");
  const cdp = await page.context().newCDPSession(page);
  try {
    await search(page).focus();
    await cdp.send("Input.imeSetComposition", { text: "よる", selectionStart: 2, selectionEnd: 2 });
    await expect.poll(query).toBe("よる");
    await search(page).press("Enter");
    await cdp.send("Input.insertText", { text: "夜" });
    await expect(search(page)).toHaveValue("夜");
    await expect.poll(query).toBe("夜");
    await expect(recent(page)).toHaveCount(0);
  } finally {
    await cdp.detach();
  }
  await search(page).evaluate((input) => {
    if (!(input instanceof HTMLInputElement)) return;
    input.value = "夜空";
    input.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 229, bubbles: true }),
    );
    input.form?.requestSubmit();
    input.dispatchEvent(new KeyboardEvent("keyup", { key: "Enter", code: "Enter", bubbles: true }));
  });
  await expect(search(page)).toHaveValue("夜空");
  await expect.poll(query).toBe("夜空");
  await expect(recent(page)).toHaveCount(0);
  await search(page).press("Enter");
  await expect(terms(page)).toHaveText(["夜空"]);
});

test("un effacement refusé conserve les termes et peut être réessayé", async ({ page }) => {
  await openLibrary(page);
  await search(page).fill("horizon");
  await search(page).press("Enter");
  await expect(terms(page)).toHaveText(["horizon"]);
  await page.evaluate(() => {
    const storage = window.localStorage;
    Object.defineProperty(window, "localStorage", {
      value: {
        getItem: storage.getItem.bind(storage),
        setItem: storage.setItem.bind(storage),
        removeItem: (key: string) => {
          if (
            key.startsWith("sonar:library:recent-searches:") &&
            sessionStorage.getItem("deny-recent-delete")
          ) {
            throw new DOMException("Denied", "SecurityError");
          }
          storage.removeItem(key);
        },
      },
    });
    sessionStorage.setItem("deny-recent-delete", "true");
  });
  const clear = recent(page).getByRole("button", { name: "Effacer les recherches récentes" });
  const before = page.url();
  await clear.press("Enter");
  await expect(recent(page).getByRole("alert")).toHaveText(
    "Impossible d’effacer les recherches récentes. Réessaie.",
  );
  await expect(terms(page)).toHaveText(["horizon"]);
  await expect(clear).toBeFocused();
  expect(page.url()).toBe(before);
  await page.evaluate(() => sessionStorage.removeItem("deny-recent-delete"));
  await clear.press("Enter");
  await expect(recent(page)).toHaveCount(0);
  await expect(search(page)).toHaveValue("horizon");
  await page.reload();
  await expect(search(page)).toHaveValue("horizon");
  await expect(recent(page)).toHaveCount(0);
});

test("le filtrage reste actif pendant la vérification de session sans perdre le focus", async ({
  page,
}) => {
  let release: (() => void) | undefined;
  const sessionGate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/v1/auth/me", async (route) => {
    await sessionGate;
    await route.continue();
  });
  try {
    await page.goto("/library");
    await expect(
      page.getByText("Vérification de la session avant d’activer l’historique…"),
    ).toBeVisible();
    await expect(submit(page)).toBeDisabled();
    await search(page).fill("session lente");
    await search(page).press("Enter");
    await expect(page.getByText("Aucun résultat pour « session lente ».")).toBeVisible();
    await expect(search(page)).toBeFocused();
  } finally {
    release?.();
  }
  await expect(submit(page)).toBeEnabled();
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toHaveValue("session lente");
  await expect(recent(page)).toHaveCount(0);
  await search(page).press("Enter");
  await expect(terms(page)).toHaveText(["session lente"]);
});
