import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator } from "@effect/ui/testing";
import { Effect, Fiber, Option } from "effect";
import { TestClock } from "effect/testing";
import { expect, test } from "vitest";
import type { Recap } from "../lib/recap.ts";
import { ApiFailure } from "./queries.ts";
import { computeYearRecap, RecapPage } from "./recap.ts";

const recap: Recap = {
  year: 2026,
  minutes: 18412,
  plays: 3021,
  distinctTracks: 1203,
  topTracks: [{ trackId: "t1", title: "Matin (Live)", artists: "Fauve", plays: 142 }],
  topArtists: [{ name: "Odezenne", plays: 412 }],
  topGenre: "Électro",
  peakMonth: 2,
};

test("recap renders the card with rankings and export action", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(RecapPage, { year: 2026, currentYear: 2026 });
        s.loaded("recap", recap)
          .expect(HtmlLocator.role("heading", { name: "Mon année 2026" }))
          .toExist()
          .expect(HtmlLocator.role("article", { name: "Carte du récapitulatif 2026" }))
          .toExist()
          .expect(Locator.text("Matin (Live)"))
          .toExist()
          .expect(Locator.text("Odezenne"))
          .toExist()
          .expect(Locator.text("Mois record : mars · Genre : Électro"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Télécharger l'image" }))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "Année précédente 2025" }))
          .toExist()
          .expect(HtmlLocator.role("link", { name: "Année suivante 2027" }))
          .toBeAbsent();
      }),
    ),
  );
});

test("recap shows an empty state for a year without plays", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(RecapPage, { year: 2024, currentYear: 2026 });
        s.loaded("recap", {
          ...recap,
          year: 2024,
          minutes: 0,
          plays: 0,
          distinctTracks: 0,
          topTracks: [],
          topArtists: [],
          topGenre: null,
          peakMonth: null,
        })
          .expect(Locator.text("Aucune écoute en 2024"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Télécharger l'image" }))
          .toBeAbsent()
          .expect(HtmlLocator.role("link", { name: "Année suivante 2025" }))
          .toExist();
      }),
    ),
  );
});

test("recap hides the previous year link at the lower bound", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(RecapPage, { year: 2000, currentYear: 2026 });
        s.loaded("recap", { ...recap, year: 2000 })
          .expect(HtmlLocator.role("link", { name: "Année précédente 1999" }))
          .toBeAbsent()
          .expect(HtmlLocator.role("link", { name: "Année suivante 2001" }))
          .toExist();
      }),
    ),
  );
});

const failure = (status: number) => new ApiFailure({ code: "test", detail: "test", status });

const recapTrack = (id: string) => ({
  id,
  title: `Titre ${id}`,
  artists: [{ name: "Fauve" }],
  tags: [],
});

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
