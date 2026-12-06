import { Effect, Option } from "effect";
import * as state from "../repositories/subsonic-state.ts";
import * as repository from "../repositories/subsonic.ts";
import type { UserRow } from "../repositories/users.ts";
import { loadChildren } from "./browse.ts";
import {
  integerParam,
  notFound,
  requiredParam,
  subsonicError,
  SubsonicErrorCode,
  type SubsonicParams,
} from "./model.ts";

const MAX_PLAY_QUEUE_SIZE = 5000;

interface QueueContext {
  readonly params: SubsonicParams;
  readonly user: UserRow;
}

const requireTracks = (ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const unique = [...new Set(ids)];
    const existing = yield* repository.existingTrackIds(unique);
    if (unique.some((id) => !existing.has(id))) return yield* notFound("Song");
  });

const clientNameOf = (params: SubsonicParams): string => {
  const client = params.first("c")?.trim();
  return client !== undefined && client.length > 0 ? client : "subsonic";
};

export const getPlayQueue = Effect.fn("Subsonic.getPlayQueue")(function* (context: QueueContext) {
  const saved = yield* state.getPlayQueue(context.user.id);
  if (Option.isNone(saved)) return {};
  const entry = yield* loadChildren({ trackIds: saved.value.trackIds, userId: context.user.id });
  const current =
    saved.value.currentIndex === null ? undefined : saved.value.trackIds[saved.value.currentIndex];
  return {
    playQueue: {
      current,
      position: saved.value.positionMs,
      username: context.user.username,
      changed: saved.value.changedAt,
      changedBy: saved.value.changedBy,
      entry,
    },
  };
});

export const getPlayQueueByIndex = Effect.fn("Subsonic.getPlayQueueByIndex")(function* (
  context: QueueContext,
) {
  const saved = yield* state.getPlayQueue(context.user.id);
  if (Option.isNone(saved)) return {};
  const entry = yield* loadChildren({ trackIds: saved.value.trackIds, userId: context.user.id });
  return {
    playQueueByIndex: {
      currentIndex: saved.value.currentIndex ?? undefined,
      position: saved.value.positionMs,
      username: context.user.username,
      changed: saved.value.changedAt,
      changedBy: saved.value.changedBy,
      entry,
    },
  };
});

export const savePlayQueue = Effect.fn("Subsonic.savePlayQueue")(function* (context: QueueContext) {
  const ids = context.params.all("id");
  if (ids.length > MAX_PLAY_QUEUE_SIZE) {
    return yield* subsonicError(
      SubsonicErrorCode.generic,
      `Play queue cannot exceed ${MAX_PLAY_QUEUE_SIZE} songs`,
    );
  }
  const position = Option.getOrElse(
    yield* integerParam(context.params, {
      name: "position",
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    }),
    () => 0,
  );
  if (ids.length === 0) {
    yield* state.savePlayQueue({
      userId: context.user.id,
      trackIds: [],
      currentIndex: null,
      positionMs: 0,
      changedBy: clientNameOf(context.params),
    });
    return {};
  }
  yield* requireTracks(ids);
  const current = context.params.first("current");
  let currentIndex = 0;
  if (current !== undefined && current.length > 0) {
    currentIndex = ids.indexOf(current);
    if (currentIndex < 0) {
      return yield* subsonicError(SubsonicErrorCode.generic, "current must appear in id list");
    }
  }
  yield* state.savePlayQueue({
    userId: context.user.id,
    trackIds: ids,
    currentIndex,
    positionMs: position,
    changedBy: clientNameOf(context.params),
  });
  return {};
});

export const savePlayQueueByIndex = Effect.fn("Subsonic.savePlayQueueByIndex")(function* (
  context: QueueContext,
) {
  const ids = context.params.all("id");
  if (ids.length > MAX_PLAY_QUEUE_SIZE) {
    return yield* subsonicError(
      SubsonicErrorCode.generic,
      `Play queue cannot exceed ${MAX_PLAY_QUEUE_SIZE} songs`,
    );
  }
  const position = Option.getOrElse(
    yield* integerParam(context.params, {
      name: "position",
      min: 0,
      max: Number.MAX_SAFE_INTEGER,
    }),
    () => 0,
  );
  const rawIndex = context.params.first("currentIndex");
  if (ids.length === 0) {
    if (rawIndex !== undefined && rawIndex.length > 0) {
      return yield* subsonicError(
        SubsonicErrorCode.missingParameter,
        "currentIndex cannot be set without id",
      );
    }
    yield* state.savePlayQueue({
      userId: context.user.id,
      trackIds: [],
      currentIndex: null,
      positionMs: 0,
      changedBy: clientNameOf(context.params),
    });
    return {};
  }
  if (rawIndex === undefined || rawIndex.length === 0) {
    return yield* subsonicError(
      SubsonicErrorCode.missingParameter,
      "Required parameter is missing: currentIndex",
    );
  }
  const parsed = Number(rawIndex);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed >= ids.length) {
    return yield* subsonicError(
      SubsonicErrorCode.missingParameter,
      "currentIndex is out of range",
    );
  }
  yield* requireTracks(ids);
  yield* state.savePlayQueue({
    userId: context.user.id,
    trackIds: ids,
    currentIndex: parsed,
    positionMs: position,
    changedBy: clientNameOf(context.params),
  });
  return {};
});

export const getBookmarks = Effect.fn("Subsonic.getBookmarks")(function* (context: QueueContext) {
  const rows = yield* state.listBookmarks(context.user.id);
  const children = yield* loadChildren({
    trackIds: rows.map((row) => row.track_id),
    userId: context.user.id,
  });
  const byId = new Map<string, (typeof children)[number]>();
  for (const child of children) {
    if (typeof child["id"] === "string") byId.set(child["id"], child);
  }
  return {
    bookmarks: {
      bookmark: rows.flatMap((row) => {
        const entry = byId.get(row.track_id);
        if (entry === undefined) return [];
        return [
          {
            position: row.position_ms,
            username: context.user.username,
            comment: row.comment ?? undefined,
            created: row.created_at,
            changed: row.updated_at,
            entry,
          },
        ];
      }),
    },
  };
});

export const createBookmark = Effect.fn("Subsonic.createBookmark")(function* (
  context: QueueContext,
) {
  const id = yield* requiredParam(context.params, "id");
  const rawPosition = yield* requiredParam(context.params, "position");
  const position = Number(rawPosition);
  if (!Number.isInteger(position) || position < 0 || position > Number.MAX_SAFE_INTEGER) {
    return yield* subsonicError(
      SubsonicErrorCode.generic,
      "Parameter position must be a non-negative integer",
    );
  }
  yield* requireTracks([id]);
  const rawComment = context.params.first("comment");
  const comment = rawComment === undefined || rawComment.length === 0 ? null : rawComment;
  yield* state.upsertBookmark({
    userId: context.user.id,
    trackId: id,
    positionMs: position,
    comment,
  });
  return {};
});

export const deleteBookmark = Effect.fn("Subsonic.deleteBookmark")(function* (
  context: QueueContext,
) {
  const id = yield* requiredParam(context.params, "id");
  const deleted = yield* state.deleteBookmark({ userId: context.user.id, trackId: id });
  if (!deleted) return yield* notFound("Bookmark");
  return {};
});
