import { Story } from "@effect/ui/testing";
import { Effect } from "effect";
import { expect, test } from "vitest";
import { CreatePlaylist, PlaylistsMessage, PlaylistsPage } from "./playlists.ts";

test("playlists refuses blank names and trims on create", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistsPage, {});
        s.loaded("playlists", { items: [] });
        s.send(PlaylistsMessage.UpdatedName({ name: "   " }));
        s.send(PlaylistsMessage.SubmittedCreate());
        expect(s.pending).toHaveLength(0);
        s.send(PlaylistsMessage.UpdatedName({ name: "  E2E Auto  " }));
        s.send(PlaylistsMessage.UpdatedMode({ mode: "auto" }));
        s.send(PlaylistsMessage.UpdatedRule({ rule: " sort:title " }));
        s.send(PlaylistsMessage.SubmittedCreate()).expectExact(CreatePlaylist);
        expect(s.pending[0]?.command.args).toEqual({
          name: "E2E Auto",
          mode: "auto",
          rule: "sort:title",
        });
        s.resolve(CreatePlaylist, PlaylistsMessage.SucceededCreatePlaylist());
        expect(s.model).toMatchObject({ name: "", mode: "manual", rule: "" });
      }),
    ),
  );
});

test("playlists manual mode sends a null rule", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(PlaylistsPage, {});
        s.loaded("playlists", { items: [] });
        s.send(PlaylistsMessage.UpdatedName({ name: "Manual" }));
        s.send(PlaylistsMessage.SubmittedCreate()).expectExact(CreatePlaylist);
        expect(s.pending[0]?.command.args).toEqual({ name: "Manual", mode: "manual", rule: null });
        s.resolve(CreatePlaylist, PlaylistsMessage.FailedCreatePlaylist({ message: "boom" }));
        expect(s.model.message).toBe("boom");
      }),
    ),
  );
});
