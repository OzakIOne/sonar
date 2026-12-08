import { Effect } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  makeFakeNotifications,
  mountSonarApp,
  nth,
  startSonarBackend,
  type SonarBackend,
} from "./harness.ts";

const notificationsPanel = HtmlLocator.role("region", {
  name: "Notifications de changement de piste",
});
const panelStatus = Locator.inside(notificationsPanel, HtmlLocator.role("status"));

let backend: SonarBackend;

beforeEach(async () => {
  backend = await startSonarBackend();
});

afterEach(async () => {
  await backend.dispose();
});

test("les notifications s'activent, survivent au rechargement et notifient les changements de piste", async () => {
  const notifications = makeFakeNotifications({ initial: "default", onRequest: "granted" });
  const app = await mountSonarApp(backend, { url: "/login", notifications });
  try {
    await app.signIn();
    await app.goto("/settings");
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(panelStatus).toHaveText("Désactivées.")),
    );
    expect(notifications.requests).toBe(0);

    await Effect.runPromise(
      app
        .play()
        .click(Locator.inside(notificationsPanel, HtmlLocator.role("switch", { name: "Activer" }))),
    );
    await app.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* app.play().expect(panelStatus).toHaveText("Activées.");
          yield* app
            .play()
            .expect(
              Locator.inside(
                notificationsPanel,
                HtmlLocator.role("switch", { name: "Désactiver" }),
              ),
            )
            .toExist();
        }),
      ),
    );

    await app.reload();
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(panelStatus).toHaveText("Activées.")),
    );

    await app.goto("/library");
    const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
    await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
    await Effect.runPromise(app.play().click(firstPlay));
    const titleNode = Locator.inside(
      Locator.className("player"),
      Locator.className("player-title"),
    );
    await app.waitFor(() => Effect.runPromise(app.play().expect(titleNode).toExist()));
    const firstTitle = Locator.textOf(app.play().root.get(titleNode));

    await Effect.runPromise(
      app
        .play()
        .click(
          nth(
            Locator.inside(
              Locator.className("player"),
              HtmlLocator.role("button", { name: /^Suivant/ }),
            ),
            0,
          ),
        ),
    );
    await app.waitFor(() => {
      expect(Locator.textOf(app.play().root.get(titleNode))).not.toBe(firstTitle);
    });
    const secondTitle = Locator.textOf(app.play().root.get(titleNode));

    expect(notifications.sent.map((item) => item.title)).toEqual([firstTitle, secondTitle]);
    expect(
      notifications.sent.every((item) => item.tag === "sonar-now-playing" && item.silent),
    ).toBe(true);

    await app.goto("/settings");
    await app.waitFor(() => Effect.runPromise(app.play().expect(notificationsPanel).toExist()));
    await Effect.runPromise(
      app
        .play()
        .click(
          Locator.inside(notificationsPanel, HtmlLocator.role("switch", { name: "Désactiver" })),
        ),
    );
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(panelStatus).toHaveText("Désactivées.")),
    );
    await app.reload();
    await app.waitFor(() =>
      Effect.runPromise(app.play().expect(panelStatus).toHaveText("Désactivées.")),
    );
  } finally {
    await app.dispose();
  }
});

test("un refus navigateur garde les notifications désactivées", async () => {
  const notifications = makeFakeNotifications({ initial: "default", onRequest: "denied" });
  const app = await mountSonarApp(backend, { url: "/login", notifications });
  try {
    await app.signIn();
    await app.goto("/settings");
    await app.waitFor(() => Effect.runPromise(app.play().expect(notificationsPanel).toExist()));
    const toggle = Locator.inside(
      notificationsPanel,
      HtmlLocator.role("switch", { name: "Activer" }),
    );
    await Effect.runPromise(app.play().click(toggle));
    await app.waitFor(() =>
      Effect.runPromise(
        Effect.gen(function* () {
          yield* app
            .play()
            .expect(panelStatus)
            .toHaveText(/Refusées dans le navigateur/);
          yield* app.play().expect(toggle).toBeDisabled();
        }),
      ),
    );
  } finally {
    await app.dispose();
  }
});
