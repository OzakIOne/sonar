import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { ApiFailure } from "./queries.ts";
import { ReplaceTags, TagEditor, TagEditorMessage, unsaved } from "./tag-editor.ts";

const tagList = <Item>(items: Item[]) => ({
  items,
  total: items.length,
  limit: 200,
  offset: 0,
});

const tag = (id: string, name = id.toUpperCase()) => ({
  id,
  facet: "genre" as const,
  slug: id,
  name,
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "",
});

test("tag editor is clean when loaded with existing manual tags and dirty only during unsaved change", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagEditor, { target: { type: "track", id: "tr1" } });
        s.loaded("assertions", {
          items: [
            { tag: tag("t1", "Chill"), value: null, source: "manual", inherited: false, via: null },
            { tag: tag("t2", "Auto"), value: null, source: "auto", inherited: false, via: null },
            {
              tag: tag("t3", "Synthwave"),
              value: null,
              source: "manual",
              inherited: true,
              via: { type: "album", id: "al1" },
            },
          ],
        });
        s.loaded("tags", tagList([tag("t1", "Chill"), tag("t2", "Auto"), tag("t3", "Synthwave")]));

        expect(s.model.manual).toEqual([{ tagId: "t1", value: null }]);
        expect(s.model.saved).toEqual([{ tagId: "t1", value: null }]);
        expect(unsaved(s.model)).toBe(false);

        s.send(TagEditorMessage.PickedTag({ tagId: "t1" }));
        expect(s.pending).toHaveLength(0);
        expect(unsaved(s.model)).toBe(false);

        s.send(TagEditorMessage.PickedTag({ tagId: "t2" })).expectExact(ReplaceTags);
        expect(s.model.manual).toEqual([
          { tagId: "t1", value: null },
          { tagId: "t2", value: null },
        ]);
        expect(unsaved(s.model)).toBe(true);
        expect(s.pending[0]?.command.args).toEqual({
          target: { type: "track", id: "tr1" },
          assertions: [
            { tagId: "t1", value: null },
            { tagId: "t2", value: null },
          ],
        });

        s.resolve(
          ReplaceTags,
          TagEditorMessage.SucceededSaveTags({
            assertions: [
              {
                tag: tag("t1", "Chill"),
                value: null,
                source: "manual",
                inherited: false,
                via: null,
              },
              {
                tag: tag("t2", "Auto"),
                value: null,
                source: "manual",
                inherited: false,
                via: null,
              },
            ],
          }),
        );
        expect(s.model.manual).toEqual([
          { tagId: "t1", value: null },
          { tagId: "t2", value: null },
        ]);
        expect(s.model.saved).toEqual([
          { tagId: "t1", value: null },
          { tagId: "t2", value: null },
        ]);
        expect(unsaved(s.model)).toBe(false);
      }),
    ),
  );
});

test("tag editor removes in one gesture, rolls back with danger toast on failure, and supports discard", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagEditor, { target: { type: "album", id: "al1" } });
        s.loaded("assertions", {
          items: [
            { tag: tag("t1", "Chill"), value: null, source: "manual", inherited: false, via: null },
          ],
        });
        s.loaded("tags", tagList([tag("t1", "Chill"), tag("t2", "Fête")]));

        s.send(TagEditorMessage.ClickedRemoveTag({ tagId: "t1" })).expectExact(ReplaceTags);
        expect(s.model.manual).toEqual([]);
        expect(unsaved(s.model)).toBe(true);

        s.resolve(ReplaceTags, TagEditorMessage.FailedSaveTags()).expectExact(ShowToast);
        expect(s.model.manual).toEqual([{ tagId: "t1", value: null }]);
        expect(unsaved(s.model)).toBe(false);
        expect(s.pending[0]?.command.args).toMatchObject({ tone: "danger" });
        s.resolve(ShowToast, Component.noop);

        s.send(TagEditorMessage.PickedTag({ tagId: "t2" })).expectExact(ReplaceTags);
        expect(unsaved(s.model)).toBe(true);
        s.send(TagEditorMessage.DiscardedDraft());
        expect(s.model.manual).toEqual([{ tagId: "t1", value: null }]);
        expect(unsaved(s.model)).toBe(false);
        s.resolve(ReplaceTags, TagEditorMessage.SucceededSaveTags({ assertions: [] }));
      }),
    ),
  );
});

