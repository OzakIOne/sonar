import { createHash, randomBytes } from "node:crypto";
import { Effect, Schema } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  mountSonarApp,
  startSonarBackend,
  type AppSession,
  type SonarBackend,
} from "./harness.ts";

const PingEnvelope = Schema.Struct({
  "subsonic-response": Schema.Struct({
    status: Schema.Literals(["ok", "failed"]),
    error: Schema.optional(Schema.Struct({ code: Schema.Number })),
  }),
});
const decodePing = Schema.decodeUnknownSync(PingEnvelope);

const ping = async (options: {
  readonly app: AppSession;
  readonly username: string;
  readonly password: string;
}) => {
  const salt = randomBytes(8).toString("hex");
  const token = createHash("md5")
    .update(options.password + salt)
    .digest("hex");
  const query = new URLSearchParams({
    u: options.username,
    t: token,
    s: salt,
    v: "1.16.1",
    c: "sonar-e2e",
    f: "json",
  });
  const response = await options.app.jar.rawRequest(
    `/sonar-api/rest/ping.view?${query.toString()}`,
  );
  return decodePing(await response.json())["subsonic-response"];
};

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

test("un mot de passe Subsonic généré dans les réglages ouvre /rest puis se révoque", async () => {
  await app.signIn();
  await app.goto("/settings");

  const panel = HtmlLocator.role("region", { name: "Clients Subsonic" });
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(panel, HtmlLocator.role("status")))
        .toHaveText("Aucun mot de passe généré."),
    ),
  );
  await Effect.runPromise(
    app
      .play()
      .expect(Locator.inside(panel, Locator.text("owner")))
      .toExist(),
  );

  await Effect.runPromise(
    app
      .play()
      .click(
        Locator.inside(panel, HtmlLocator.role("button", { name: "Générer un mot de passe" })),
      ),
  );
  const secretLocator = Locator.inside(panel, Locator.attr("id", "subsonic-password"));
  await app.waitFor(() => Effect.runPromise(app.play().expect(secretLocator).toExist()));
  const password = Locator.textOf(app.play().root.get(secretLocator));
  expect(password).toMatch(/^[A-Za-z0-9_-]{24}$/);
  await Effect.runPromise(
    app
      .play()
      .expect(Locator.inside(panel, HtmlLocator.role("status")))
      .toHaveText(/^Généré le /),
  );

  await Effect.runPromise(
    app.play().click(Locator.inside(panel, HtmlLocator.role("button", { name: "Copier" }))),
  );
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Mot de passe copié.")).toExist()),
  );
  expect(app.clipboard.text).toBe(password);

  expect(await ping({ app, username: "owner", password })).toEqual({ status: "ok" });

  await app.reload();
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(panel, HtmlLocator.role("status")))
        .toHaveText(/^Généré le /),
    ),
  );
  await Effect.runPromise(app.play().expect(secretLocator).toBeAbsent());

  await Effect.runPromise(
    app.play().click(Locator.inside(panel, HtmlLocator.role("button", { name: "Révoquer" }))),
  );
  const dialog = HtmlLocator.role("alertdialog");
  await app.waitFor(() =>
    Effect.runPromise(
      app
        .play()
        .expect(Locator.inside(dialog, Locator.text("Révoquer le mot de passe Subsonic ?")))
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
        .expect(Locator.inside(panel, HtmlLocator.role("status")))
        .toHaveText("Aucun mot de passe généré."),
    ),
  );

  const revoked = await ping({ app, username: "owner", password });
  expect(revoked.status).toBe("failed");
  expect(revoked.error?.code).toBe(40);
});
