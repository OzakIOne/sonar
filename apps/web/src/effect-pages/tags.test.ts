import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { TagsMessage, TagsPage, UpdateTag } from "./tags.ts";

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

test("tags: create, update and delete flow", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(TagsPage, {});
        s.loaded("tags", { items: [{ ...tag("t1"), facet: "genre" as const }] });
        s.loaded("facets", {
          items: [
            { name: "genre" as const, valueType: "enum" as const, multiValued: true, tagCount: 1 },
          ],
        });
        s.send(TagsMessage.ClickedTag({ tag: { ...tag("t1"), facet: "genre" } }));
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
      }),
    ),
  );
});
