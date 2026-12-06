import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Schema } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import {
  CreateTag,
  FocusCreateInput,
  runTagRequest,
  ShowUndoDeleteTag,
  TagsMessage,
  TagsPage,
  UpdateTag,
} from "./tags.ts";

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
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(TagsPage, {});
        s.loaded("tags", [{ items: [], total: 0 }])
          .loaded("facets", { items: facets })
          .expect(Locator.text("Aucun tag. Commence par un genre ou une ambiance."))
          .toExist()
          .expect(Locator.attr("class", "two-col"))
          .toHaveCount(0)
          .click(HtmlLocator.role("button", { name: "Créer un tag" }))
          .expectMount(FocusCreateInput())
          .expect(HtmlLocator.label("Nom"))
          .toExist();
      }),
    ),
  );
});

test("tags: create derives slug from name, handles non-Latin fallback, requires non-empty name, and routes create failure", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagsPage, {});
        s.loaded("tags", [{ items: [], total: 0 }]);
        s.loaded("facets", { items: facets });

        s.send(TagsMessage.SubmittedCreate()).expectNone();
        expect(s.model.createError).toBe("Donne un nom au tag.");

        s.send(TagsMessage.UpdatedNewFacet({ facet: "mood" }));
        s.send(TagsMessage.UpdatedNewName({ name: "Été 2024" }));
        const created = { ...tag("ete-2024", { name: "Été 2024" }), facet: "mood" as const };
        s.send(TagsMessage.SubmittedCreate())
          .expectExact(CreateTag.make({ facet: "mood", slug: "ete-2024", name: "Été 2024" }))
          .resolve(
            CreateTag,
            TagsMessage.FailedCreateTag({ message: "Ce tag existe déjà dans cette catégorie." }),
          );
        expect(s.model.createError).toBe("Ce tag existe déjà dans cette catégorie.");
        expect(s.model.message).toBe("");

        s.send(TagsMessage.SubmittedCreate())
          .expectExact(CreateTag.make({ facet: "mood", slug: "ete-2024", name: "Été 2024" }))
          .resolve(CreateTag, TagsMessage.SucceededCreateTag({ tag: created }))
          .expectExact(ShowToast.make({ message: "Tag « Été 2024 » créé.", tone: "success" }))
          .resolve(ShowToast, Component.noop);

        const decodeSlug = Schema.decodeUnknownSync(Schema.Struct({ slug: Schema.String }));

        s.send(TagsMessage.UpdatedNewName({ name: "日本語" }));
        s.send(TagsMessage.SubmittedCreate()).expectExact(CreateTag);
        const firstSlug = decodeSlug(s.pending[0]?.command.args).slug;
        expect(firstSlug).toMatch(/^tag-[a-z0-9]+$/);
        s.resolve(CreateTag, TagsMessage.FailedCreateTag({ message: "err" }));

        s.send(TagsMessage.UpdatedNewName({ name: "한국어" }));
        s.send(TagsMessage.SubmittedCreate()).expectExact(CreateTag);
        const secondSlug = decodeSlug(s.pending[0]?.command.args).slug;
        expect(secondSlug).toMatch(/^tag-[a-z0-9]+$/);
        expect(secondSlug).not.toBe(firstSlug);
        s.resolve(CreateTag, TagsMessage.FailedCreateTag({ message: "err" }));
      }),
    ),
  );
});

test("tags: update rejects empty name inline, confirms delete, and handles errors", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const t1 = tag("t1");
        const s = yield* Story.make(TagsPage, {});
        s.loaded("tags", [{ items: [t1], total: 1 }]);
        s.loaded("facets", { items: facets });

        s.send(TagsMessage.ClickedTag({ tag: t1 }));
        expect(s.model.name).toBe("T1");

        s.send(TagsMessage.UpdatedName({ name: "   " }));
        s.send(TagsMessage.ClickedSave()).expectNone();
        expect(s.model.editError).toBe("Donne un nom au tag.");

        s.send(TagsMessage.UpdatedName({ name: "Nouveau" }));
        expect(s.model.editError).toBe("");
        s.send(TagsMessage.ClickedSave()).expectExact(UpdateTag);
        expect(s.pending[0]?.command.args).toMatchObject({
          action: "updateName",
          tagId: "t1",
          name: "Nouveau",
        });
        s.resolve(UpdateTag, TagsMessage.FailedTagAction({ message: "nope" }));
        expect(s.model.message).toBe("nope");

        s.send(TagsMessage.DiscardedDraft());
        expect(s.model.name).toBe("T1");

        s.send(TagsMessage.ClickedRemoveTag()).expectNone();
        expect(s.model.confirmDelete).toBe(true);

        s.send(TagsMessage.ConfirmedRemoveTag()).expectExact(UpdateTag);
        expect(s.pending[0]?.command.args).toMatchObject({
          action: "remove",
          tagId: "t1",
        });
        s.resolve(UpdateTag, TagsMessage.SucceededTagDelete())
          .expectExact(
            ShowUndoDeleteTag.make({
              facet: t1.facet,
              slug: t1.slug,
              name: t1.name,
              color: t1.color,
            }),
          )
          .resolve(ShowUndoDeleteTag, Component.noop);
        expect(s.model.selected).toBeNull();
      }),
    ),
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
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const parent = tag("p1", { name: "Électro" });
        const other = tag("p2", { name: "House" });
        const child = tag("c1", { name: "Synthwave", aliases: ["retrowave"], parents: ["p1"] });
        const s = yield* HtmlScene.make(TagsPage, {});
        s.loaded("tags", [{ items: [parent, other, child], total: 3 }])
          .loaded("facets", { items: facets })
          .expect(Locator.text("1 synonyme · dans Électro"))
          .toExist()
          .click(HtmlLocator.role("button", { name: /Synthwave/ }))
          .expect(HtmlLocator.role("option", { name: "Genre · House" }))
          .toHaveCount(1)
          .expect(HtmlLocator.role("option", { name: "Genre · Électro" }))
          .toHaveCount(0);
      }),
    ),
  );
});
