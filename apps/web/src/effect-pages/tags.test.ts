import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { CreateTag, FocusCreateInput, TagsMessage, TagsPage, UpdateTag } from "./tags.ts";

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
        s.loaded("tags", { items: [] })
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

test("tags: create derives slug from name and requires non-empty name", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagsPage, {});
        s.loaded("tags", { items: [] });
        s.loaded("facets", { items: facets });

        s.send(TagsMessage.SubmittedCreate()).expectNone();
        expect(s.model.createError).toBe("Donne un nom au tag.");

        s.send(TagsMessage.UpdatedNewFacet({ facet: "mood" }));
        s.send(TagsMessage.UpdatedNewName({ name: "Été 2024" }));
        const created = { ...tag("ete-2024", { name: "Été 2024" }), facet: "mood" as const };
        s.send(TagsMessage.SubmittedCreate())
          .expectExact(CreateTag.make({ facet: "mood", slug: "ete-2024", name: "Été 2024" }))
          .resolve(CreateTag, TagsMessage.SucceededCreateTag({ tag: created }))
          .expectExact(ShowToast.make({ message: "Tag « Été 2024 » créé.", tone: "success" }))
          .resolve(ShowToast, Component.noop);
      }),
    ),
  );
});

test("tags: update, confirm delete, and error handling", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const t1 = tag("t1");
        const s = yield* Story.make(TagsPage, {});
        s.loaded("tags", { items: [t1] });
        s.loaded("facets", { items: facets });

        s.send(TagsMessage.ClickedTag({ tag: t1 }));
        expect(s.model.name).toBe("T1");

        s.send(TagsMessage.UpdatedName({ name: "Nouveau" }));
        s.send(TagsMessage.ClickedSave()).expectExact(UpdateTag);
        expect(s.pending[0]?.command.args).toMatchObject({
          action: "updateName",
          tagId: "t1",
          name: "Nouveau",
        });
        s.resolve(UpdateTag, TagsMessage.FailedTagAction({ message: "nope" }));
        expect(s.model.message).toBe("nope");

        s.send(TagsMessage.ClickedRemoveTag()).expectNone();
        expect(s.model.confirmDelete).toBe(true);

        s.send(TagsMessage.ConfirmedRemoveTag()).expectExact(UpdateTag);
        expect(s.pending[0]?.command.args).toMatchObject({
          action: "remove",
          tagId: "t1",
        });
        s.resolve(UpdateTag, TagsMessage.SucceededTagDelete())
          .expectExact(ShowToast.make({ message: "Tag supprimé.", tone: "success" }))
          .resolve(ShowToast, Component.noop);
        expect(s.model.selected).toBeNull();
      }),
    ),
  );
});

test("tags scene: hides zero counts and formats aliases and parent names cleanly", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const parent = tag("p1", { name: "Électro" });
        const child = tag("c1", { name: "Synthwave", aliases: ["retrowave"], parents: ["p1"] });
        const s = yield* HtmlScene.make(TagsPage, {});
        s.loaded("tags", { items: [parent, child] })
          .loaded("facets", { items: facets })
          .expect(Locator.text("1 synonyme · dans Électro"))
          .toExist();
      }),
    ),
  );
});
