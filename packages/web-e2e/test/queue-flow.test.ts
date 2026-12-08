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
  await app.signIn();
});

afterEach(async () => {
  await app.dispose();
  await backend.dispose();
});

test("parcours complet sans souris sur la file et réorganisation par glisser-déposer", async () => {
  await app.goto("/library");
  const firstPlay = nth(HtmlLocator.role("button", { name: /Lire / }), 0);
  await app.waitFor(() => Effect.runPromise(app.play().expect(firstPlay).toExist()));
  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().focus(firstPlay);
      yield* app.play().click(firstPlay);
    }),
  );
  await app.waitFor(() =>
    Effect.runPromise(app.play().expect(Locator.className("player")).toExist()),
  );

  await app.goto("/queue");
  expect(app.router().location().url).toBe("/queue");

  const upNextRows = Locator.inside(
    Locator.inside(HtmlLocator.role("region", { name: /À suivre/ }), HtmlLocator.role("list")),
    HtmlLocator.role("listitem"),
  );
  await app.waitFor(() => {
    expect(app.play().root.all(upNextRows).length).toBeGreaterThanOrEqual(2);
  });

  const titleAt = (index: number) =>
    app.play().root.all(upNextRows)[index]?.attrs?.["data-queue-title"];
  const beforeFirst = titleAt(0);
  const beforeSecond = titleAt(1);
  expect(beforeFirst).toBeTruthy();
  expect(beforeSecond).toBeTruthy();
  expect(beforeFirst).not.toBe(beforeSecond);

  await Effect.runPromise(
    Effect.gen(function* () {
      yield* app.play().focus(nth(upNextRows, 0));
      yield* app.play().keydown(nth(upNextRows, 0), "ArrowDown", { alt: true });
    }),
  );
  await app.waitFor(() => {
    expect(titleAt(0)).toBe(beforeSecond);
    expect(titleAt(1)).toBe(beforeFirst);
  });

  const moveUpButton = Locator.inside(
    nth(upNextRows, 1),
    HtmlLocator.role("button", { name: /^Monter / }),
  );
  await Effect.runPromise(app.play().click(moveUpButton));
  await app.waitFor(() => {
    expect(titleAt(0)).toBe(beforeFirst);
    expect(titleAt(1)).toBe(beforeSecond);
  });
});
