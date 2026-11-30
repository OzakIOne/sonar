import { Component } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ShowToast } from "../lib/toast.ts";
import { ReplaceTags, TagEditor, TagEditorMessage, unsaved } from "./tag-editor.ts";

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
        s.loaded("tags", {
          items: [tag("t1", "Chill"), tag("t2", "Auto"), tag("t3", "Synthwave")],
        });

        expect(s.model.manual).toEqual(["t1"]);
        expect(s.model.saved).toEqual(["t1"]);
        expect(unsaved(s.model)).toBe(false);

        s.send(TagEditorMessage.PickedTag({ tagId: "t1" }));
        expect(s.pending).toHaveLength(0);
        expect(unsaved(s.model)).toBe(false);

        s.send(TagEditorMessage.PickedTag({ tagId: "t2" })).expectExact(ReplaceTags);
        expect(s.model.manual).toEqual(["t1", "t2"]);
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
        expect(s.model.manual).toEqual(["t1", "t2"]);
        expect(s.model.saved).toEqual(["t1", "t2"]);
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
        s.loaded("tags", { items: [tag("t1", "Chill"), tag("t2", "Fête")] });

        s.send(TagEditorMessage.ClickedRemoveTag({ tagId: "t1" })).expectExact(ReplaceTags);
        expect(s.model.manual).toEqual([]);
        expect(unsaved(s.model)).toBe(true);

        s.resolve(ReplaceTags, TagEditorMessage.FailedSaveTags()).expectExact(ShowToast);
        expect(s.model.manual).toEqual(["t1"]);
        expect(unsaved(s.model)).toBe(false);
        expect(s.pending[0]?.command.args).toMatchObject({ tone: "danger" });
        s.resolve(ShowToast, Component.noop);

        s.send(TagEditorMessage.PickedTag({ tagId: "t2" })).expectExact(ReplaceTags);
        expect(unsaved(s.model)).toBe(true);
        s.send(TagEditorMessage.DiscardedDraft());
        expect(s.model.manual).toEqual(["t1"]);
        expect(unsaved(s.model)).toBe(false);
        s.resolve(ReplaceTags, TagEditorMessage.SucceededSaveTags({ assertions: [] }));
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
          .loaded("tags", { items: [tag("t1", "Chill"), tag("t2", "Nocturne"), tag("t3", "Fête")] })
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
