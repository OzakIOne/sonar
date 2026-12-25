import { Effect } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  mountSonarApp,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

let backend: SonarBackend;
let app: AppSession;

beforeEach(async () => {
  backend = await startSonarBackend();
  app = await mountSonarApp(backend, { url: "/login" });
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

test("créer un accès, relier ce serveur à lui-même est refusé, puis révoquer", async () => {
  await app.signIn();
  await app.goto("/settings");

  const section = HtmlLocator.role("region", { name: "Serveurs reliés" });
  const grantName = Locator.inside(section, Locator.attr("id", "federation-grant-name"));
  await app.waitFor(() => Effect.runPromise(app.play().expect(grantName).toExist()));

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(grantName, "MacBook");
      yield* app.play().submit(grantName);
    }),
  );

  const tokenBox = Locator.inside(section, Locator.className("settings-federation-token"));
  const tokenCode = Locator.inside(tokenBox, Locator.tag("code"));
  await app.waitFor(() => Effect.runPromise(app.play().expect(tokenCode).toExist()));
  const token = Locator.textOf(app.play().root.get(tokenCode)).trim();
  expect(token.length).toBeGreaterThan(20);

  const grantsList = Locator.inside(section, HtmlLocator.role("list", { name: "Accès donnés" }));
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(grantsList, Locator.text("MacBook")))
        .toExist(),
    ),
  );

  const peerName = Locator.inside(section, Locator.attr("id", "federation-peer-name"));
  const peerUrl = Locator.inside(section, Locator.attr("id", "federation-peer-url"));
  const peerToken = Locator.inside(section, Locator.attr("id", "federation-peer-token"));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().type(peerName, "Moi");
      yield* app.play().type(peerUrl, "http://127.0.0.1:8080");
      yield* app.play().type(peerToken, token);
      yield* app.play().submit(peerToken);
    }),
  );

  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(section, HtmlLocator.role("alert")))
        .toHaveText("C'est l'adresse de ce serveur."),
    ),
  );
  await Effect.runPromise(app.play().expect(peerToken).toHaveValue(token));

  await Effect.runPromise(
    app.play().click(Locator.inside(tokenBox, HtmlLocator.role("button", { name: "Fermer" }))),
  );
  await Effect.runPromise(app.play().expect(tokenBox).toBeAbsent());
  await Effect.runPromise(
    app
      .play()
      .expect(Locator.inside(section, Locator.text(token)))
      .toBeAbsent(),
  );

  await Effect.runPromise(
    app.play().click(Locator.inside(grantsList, HtmlLocator.role("button", { name: "Révoquer" }))),
  );
  const dialog = HtmlLocator.role("alertdialog");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(dialog, HtmlLocator.role("button", { name: "Oui, révoquer" })))
        .toExist(),
    ),
  );
  await Effect.runPromise(
    app.play().click(Locator.inside(dialog, HtmlLocator.role("button", { name: "Oui, révoquer" }))),
  );
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(grantsList, Locator.text("MacBook")))
        .toBeAbsent(),
    ),
  );
});
