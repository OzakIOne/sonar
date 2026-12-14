// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { label, role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { runTagRequest, TagsPage } from "./tags.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const tag = (
  id: string,
  overrides: Partial<{ name: string; aliases: Array<string>; parents: Array<string> }> = {},
) => ({
  id,
  facet: "genre" as const,
  slug: id,
  name: overrides.name ?? id.toUpperCase(),
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: overrides.parents ?? [],
  aliases: overrides.aliases ?? [],
  createdAt: "",
});

const facets = [
  { name: "genre" as const, valueType: "enum" as const, multiValued: true, tagCount: 1 },
  { name: "mood" as const, valueType: "enum" as const, multiValued: true, tagCount: 0 },
];

test("tags: empty state hides list box and opens create form on CTA", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 });
  vi.spyOn(api.tags, "facets").mockResolvedValue({
    items: facets,
    total: facets.length,
    limit: 50,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagsPage({}), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Aucun tag. Commence par un genre ou une ambiance.")).toBeVisible;
        expect(scene.root.querySelector(".two-col")).toBeNull();
        yield* scene.click(role("button", { name: "Créer un tag" }));
        yield* scene.expect(label("Nom")).toBeVisible;
        yield* scene.expect(label("Nom")).toBeFocused;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tags: create derives slug from name, requires non-empty name, and handles create failure", async () => {
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [], total: 0, limit: 100, offset: 0 });
  vi.spyOn(api.tags, "facets").mockResolvedValue({
    items: facets,
    total: facets.length,
    limit: 50,
    offset: 0,
  });
  const created = { ...tag("ete-2024", { name: "Été 2024" }), facet: "mood" as const };
  const createSpy = vi
    .spyOn(api.tags, "create")
    .mockRejectedValueOnce(
      new SonarApiError({ status: 409, code: "slug_conflict", detail: "conflict", problem: null }),
    )
    .mockResolvedValueOnce(created);

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagsPage({}), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.click(role("button", { name: "Créer un tag" }));
        yield* scene.click(role("button", { name: "Créer un tag" }));
        yield* scene.expect(text("Donne un nom au tag.")).toBeVisible;

        yield* scene.select(label("Catégorie"), "mood");
        yield* scene.type(label("Nom"), "Été 2024");
        yield* scene.click(role("button", { name: "Créer un tag" }));
        yield* scene.expect(text("Ce tag existe déjà dans cette catégorie.")).toBeVisible;

        yield* scene.click(role("button", { name: "Créer un tag" }));
        expect(createSpy).toHaveBeenCalledWith(
          expect.objectContaining({ facet: "mood", slug: "ete-2024", name: "Été 2024" }),
        );
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tags: update rejects empty name inline, confirms delete, and handles errors", async () => {
  const t1 = tag("t1");
  vi.spyOn(api.tags, "list").mockResolvedValue({ items: [t1], total: 1, limit: 100, offset: 0 });
  vi.spyOn(api.tags, "facets").mockResolvedValue({
    items: facets,
    total: facets.length,
    limit: 50,
    offset: 0,
  });
  const updateSpy = vi
    .spyOn(api.tags, "update")
    .mockRejectedValueOnce(
      new SonarApiError({ status: 500, code: "err", detail: "nope", problem: null }),
    );
  const removeSpy = vi.spyOn(api.tags, "remove").mockResolvedValue(undefined);

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagsPage({}), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.click(role("button", { name: /T1/ }));
        const editNameInput = scene.root.querySelector<HTMLInputElement>(
          '.tags-editor-card input[aria-label="Nom"]',
        );
        expect(editNameInput?.value).toBe("T1");

        if (editNameInput !== null) {
          editNameInput.value = "   ";
          editNameInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
        yield* scene.click(role("button", { name: "Enregistrer" }));
        yield* scene.expect(text("Donne un nom au tag.")).toBeVisible;
        expect(updateSpy).not.toHaveBeenCalled();

        if (editNameInput !== null) {
          editNameInput.value = "Nouveau";
          editNameInput.dispatchEvent(new Event("input", { bubbles: true }));
        }
        yield* scene.click(role("button", { name: "Enregistrer" }));
        expect(updateSpy).toHaveBeenCalledWith("t1", { name: "Nouveau", color: null });
        yield* scene.expect(text("L'enregistrement a échoué. Réessaie.")).toBeVisible;

        yield* scene.click(role("button", { name: "Supprimer ce tag" }));
        yield* scene.click(role("button", { name: "Supprimer" }).in(role("dialog")));
        expect(removeSpy).toHaveBeenCalledWith("t1");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("tags: SonarApiError codes map to specific translated messages through Effect.tryPromise", async () => {
  const mapCode = (code: string) =>
    Effect.runPromise(
      runTagRequest({
        run: () =>
          Promise.reject(new SonarApiError({ status: 409, code, detail: code, problem: null })),
        onSuccess: () => "ok",
        onFailure: (message) => message,
      }),
    );

  expect(await mapCode("slug_conflict")).toBe("Ce tag existe déjà dans cette catégorie.");
  expect(await mapCode("alias_conflict")).toBe("Ce tag existe déjà dans cette catégorie.");
  expect(await mapCode("parent_cycle")).toBe("Ce parent créerait une boucle.");
  expect(await mapCode("unexpected")).toBe("L'enregistrement a échoué. Réessaie.");
});

test("tags scene: hides zero counts, formats aliases and parents, and filters assigned parents out of picker", async () => {
  const parent = tag("p1", { name: "Électro" });
  const other = tag("p2", { name: "House" });
  const child = tag("c1", { name: "Synthwave", aliases: ["retrowave"], parents: ["p1"] });
  vi.spyOn(api.tags, "list").mockResolvedValue({
    items: [parent, other, child],
    total: 3,
    limit: 100,
    offset: 0,
  });
  vi.spyOn(api.tags, "facets").mockResolvedValue({
    items: facets,
    total: facets.length,
    limit: 50,
    offset: 0,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(TagsPage({}), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("1 synonyme · dans Électro")).toBeVisible;
        yield* scene.click(role("button", { name: /Synthwave/ }));
        yield* scene.expect(role("option", { name: "Genre · House" })).toBeVisible;
        yield* scene.expect(role("option", { name: "Genre · Électro" })).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
