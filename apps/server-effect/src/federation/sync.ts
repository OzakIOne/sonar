import { createHash } from "node:crypto";
import { Deferred, Effect, Option, Result, Semaphore } from "effect";
import { SqlClient } from "effect/sql";
import { ServerConfig } from "../auth/server-config.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import * as library from "../repositories/library.ts";
import {
  deleteTrackArtists,
  findActivePeerById,
  findPeerByServerId,
  getActivePeerView,
  getPeerTrackMappings,
  insertFederationTrack,
  insertImportedTrack,
  insertPeer,
  markListedPeerTracks,
  markPeerOnline,
  markPeerStatus,
  recomputeFederationAvailability,
  removePeer,
  revivePeer,
  updateFederationTrack,
  updateImportedTrack,
  type FederationPeerRecord,
  type FederationPeerView,
  type ImportedTrackWrite,
} from "../repositories/federation-peers.ts";
import { encryptSecret, decryptSecret } from "../scrobble/crypto.ts";
import { clearPendingCovers, reconcilePeerCovers, type CoverRequest } from "./covers.ts";
import {
  PeerInvalidResponseError,
  PeerUnauthorizedError,
  PeerUnreachableError,
  PEER_CHECK_TIMEOUT_MS,
  fetchFederationCatalogPage,
  type FederationCatalogPage,
  type FederationTrack,
  type PeerClientError,
} from "./peer-client.ts";

const MAX_CATALOG_TRACKS = 200_000;
const MAX_CATALOG_PAGES = 10_000;
const MAX_CATALOG_BYTES = 256 * 1024 * 1024;
const PAGE_LIMIT = 500;
const IMPORT_BATCH_SIZE = 250;
const UNKNOWN_ARTIST = "Unknown Artist";
const UNKNOWN_ALBUM = "Unknown Album";

interface PeerSlot {
  readonly lock: Semaphore.Semaphore;
  removal: Deferred.Deferred<void>;
}

const peerSlots = new Map<string, PeerSlot>();
const failureCounts = new Map<string, number>();

const slotFor = (peerId: string): PeerSlot => {
  const existing = peerSlots.get(peerId);
  if (existing !== undefined) return existing;
  const created = { lock: Semaphore.makeUnsafe(1), removal: Deferred.makeUnsafe<void>() };
  peerSlots.set(peerId, created);
  return created;
};

export const addFederationPeerRecord = (input: {
  readonly name: string;
  readonly url: string;
  readonly token: string;
  readonly serverId: string;
  readonly secret: string;
}) =>
  Effect.gen(function* () {
    const existing = yield* findPeerByServerId(input.serverId);
    const tokenEnc = encryptSecret(input.secret, input.token);
    const now = nowIso();
    if (Option.isSome(existing)) {
      const record = existing.value;
      if (record.removedAt === null) return { kind: "exists" as const, id: record.id };
      const revived = yield* revivePeer({
        id: record.id,
        name: input.name,
        url: input.url,
        tokenEnc,
        updatedAt: now,
      });
      return { kind: revived ? ("revived" as const) : ("exists" as const), id: record.id };
    }
    const id = uuidv7();
    const created = yield* insertPeer({
      id,
      serverId: input.serverId,
      name: input.name,
      url: input.url,
      tokenEnc,
      createdAt: now,
    });
    return { kind: created ? ("created" as const) : ("exists" as const), id };
  });

export const resetPeerFailureCounts = (): void => {
  failureCounts.clear();
};

export const removeFederationPeerRecord = (input: {
  readonly peerId: string;
  readonly updatedAt: string;
}) =>
  Effect.gen(function* () {
    const removed = yield* removePeer({ id: input.peerId, updatedAt: input.updatedAt });
    if (!removed) return false;
    failureCounts.delete(input.peerId);
    clearPendingCovers(input.peerId);
    yield* recomputeFederationAvailability();
    return true;
  });

const setPeerStatusWithAvailability = (input: {
  readonly peerId: string;
  readonly status: "online" | "offline" | "unauthorized" | "pending";
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        yield* markPeerStatus({
          id: input.peerId,
          status: input.status,
          updatedAt: nowIso(),
        });
        yield* recomputeFederationAvailability();
      }),
    );
  });

const recordFailure = (peerId: string) =>
  Effect.gen(function* () {
    const count = (failureCounts.get(peerId) ?? 0) + 1;
    failureCounts.set(peerId, count);
    if (count >= 2) {
      yield* setPeerStatusWithAvailability({ peerId, status: "offline" });
      return;
    }
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(recomputeFederationAvailability());
  });

