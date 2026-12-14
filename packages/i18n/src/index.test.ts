import { expect, test } from "vitest";
import { catalogs, createTranslator, translate } from "./index.ts";

test("fr and en expose exactly the same keys", () => {
  expect(Object.keys(catalogs.en).sort()).toEqual(Object.keys(catalogs.fr).sort());
});

test("interpolates parameters and keeps unknown placeholders visible", () => {
  expect(translate({ locale: "fr", key: "search.empty", params: { query: "nuit" } })).toBe(
    "Aucun résultat pour « nuit ».",
  );
  expect(translate({ locale: "fr", key: "error.generic" })).toBe("Échec : {code}");
});

test("translator is bound to a locale", () => {
  const en = createTranslator("en");
  expect(en("player.play")).toBe("Play");
  expect(en("offline.size", { size: "2 Go", limit: "10 Go" })).toBe("2 Go of 10 Go");
});
