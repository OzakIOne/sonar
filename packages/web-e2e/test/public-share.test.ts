import { Effect } from "effect";
import { afterEach, beforeEach, expect, test } from "vitest";
import {
  HtmlLocator,
  Locator,
  mountSonarApp,
  nth,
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

test("un lien de partage public rend une page HTML avec métadonnées Open Graph sans connexion", async () => {
  await app.signIn();
  await app.goto("/library");

  let sharePath = "";
  app.jar.intercept(
    (url, method) => method === "POST" && url.pathname === "/api/v1/shares",
    async (_request, proceed) => {
      const response = await proceed();
      expect(response.status).toBe(201);
      const clone = response.clone();
      const raw: unknown = await clone.json();
      if (
        typeof raw === "object" &&
        raw !== null &&
        "path" in raw &&
        typeof raw.path === "string"
      ) {
        sharePath = raw.path;
      }
      return response;
    },
  );

  const moreButtons = HtmlLocator.role("button", { name: /Plus d'actions pour / });
  await app.waitFor(() => {
    expect(app.play().root.all(moreButtons).length).toBeGreaterThan(0);
  });
  await Effect.runPromise(app.play().click(nth(moreButtons, 0)));

  const shareItem = HtmlLocator.role("menuitem", { name: "Partager le lien public" });
  await app.waitFor(() => Effect.runPromise(app.play().expect(shareItem).toExist()));
  await Effect.runPromise(app.play().click(shareItem));

  await app.waitFor(() => {
    expect(sharePath).toMatch(/^\/share\/[A-Za-z0-9_-]+$/);
  });
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.text("Lien public créé")).toExist()),
  );

  const anonymousResponse = await backend.handler(new Request(`http://sonar.test${sharePath}`));
  expect(anonymousResponse.status).toBe(200);
  const html = await anonymousResponse.text();
  expect(html).toContain('property="og:type" content="music.song"');
  const ogTitleMatch = /property="og:title" content="([^"]+)"/.exec(html);
  const ogTitle = ogTitleMatch?.[1] ?? "";
  expect(ogTitle.length).toBeGreaterThan(0);
  expect(html).toContain(`<h1>${ogTitle}</h1>`);
  expect(html).toContain("Partagé via Sonar");
});