const recordUnauthorized = (peerId: string) =>
  Effect.gen(function* () {
    failureCounts.delete(peerId);
    yield* setPeerStatusWithAvailability({ peerId, status: "unauthorized" });
  });

const failPeerCheck = (peerId: string, error: PeerClientError) =>
  error instanceof PeerUnauthorizedError ? recordUnauthorized(peerId) : recordFailure(peerId);

const readAllCatalogPages = (input: {
  readonly baseUrl: string;
  readonly token: string;
  readonly expectedServerId: string;
  readonly expectedRevision: string;
  readonly cursor: string | null;
  readonly collected: Array<FederationTrack>;
  readonly seenCursors: Set<string>;
  readonly pageCount: number;
  readonly byteCount: number;
}): Effect.Effect<ReadonlyArray<FederationTrack>, PeerClientError> =>
  Effect.gen(function* () {
    if (input.pageCount >= MAX_CATALOG_PAGES) {
      return yield* Effect.fail(
        new PeerInvalidResponseError({ message: "Peer catalog has too many pages" }),
      );
    }
    const page = yield* fetchFederationCatalogPage({
      baseUrl: input.baseUrl,
      token: input.token,
      cursor: input.cursor,
      limit: PAGE_LIMIT,
    });
    if (page.serverId !== input.expectedServerId) {
      return yield* Effect.fail(new PeerUnreachableError({ message: "Peer identity changed" }));
    }
    if (page.revision !== input.expectedRevision) {
      return yield* Effect.fail(
        new PeerInvalidResponseError({ message: "Peer catalog changed during import" }),
      );
    }
    for (const item of page.items) input.collected.push(item);
    const byteCount = input.byteCount + page.byteLength;
    if (input.collected.length > MAX_CATALOG_TRACKS || byteCount > MAX_CATALOG_BYTES) {
      return yield* Effect.fail(
        new PeerInvalidResponseError({ message: "Peer catalog is too large" }),
      );
    }
    if (page.nextCursor === null) return input.collected;
    if (page.items.length === 0 || input.seenCursors.has(page.nextCursor)) {
      return yield* Effect.fail(
        new PeerInvalidResponseError({ message: "Peer catalog cursor looped" }),
      );
    }
    input.seenCursors.add(page.nextCursor);
    return yield* readAllCatalogPages({
      ...input,
      cursor: page.nextCursor,
      pageCount: input.pageCount + 1,
      byteCount,
    });
  });

const yearOf = (releaseDate: string | null): number | null => {
  if (releaseDate === null) return null;
  const year = Number(releaseDate.slice(0, 4));
  return Number.isInteger(year) && year > 0 ? year : null;
};

