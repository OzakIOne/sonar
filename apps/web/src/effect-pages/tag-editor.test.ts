import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { ReplaceTags, TagEditor, TagEditorMessage } from "./tag-editor.ts";

const tag = (id: string) => ({
  id,
  facet: "genre" as const,
  slug: id,
  name: id.toUpperCase(),
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "",
});

test("tag editor dedupes manual tags and saves null values", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagEditor, { target: { type: "album", id: "al1" } });
        s.loaded("assertions", { items: [] });
        s.loaded("tags", { items: [tag("t1"), tag("t2")] });
        s.send(TagEditorMessage.UpdatedChoice({ choice: "t1" }));
        s.send(TagEditorMessage.ClickedAdd());
        s.send(TagEditorMessage.ClickedAdd());
        expect(s.model.manual).toEqual(["t1"]);
        expect(s.model.choice).toBe("");
        s.send(TagEditorMessage.ClickedSave()).expectExact(ReplaceTags);
        expect(s.pending[0]?.command.args).toEqual({
          target: { type: "album", id: "al1" },
          assertions: [{ trackId: undefined, tagId: "t1", value: null }].map(
            ({ tagId, value }) => ({ tagId, value }),
          ),
        });
        s.resolve(ReplaceTags, TagEditorMessage.SucceededSaveTags({ assertions: [] }));
        expect(s.model.notice).toBe("Tags enregistrés.");
        expect(s.model.manual).toEqual([]);
      }),
    ),
  );
});

test("tag editor keeps manual ids from the server assertions", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagEditor, { target: { type: "track", id: "tr1" } });
        s.loaded("assertions", {
          items: [
            { tag: tag("t1"), value: null, source: "manual", inherited: false, via: null },
            { tag: tag("t2"), value: null, source: "auto", inherited: false, via: null },
            {
              tag: tag("t3"),
              value: null,
              source: "manual",
              inherited: true,
              via: { type: "album", id: "al1" },
            },
          ],
        });
        s.loaded("tags", { items: [tag("t1"), tag("t2"), tag("t3")] });
        expect(s.model.manual).toEqual(["t1"]);
        s.send(TagEditorMessage.ClickedSave()).expectExact(ReplaceTags);
        expect(s.pending[0]?.command.args).toMatchObject({
          assertions: [{ tagId: "t1", value: null }],
        });
        s.resolve(ReplaceTags, TagEditorMessage.SucceededSaveTags({ assertions: [] }));
      }),
    ),
  );
});