test("tag editor preserves valued manual tags when adding or removing another tag and displays the value", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const energy = {
          ...tag("t1", "Énergie"),
          facet: "energie" as const,
          valueType: "number" as const,
        };
        const chill = tag("t2", "Chill");
        const s = yield* Story.make(TagEditor, { target: { type: "track", id: "tr1" } });
        s.loaded("assertions", {
          items: [{ tag: energy, value: 4, source: "manual", inherited: false, via: null }],
        });
        s.loaded("tags", tagList([energy, chill]));

        expect(s.model.manual).toEqual([{ tagId: "t1", value: 4 }]);

        s.send(TagEditorMessage.PickedTag({ tagId: "t2" })).expectExact(ReplaceTags);
        expect(s.pending[0]?.command.args).toEqual({
          target: { type: "track", id: "tr1" },
          assertions: [
            { tagId: "t1", value: 4 },
            { tagId: "t2", value: null },
          ],
        });

        s.send(
          TagEditorMessage.LoadedAssertions({
            assertions: [{ tag: energy, value: 4, source: "manual", inherited: false, via: null }],
          }),
        );
        expect(s.model.manual).toEqual([
          { tagId: "t1", value: 4 },
          { tagId: "t2", value: null },
        ]);

        s.resolve(
          ReplaceTags,
          TagEditorMessage.SucceededSaveTags({
            assertions: [
              { tag: energy, value: 4, source: "manual", inherited: false, via: null },
              { tag: chill, value: null, source: "manual", inherited: false, via: null },
            ],
          }),
        );

        s.send(TagEditorMessage.ClickedRemoveTag({ tagId: "t2" })).expectExact(ReplaceTags);
        expect(s.pending[0]?.command.args).toEqual({
          target: { type: "track", id: "tr1" },
          assertions: [{ tagId: "t1", value: 4 }],
        });
        s.resolve(
          ReplaceTags,
          TagEditorMessage.SucceededSaveTags({
            assertions: [{ tag: energy, value: 4, source: "manual", inherited: false, via: null }],
          }),
        );

        const scene = yield* HtmlScene.make(TagEditor, { target: { type: "track", id: "tr1" } });
        scene
          .loaded("assertions", {
            items: [{ tag: energy, value: 4, source: "manual", inherited: false, via: null }],
          })
          .loaded("tags", tagList([energy, chill]))
          .expect(Locator.text("Énergie · 4"))
          .toExist();
      }),
    ),
  );
});

test("tag editor ignores failed ListAssertions without clearing manual tags or allowing overwrites", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagEditor, { target: { type: "track", id: "tr1" } });
        s.loaded("assertions", {
          items: [
            { tag: tag("t1", "Chill"), value: 4, source: "manual", inherited: false, via: null },
          ],
        });
        s.loaded("tags", tagList([tag("t1", "Chill"), tag("t2", "Fête")]));

        s.loadFailed(
          "assertions",
          new ApiFailure({ code: "network_error", detail: "offline", status: 0 }),
        );
        expect(s.model.manual).toEqual([{ tagId: "t1", value: 4 }]);
        expect(s.model.saved).toEqual([{ tagId: "t1", value: 4 }]);

        s.send(TagEditorMessage.PickedTag({ tagId: "t2" })).expectNone();
        s.send(TagEditorMessage.ClickedRemoveTag({ tagId: "t1" })).expectNone();

        const scene = yield* HtmlScene.make(TagEditor, { target: { type: "track", id: "tr1" } });
        scene
          .loadFailed(
            "assertions",
            new ApiFailure({ code: "network_error", detail: "offline", status: 0 }),
          )
          .loaded("tags", tagList([tag("t1", "Chill")]))
          .expect(Locator.text("Impossible de charger les tags."))
          .toExist()
          .expect(HtmlLocator.role("combobox", { name: "Ajouter un tag" }))
          .toBeDisabled();
      }),
    ),
  );
});

test("tag editor disables picker and shows empty catalog hint when no tags exist", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(TagEditor, { target: { type: "track", id: "tr1" } });
        s.loaded("assertions", { items: [] })
          .loaded("tags", tagList([]))
          .expect(Locator.text("Aucun tag disponible. Crée-en un dans Tags."))
          .toExist()
          .expect(HtmlLocator.role("combobox", { name: "Ajouter un tag" }))
          .toBeDisabled();
      }),
    ),
  );
});

test("tag editor renders each tag once without duplicates and labels the picker", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(TagEditor, { target: { type: "track", id: "tr1" } });
        s.loaded("assertions", {
          items: [
            { tag: tag("t1", "Chill"), value: null, source: "manual", inherited: false, via: null },
            { tag: tag("t1", "Chill"), value: null, source: "auto", inherited: false, via: null },
            {
              tag: tag("t2", "Nocturne"),
              value: null,
              source: "manual",
              inherited: true,
              via: { type: "album", id: "al1" },
            },
          ],
        })
          .loaded("tags", tagList([tag("t1", "Chill"), tag("t2", "Nocturne"), tag("t3", "Fête")]))
          .expect(HtmlLocator.role("button", { name: "Retirer Chill" }))
          .toHaveCount(1)
          .expect(Locator.attr("class", "chip"))
          .toHaveCount(1)
          .expect(Locator.text("hérité de l'album"))
          .toExist()
          .expect(HtmlLocator.role("combobox", { name: "Ajouter un tag" }))
          .toExist();
      }),
    ),
  );
});

test("tag editor filters tags accent-insensitively and adds first match on submit", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagEditor, { target: { type: "track", id: "tr1" } });
        s.loaded("assertions", { items: [] });
        s.loaded(
          "tags",
          tagList([tag("t1", "Chill"), tag("t2", "Électro"), tag("t3", "Synthwave")]),
        );

        s.send(TagEditorMessage.UpdatedQuery({ query: "electro" }));
        expect(s.model.query).toBe("electro");
        expect(s.model.pickerOpen).toBe(true);

        s.send(TagEditorMessage.SubmittedQuery()).expectExact(ReplaceTags);
        expect(s.model.manual).toEqual([{ tagId: "t2", value: null }]);
        expect(s.model.query).toBe("");
        s.resolve(
          ReplaceTags,
          TagEditorMessage.SucceededSaveTags({
            assertions: [
              {
                tag: tag("t2", "Électro"),
                value: null,
                source: "manual",
                inherited: false,
                via: null,
              },
            ],
          }),
        );
      }),
    ),
  );
});