const uniqueNames = (names: ReadonlyArray<string>): ReadonlyArray<string> => {
  const seen = new Set<string>();
  const result: Array<string> = [];
  for (const name of names) {
    const key = name.toLowerCase();
    if (name.trim().length === 0 || seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
};

const fingerprintOf = (track: FederationTrack): string =>
  createHash("sha256").update(JSON.stringify(track)).digest("hex");

const creditsOf = (track: FederationTrack) => {
  const names = uniqueNames(track.artists);
  const albumArtist = uniqueNames([track.album?.artist ?? "", ...names])[0] ?? UNKNOWN_ARTIST;
  return { albumArtist, artists: names.length > 0 ? names : [albumArtist] };
};

const albumKey = (input: { readonly title: string; readonly artistId: string }): string =>
  `${input.title.toLowerCase()}\u0000${input.artistId}`;

const applyCatalogImport = (input: {
  readonly peer: FederationPeerRecord;
  readonly revision: string;
  readonly tracks: ReadonlyArray<FederationTrack>;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const mappings = yield* getPeerTrackMappings(input.peer.id);
    const mappingByRemote = new Map(mappings.map((mapping) => [mapping.remoteId, mapping]));
    const known = yield* library.listExistingArtistsAndAlbums;
    const artistCache = new Map(
      known.artists.map((artist) => [artist.name.toLowerCase(), artist.id]),
    );
    const albumCache = new Map(
      known.albums.map((album) => [
        albumKey({ title: album.title, artistId: album.artist_id }),
        album.id,
      ]),
    );
    const coverById = new Map<string, string>();

    const resolveArtist = (name: string) =>
      Effect.gen(function* () {
        const key = name.toLowerCase();
        const cached = artistCache.get(key);
        if (cached !== undefined) return cached;
        const id = yield* library.findOrCreateArtist(name);
        artistCache.set(key, id);
        return id;
      });

    const resolveAlbum = (inputAlbum: {
      readonly title: string;
      readonly artistId: string;
      readonly releaseDate: string | null;
    }) =>
      Effect.gen(function* () {
        const key = albumKey(inputAlbum);
        const cached = albumCache.get(key);
        if (cached !== undefined) return cached;
        const id = yield* library.findOrCreateAlbum({
          title: inputAlbum.title,
          year: yearOf(inputAlbum.releaseDate),
          releaseDate: inputAlbum.releaseDate,
          artistId: inputAlbum.artistId,
        });
        albumCache.set(key, id);
        return id;
      });

    const importBatch = (batch: ReadonlyArray<FederationTrack>) =>
      Effect.gen(function* () {
        const artistRowsByTrack = new Map<
          string,
          Array<{ readonly trackId: string; readonly artistId: string; readonly position: number }>
        >();
        yield* Effect.forEach(
          batch,
          (remote) =>
            Effect.gen(function* () {
              const fingerprint = fingerprintOf(remote);
              const existing = mappingByRemote.get(remote.id);
              if (existing !== undefined && existing.fingerprint === fingerprint) {
                if (
                  existing.albumId !== null &&
                  remote.album !== null &&
                  remote.album.coverId !== null
                ) {
                  coverById.set(existing.albumId, remote.album.coverId);
                }
                return;
              }
              const credits = creditsOf(remote);
              const albumId =
                remote.album === null
                  ? null
                  : yield* resolveAlbum({
                      title:
                        remote.album.title.trim().length > 0 ? remote.album.title : UNKNOWN_ALBUM,
                      artistId: yield* resolveArtist(credits.albumArtist),
                      releaseDate: remote.releaseDate,
                    });
              if (albumId !== null && remote.album !== null && remote.album.coverId !== null) {
                coverById.set(albumId, remote.album.coverId);
              }
              const artistIds = yield* Effect.forEach(credits.artists, resolveArtist, {
                concurrency: 1,
              });
              const trackId = existing?.trackId ?? uuidv7();
              const write: ImportedTrackWrite = {
                id: trackId,
                title: remote.title,
                albumId,
                trackNo: remote.trackNo,
                discNo: remote.discNo,
                durationMs: remote.durationMs,
                path: `sonar-peer://${input.peer.id}/${remote.id}`,
                contentHash: remote.contentHash,
                format: remote.format,
                bitRate: remote.bitRate,
                sampleRate: remote.sampleRate,
                channels: remote.channels,
                sizeBytes: remote.sizeBytes,
                explicit: remote.explicit,
                releaseDate: remote.releaseDate,
                loudnessLufs: remote.loudnessLufs,
                loudnessPeakDb: remote.loudnessPeakDb,
              };
              if (existing === undefined) {
                yield* insertImportedTrack(write);
                yield* insertFederationTrack({
                  trackId,
                  peerId: input.peer.id,
                  remoteId: remote.id,
                  contentHash: remote.contentHash,
                  fingerprint,
                });
              } else {
                yield* updateImportedTrack(write);
                yield* updateFederationTrack({
                  trackId,
                  contentHash: remote.contentHash,
                  fingerprint,
                });
                yield* deleteTrackArtists(trackId);
              }
              mappingByRemote.set(remote.id, {
                trackId,
                remoteId: remote.id,
                fingerprint,
                albumId,
              });
              artistRowsByTrack.set(
                trackId,
                artistIds.map((artistId, position) => ({ trackId, artistId, position })),
              );
            }),
          { concurrency: 1, discard: true },
        );
        yield* library.insertTrackArtistsBatch([...artistRowsByTrack.values()].flat());
      });

    yield* Effect.forEach(
      Array.from({ length: Math.ceil(input.tracks.length / IMPORT_BATCH_SIZE) }, (_, index) =>
        input.tracks.slice(index * IMPORT_BATCH_SIZE, (index + 1) * IMPORT_BATCH_SIZE),
      ),
      (batch) => sql.withTransaction(importBatch(batch)),
      { concurrency: 1, discard: true },
    );
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const seenAt = nowIso();
        yield* markPeerOnline({
          id: input.peer.id,
          revision: input.revision,
          lastSeenAt: seenAt,
          updatedAt: seenAt,
        });
        yield* markListedPeerTracks({
          peerId: input.peer.id,
          remoteIds: input.tracks.map((track) => track.id),
        });
        yield* recomputeFederationAvailability();
      }),
    );
    return [...coverById.entries()].map(([albumId, coverId]): CoverRequest => ({
      albumId,
      coverId,
    }));
  });

