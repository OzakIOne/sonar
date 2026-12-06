import { Clock, Context, Effect, Layer, Ref } from "effect";

const EXPIRY_BUFFER_MS = 60_000;
const MAX_CLIENT_NAME_LENGTH = 64;
const MAX_CLIENTS_PER_USER = 64;

interface NowPlayingRecord {
  readonly userId: string;
  readonly username: string;
  readonly trackId: string;
  readonly startedAtMs: number;
  readonly expiresAtMs: number;
  readonly playerId: number;
  readonly playerName: string;
}

export interface NowPlayingItem {
  readonly trackId: string;
  readonly username: string;
  readonly minutesAgo: number;
  readonly playerId: number;
  readonly playerName: string;
}

export interface SubsonicNowPlayingShape {
  readonly record: (input: {
    readonly userId: string;
    readonly username: string;
    readonly trackId: string;
    readonly durationMs: number;
    readonly clientName: string;
  }) => Effect.Effect<void>;
  readonly listForUser: (userId: string) => Effect.Effect<ReadonlyArray<NowPlayingItem>>;
}

interface NowPlayingState {
  readonly entries: ReadonlyMap<string, NowPlayingRecord>;
  readonly playerIds: ReadonlyMap<string, number>;
  readonly nextPlayerId: ReadonlyMap<string, number>;
}

const emptyState = (): NowPlayingState => ({
  entries: new Map(),
  playerIds: new Map(),
  nextPlayerId: new Map(),
});

const entryKey = (userId: string, clientName: string): string => `${userId}\0${clientName}`;

export class SubsonicNowPlaying extends Context.Service<
  SubsonicNowPlaying,
  SubsonicNowPlayingShape
>()("sonar/SubsonicNowPlaying") {
  static readonly layer = Layer.effect(
    SubsonicNowPlaying,
    Effect.gen(function* () {
      const stateRef = yield* Ref.make<NowPlayingState>(emptyState());

      const record: SubsonicNowPlayingShape["record"] = Effect.fn("SubsonicNowPlaying.record")(
        function* (input) {
          const now = yield* Clock.currentTimeMillis;
          const trimmed = input.clientName.trim().slice(0, MAX_CLIENT_NAME_LENGTH);
          const client = trimmed.length > 0 ? trimmed : "subsonic";
          const key = entryKey(input.userId, client);
          yield* Ref.update(stateRef, (current) => {
            const entries = new Map<string, NowPlayingRecord>();
            for (const [existingKey, existing] of current.entries) {
              if (existing.expiresAtMs > now && existingKey !== key) {
                entries.set(existingKey, existing);
              }
            }
            const playerIds = new Map(current.playerIds);
            const nextPlayerId = new Map(current.nextPlayerId);
            const userPrefix = `${input.userId}\0`;
            for (const existingKey of playerIds.keys()) {
              if (
                existingKey.startsWith(userPrefix) &&
                !entries.has(existingKey) &&
                existingKey !== key
              ) {
                playerIds.delete(existingKey);
              }
            }
            let playerId = playerIds.get(key);
            if (playerId === undefined) {
              const userClientCount = [...playerIds.keys()].filter((k) =>
                k.startsWith(userPrefix),
              ).length;
              if (userClientCount >= MAX_CLIENTS_PER_USER) {
                const oldestKey = [...playerIds.keys()].find((k) => k.startsWith(userPrefix));
                if (oldestKey !== undefined) {
                  playerIds.delete(oldestKey);
                  entries.delete(oldestKey);
                }
              }
              playerId = nextPlayerId.get(input.userId) ?? 1;
              playerIds.set(key, playerId);
              nextPlayerId.set(input.userId, playerId + 1);
            }
            entries.set(key, {
              userId: input.userId,
              username: input.username,
              trackId: input.trackId,
              startedAtMs: now,
              expiresAtMs: now + Math.max(0, input.durationMs) + EXPIRY_BUFFER_MS,
              playerId,
              playerName: client,
            });
            return { entries, playerIds, nextPlayerId };
          });
        },
      );

      const listForUser: SubsonicNowPlayingShape["listForUser"] = Effect.fn(
        "SubsonicNowPlaying.listForUser",
      )(function* (userId) {
        const now = yield* Clock.currentTimeMillis;
        const current = yield* Ref.get(stateRef);
        const items: Array<NowPlayingRecord> = [];
        for (const entry of current.entries.values()) {
          if (entry.userId === userId && entry.expiresAtMs > now) {
            items.push(entry);
          }
        }
        items.sort((left, right) => right.startedAtMs - left.startedAtMs);
        return items.map((entry) => ({
          trackId: entry.trackId,
          username: entry.username,
          minutesAgo: Math.max(0, Math.floor((now - entry.startedAtMs) / 60_000)),
          playerId: entry.playerId,
          playerName: entry.playerName,
        }));
      });

      return SubsonicNowPlaying.of({ record, listForUser });
    }),
  );
}
