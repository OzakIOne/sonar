// @vitest-environment happy-dom
import { Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";
import { QueryClient } from "sigil/query";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { ApiFailure } from "./queries.ts";
import { computeYearRecap, RecapPage } from "./recap.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

const recapTrack = (id: string) => ({
  id,
  title: `Titre ${id}`,
  artists: [{ name: "Fauve" }],
  tags: [],
});

const makeScrobble = (input: {
  readonly id: string;
  readonly trackId: string;
  readonly playedAt: string;
  readonly durationPlayedMs: number;
}) => ({
  id: input.id,
  userId: "u1",
  trackId: input.trackId,
  playedAt: input.playedAt,
  durationPlayedMs: input.durationPlayedMs,
  source: "web" as const,
  scrobbled: true,
});

const makeTrack = (input: {
  readonly id: string;
  readonly title: string;
  readonly artistName: string;
  readonly genre?: string;
}) => ({
  id: input.id,
  title: input.title,
  albumId: "al1",
  albumTitle: "Album",
  coverId: null,
  artists: [{ id: "ar1", name: input.artistName }],
  trackNo: 1,
  discNo: 1,
  durationMs: 180_000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/track.flac",
  format: "flac" as const,
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1024,
  explicit: false,
  favorite: false,
  playCount: 1,
  lastPlayedAt: null,
  version: null,
  tags:
    input.genre === undefined
      ? []
      : [
          {
            id: "a1",
            source: "manual" as const,
            inherited: false,
            via: null,
            value: null,
            tag: {
              id: "tg1",
              facet: "genre" as const,
              slug: "electro",
              name: input.genre,
              color: null,
              hidden: false,
              valueType: "enum" as const,
              parents: [],
              aliases: [],
              createdAt: "",
            },
          },
        ],
});

const stubRecapApi = (options: {
  readonly plays: ReadonlyArray<ReturnType<typeof makeScrobble>>;
  readonly tracks?: Readonly<Record<string, ReturnType<typeof makeTrack>>>;
}) => {
  vi.spyOn(api.scrobbles, "list").mockResolvedValue({
    items: [...options.plays],
    total: options.plays.length,
    limit: 200,
    offset: 0,
  });
  vi.spyOn(api.library, "track").mockImplementation(async (id) => {
    const found = options.tracks?.[id];
    if (found === undefined) {
      throw new Error(`missing track ${id}`);
    }
    return found;
  });
};

test("recap renders the card with rankings and export action", async () => {
  stubRecapApi({
    plays: [
      makeScrobble({
        id: "s1",
        trackId: "t1",
        playedAt: "2026-03-10T10:00:00Z",
        durationPlayedMs: 180_000,
      }),
      makeScrobble({
        id: "s2",
        trackId: "t1",
        playedAt: "2026-03-11T10:00:00Z",
        durationPlayedMs: 180_000,
      }),
    ],
    tracks: {
      t1: makeTrack({
        id: "t1",
        title: "Matin (Live)",
        artistName: "Odezenne",
        genre: "Électro",
      }),
    },
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(RecapPage({ year: 2026, currentYear: 2026 }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("heading", { name: "Mon année 2026" })).toBeVisible;
        yield* scene.expect(role("article", { name: "Carte du récapitulatif 2026" })).toBeVisible;
        yield* scene.expect(text("Matin (Live)")).toBeVisible;
        yield* scene.expect(text("Odezenne")).toBeVisible;
        yield* scene.expect(text("Mois record : mars · Genre : Électro")).toBeVisible;
        yield* scene.expect(role("button", { name: "Télécharger l'image" })).toBeVisible;
        yield* scene.expect(role("link", { name: "Année précédente 2025" })).toBeVisible;
        yield* scene.expect(role("link", { name: "Année suivante 2027" })).toBeAbsent;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("recap shows an empty state for a year without plays", async () => {
  stubRecapApi({ plays: [] });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(RecapPage({ year: 2024, currentYear: 2026 }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(text("Aucune écoute en 2024")).toBeVisible;
        yield* scene.expect(role("button", { name: "Télécharger l'image" })).toBeAbsent;
        yield* scene.expect(role("link", { name: "Année suivante 2025" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("recap hides the previous year link at the lower bound", async () => {
  stubRecapApi({
    plays: [
      makeScrobble({
        id: "s1",
        trackId: "t1",
        playedAt: "2000-03-10T10:00:00Z",
        durationPlayedMs: 60_000,
      }),
    ],
    tracks: {
      t1: makeTrack({ id: "t1", title: "Matin (Live)", artistName: "Odezenne" }),
    },
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(RecapPage({ year: 2000, currentYear: 2026 }), {
          layers: [QueryClient.layer, toastsLayer],
        });
        yield* scene.expect(role("link", { name: "Année précédente 1999" })).toBeAbsent;
        yield* scene.expect(role("link", { name: "Année suivante 2001" })).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

const failure = (status: number) => new ApiFailure({ code: "test", detail: "test", status });

test("computeYearRecap pages past 200 plays, retries 429 and skips deleted tracks", async () => {
  const plays = Array.from({ length: 201 }, (_, index) => ({
    trackId: index === 200 ? "gone" : `t${index % 3}`,
    playedAt: new Date(2026, 5, 1).toISOString(),
    durationPlayedMs: 60_000,
  }));
  const offsets: Array<number> = [];
  let rateLimited = false;
  const result = await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        computeYearRecap({
          year: 2026,
          playsPage: (offset) =>
            Effect.suspend(() => {
              offsets.push(offset);
              if (offset === 200 && !rateLimited) {
                rateLimited = true;
                return Effect.fail(failure(429));
              }
              return Effect.succeed({
                items: plays.slice(offset, offset + 200),
                total: plays.length,
              });
            }),
          track: (trackId) =>
            Effect.succeed(trackId === "gone" ? Option.none() : Option.some(recapTrack(trackId))),
        }),
      );
      yield* Effect.yieldNow;
      yield* TestClock.adjust("1 second");
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(offsets).toStrictEqual([0, 200, 200]);
  expect(result.plays).toBe(201);
  expect(result.minutes).toBe(201);
  expect(result.distinctTracks).toBe(4);
  expect(result.topTracks.map((entry) => entry.trackId)).toStrictEqual(["t0", "t1", "t2"]);
});

test("computeYearRecap fails on errors other than 404 and 429", async () => {
  const exit = await Effect.runPromiseExit(
    computeYearRecap({
      year: 2026,
      playsPage: () =>
        Effect.succeed({
          items: [
            { trackId: "t1", playedAt: new Date(2026, 1, 1).toISOString(), durationPlayedMs: 1 },
          ],
          total: 1,
        }),
      track: () => Effect.fail(failure(500)),
    }),
  );
  expect(exit._tag).toBe("Failure");
});