const applyOnlineCheck = (input: {
  readonly peer: FederationPeerRecord;
  readonly revision: string;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql.withTransaction(
      Effect.gen(function* () {
        const seenAt = nowIso();
        yield* markPeerOnline({
          id: input.peer.id,
          revision: input.revision,
          lastSeenAt: seenAt,
          updatedAt: seenAt,
        });
        yield* recomputeFederationAvailability();
      }),
    );
  });

const viewOrNone = (peerId: string) =>
  getActivePeerView(peerId).pipe(Effect.map((view): Option.Option<FederationPeerView> => view));

const syncUnlocked = (peerId: string) =>
  Effect.gen(function* () {
    const peerOption = yield* findActivePeerById(peerId);
    if (Option.isNone(peerOption)) return Option.none<FederationPeerView>();
    const peer = peerOption.value;
    const config = yield* ServerConfig;
    const token = peer.tokenEnc === null ? null : decryptSecret(config.secret, peer.tokenEnc);
    if (token === null) {
      yield* recordUnauthorized(peerId);
      return yield* viewOrNone(peerId);
    }

    const check = yield* Effect.result(
      fetchFederationCatalogPage({
        baseUrl: peer.url,
        token,
        cursor: null,
        limit: 0,
        timeoutMs: PEER_CHECK_TIMEOUT_MS,
      }),
    );
    if (Result.isFailure(check)) {
      yield* failPeerCheck(peerId, check.failure);
      return yield* viewOrNone(peerId);
    }
    const checked = check.success;
    if (checked.serverId !== peer.serverId) {
      yield* recordFailure(peerId);
      return yield* viewOrNone(peerId);
    }
    failureCounts.delete(peerId);

    const needsImport =
      peer.status !== "online" || peer.revision === null || peer.revision !== checked.revision;
    let coverRequests: ReadonlyArray<CoverRequest> = [];
    if (needsImport) {
      const read = yield* Effect.result(
        readAllCatalogPages({
          baseUrl: peer.url,
          token,
          expectedServerId: peer.serverId,
          expectedRevision: checked.revision,
          cursor: null,
          collected: [],
          seenCursors: new Set<string>(),
          pageCount: 0,
          byteCount: 0,
        }),
      );
      if (Result.isFailure(read)) {
        yield* failPeerCheck(peerId, read.failure);
        return yield* viewOrNone(peerId);
      }
      coverRequests = yield* applyCatalogImport({
        peer,
        revision: checked.revision,
        tracks: read.success,
      });
    } else {
      yield* applyOnlineCheck({ peer, revision: checked.revision });
    }
    yield* reconcilePeerCovers({
      peerId,
      baseUrl: peer.url,
      token,
      requests: coverRequests,
    });
    return yield* viewOrNone(peerId);
  });

const syncUntilRemoved = (peerId: string) =>
  Effect.suspend(() =>
    Effect.raceFirst(
      syncUnlocked(peerId),
      Effect.as(Deferred.await(slotFor(peerId).removal), Option.none<FederationPeerView>()),
    ),
  );

export const syncFederationPeer = (peerId: string) =>
  Effect.suspend(() => Semaphore.withPermit(slotFor(peerId).lock)(syncUntilRemoved(peerId)));

export const syncFederationPeerIfIdle = (peerId: string) =>
  Effect.suspend(() =>
    Semaphore.withPermitsIfAvailable(slotFor(peerId).lock, 1)(syncUntilRemoved(peerId)),
  );

export const removeFederationPeer = (peerId: string) =>
  Effect.suspend(() => {
    const slot = slotFor(peerId);
    return Deferred.succeed(slot.removal, undefined).pipe(
      Effect.andThen(
        Semaphore.withPermit(slot.lock)(
          Effect.gen(function* () {
            const peer = yield* findActivePeerById(peerId);
            if (Option.isNone(peer)) return false;
            return yield* removeFederationPeerRecord({ peerId, updatedAt: nowIso() });
          }),
        ),
      ),
      Effect.ensuring(
        Effect.sync(() => {
          slot.removal = Deferred.makeUnsafe<void>();
        }),
      ),
    );
  });

export const probePeerCatalog = (input: {
  readonly url: string;
  readonly token: string;
}): Effect.Effect<FederationCatalogPage, PeerClientError> =>
  fetchFederationCatalogPage({
    baseUrl: input.url,
    token: input.token,
    cursor: null,
    limit: 0,
    timeoutMs: PEER_CHECK_TIMEOUT_MS,
  });
