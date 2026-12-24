import { Clock, Effect, Option, Result } from "effect";
import { ServerConfig } from "../auth/server-config.ts";
import { storeCover } from "../media/service.ts";
import { getAlbumCoverId } from "../repositories/media.ts";
import { fetchFederationCover } from "./peer-client.ts";

export interface CoverRequest {
  readonly albumId: string;
  readonly coverId: string;
}

const PASS_BUDGET_MS = 20_000;

const pendingCovers = new Map<string, Map<string, string>>();

const pendingFor = (peerId: string): Map<string, string> => {
  const existing = pendingCovers.get(peerId);
  if (existing !== undefined) return existing;
  const created = new Map<string, string>();
  pendingCovers.set(peerId, created);
  return created;
};

export const clearPendingCovers = (peerId: string): void => {
  pendingCovers.delete(peerId);
};

const hasCover = (albumId: string) =>
  Effect.gen(function* () {
    const cover = yield* getAlbumCoverId(albumId);
    if (Option.isNone(cover)) return { kind: "missing_album" as const };
    return cover.value.cover_id === null
      ? { kind: "no_cover" as const }
      : { kind: "has_cover" as const };
  });

const storePeerCover = (input: {
  readonly peerId: string;
  readonly baseUrl: string;
  readonly token: string;
  readonly albumId: string;
  readonly coverId: string;
}) =>
  Effect.gen(function* () {
    const pending = pendingFor(input.peerId);
    const state = yield* hasCover(input.albumId);
    if (state.kind === "has_cover" || state.kind === "missing_album") {
      pending.delete(input.albumId);
      return;
    }
    const config = yield* ServerConfig;
    const retryLater = () => {
      pending.delete(input.albumId);
      pending.set(input.albumId, input.coverId);
    };
    const fetched = yield* Effect.result(
      fetchFederationCover({
        baseUrl: input.baseUrl,
        token: input.token,
        coverId: input.coverId,
      }),
    );
    if (Result.isFailure(fetched)) {
      retryLater();
      return;
    }
    const stored = yield* Effect.result(
      storeCover({
        albumId: input.albumId,
        mime: fetched.success.mime,
        data: fetched.success.data,
        cacheDir: config.cacheDir,
      }),
    );
    if (Result.isSuccess(stored)) pending.delete(input.albumId);
    else retryLater();
  });

export const reconcilePeerCovers = (input: {
  readonly peerId: string;
  readonly baseUrl: string;
  readonly token: string;
  readonly requests: ReadonlyArray<CoverRequest>;
}) =>
  Effect.gen(function* () {
    const pending = pendingFor(input.peerId);
    for (const request of input.requests) pending.set(request.albumId, request.coverId);
    const entries = [...pending.entries()].map(([albumId, coverId]) => ({ albumId, coverId }));
    const deadline = (yield* Clock.currentTimeMillis) + PASS_BUDGET_MS;
    yield* Effect.forEach(
      entries,
      (entry) =>
        Effect.gen(function* () {
          if ((yield* Clock.currentTimeMillis) >= deadline) return;
          yield* storePeerCover({
            peerId: input.peerId,
            baseUrl: input.baseUrl,
            token: input.token,
            albumId: entry.albumId,
            coverId: entry.coverId,
          });
        }).pipe(Effect.catchCause(() => Effect.void)),
      { concurrency: 4, discard: true },
    );
  });
