import { expect, test } from "vitest";
import { catalogs, createTranslator, translate } from "./index.ts";

test("fr and en expose exactly the same keys", () => {
  expect(Object.keys(catalogs.en).sort()).toEqual(Object.keys(catalogs.fr).sort());
});

test("interpolates parameters and keeps unknown placeholders visible", () => {
  expect(translate("fr", "search.empty", { query: "nuit" })).toBe("Aucun résultat pour « nuit ».");
  expect(translate("fr", "error.generic")).toBe("Échec : {code}");
});

test("translator is bound to a locale", () => {
  const en = createTranslator("en");
  expect(en("player.play")).toBe("Play");
  expect(en("offline.size", { size: "2 Go", limit: "10 Go" })).toBe("2 Go of 10 Go");
});
