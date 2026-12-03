import { expect, test, type Page } from "@playwright/test";

const PERM_KEY = "__sonar_test_notif_perm__";
const SENT_KEY = "__sonar_test_notif_sent__";
const REQUESTS_KEY = "__sonar_test_notif_requests__";

const notificationsPanel = (page: Page) =>
  page.getByRole("region", { name: "Notifications de changement de piste" });

const openSettings = async (page: Page): Promise<void> => {
  await page.getByRole("link", { name: "Réglages" }).first().click();
  await expect(notificationsPanel(page)).toBeVisible();
};

const login = async (page: Page): Promise<void> => {
  await page.goto("/login");
  await page.getByLabel("Identifiant").fill("owner");
  await page.getByLabel("Mot de passe").fill("correct horse");
  await page.getByRole("button", { name: "Se connecter" }).click();
  await expect(page.getByRole("heading", { name: "Accueil" })).toBeVisible();
};

const installFakeNotification = async (
  page: Page,
  options: { readonly initial: NotificationPermission; readonly onRequest: NotificationPermission },
): Promise<void> => {
  await page.addInitScript(
    ({ initial, onRequest, permKey, sentKey, requestsKey }) => {
      const readPermission = (): NotificationPermission => {
        const stored = window.sessionStorage.getItem(permKey);
        if (stored === "granted" || stored === "denied" || stored === "default") return stored;
        return initial;
      };
      class FakeNotification {
        static get permission(): NotificationPermission {
          return readPermission();
        }
        static async requestPermission(): Promise<NotificationPermission> {
          const count = Number(window.sessionStorage.getItem(requestsKey) ?? "0");
          window.sessionStorage.setItem(requestsKey, String(count + 1));
          window.sessionStorage.setItem(permKey, onRequest);
          return onRequest;
        }
        onclick: (() => void) | null = null;
        close(): void {}
        constructor(title: string, init?: NotificationOptions) {
          const raw = window.sessionStorage.getItem(sentKey);
          const list: Array<{ title: string; body: string; tag: string; silent: boolean }> = raw
            ? JSON.parse(raw)
            : [];
          list.push({
            title,
            body: init?.body ?? "",
            tag: init?.tag ?? "",
            silent: Boolean(init?.silent),
          });
          window.sessionStorage.setItem(sentKey, JSON.stringify(list));
        }
      }
      Object.defineProperty(window, "Notification", {
        configurable: true,
        writable: true,
        value: FakeNotification,
      });
    },
    { ...options, permKey: PERM_KEY, sentKey: SENT_KEY, requestsKey: REQUESTS_KEY },
  );
};

test("les notifications s'activent, survivent au rechargement et notifient les changements de piste", async ({
  page,
}) => {
  await installFakeNotification(page, { initial: "default", onRequest: "granted" });
  await login(page);
  await openSettings(page);

  const panel = notificationsPanel(page);
  const status = panel.getByRole("status");
  const toggle = panel.getByRole("button", { name: "Activer" });

  await expect(status).toHaveText("Désactivées.");
  const requestsBefore = await page.evaluate(
    (key) => Number(window.sessionStorage.getItem(key) ?? "0"),
    REQUESTS_KEY,
  );
  expect(requestsBefore).toBe(0);

  await toggle.click();
  await expect(status).toHaveText("Activées.");
  await expect(panel.getByRole("button", { name: "Désactiver" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("Activées.");

  await page.getByRole("link", { name: "Morceaux" }).first().click();
  await page.getByRole("button", { name: /Lire / }).first().click();
  await expect(page.locator(".player-title")).toBeVisible();
  const firstTitle = await page.locator(".player-title").innerText();
  await page.locator(".player").getByRole("button", { name: "Suivant" }).click();
  await expect(page.locator(".player-title")).not.toHaveText(firstTitle);
  const secondTitle = await page.locator(".player-title").innerText();

  const rawSent = await page.evaluate((key) => window.sessionStorage.getItem(key), SENT_KEY);
  const sent: Array<{ title: string; body: string; tag: string; silent: boolean }> = rawSent
    ? JSON.parse(rawSent)
    : [];
  expect(sent.map((item) => item.title)).toEqual([firstTitle, secondTitle]);
  expect(sent.every((item) => item.tag === "sonar-now-playing" && item.silent)).toBe(true);

  await openSettings(page);
  await panel.getByRole("button", { name: "Désactiver" }).click();
  await expect(panel.getByRole("status")).toHaveText("Désactivées.");
  await page.reload();
  await expect(panel.getByRole("status")).toHaveText("Désactivées.");
});

test("un refus navigateur garde les notifications désactivées", async ({ page }) => {
  await installFakeNotification(page, { initial: "default", onRequest: "denied" });
  await login(page);
  await openSettings(page);

  const panel = notificationsPanel(page);
  await panel.getByRole("button", { name: "Activer" }).click();
  await expect(panel.getByRole("status")).toHaveText(/Refusées dans le navigateur/);
  await expect(panel.getByRole("button", { name: "Activer" })).toBeDisabled();
});
