import { beforeAll, expect, test } from "vitest";
import { en } from "./en.ts";
import { fr } from "./fr.ts";
import { createTranslator, loadLocale, translate } from "./index.ts";

beforeAll(async () => {
  await Promise.all([loadLocale("fr"), loadLocale("en")]);
});

test("fr and en expose exactly the same keys", () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(fr).sort());
});

test("interpolates parameters and keeps unknown placeholders visible", () => {
  expect(translate({ locale: "fr", key: "search.empty", params: { query: "nuit" } })).toBe(
    "Aucun résultat pour « nuit ».",
  );
  expect(translate({ locale: "fr", key: "error.generic" })).toBe("Échec : {code}");
});

test("translator is bound to a locale", () => {
  const english = createTranslator("en");
  expect(english("player.play")).toBe("Play");
  expect(english("offline.size", { size: "2 Go", limit: "10 Go" })).toBe("2 Go of 10 Go");
});
