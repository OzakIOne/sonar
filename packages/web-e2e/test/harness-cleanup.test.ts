import { afterAll, expect, test } from "vitest";
import { mountSonarApp, startSonarBackend } from "./harness.ts";

const originalFetch = globalThis.fetch;
const backend = await startSonarBackend();

afterAll(async () => {
  await backend.dispose();
});

test.fails(
  "un test qui dépasse son délai avec une application montée",
  { timeout: 1_000 },
  async () => {
    await mountSonarApp(backend, { url: "/login" });
    await new Promise(() => undefined);
  },
);

test("le test suivant retrouve les globals d'origine", () => {
  expect(globalThis.fetch).toBe(originalFetch);
  expect(Reflect.get(globalThis, "Audio")).toBeUndefined();
});
