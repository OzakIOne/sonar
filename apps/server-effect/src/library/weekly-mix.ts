import { Clock, Effect } from "effect";
import { readWeeklyMix } from "../repositories/weekly-mix.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const midnightKey = (millis: number) => new Date(millis).toISOString().slice(0, 20);
const utcDay = (millis: number) => new Date(millis).toISOString().slice(0, 10);

type WeeklyMix =
  | {
      readonly state: "ready";
      readonly weekStart: string;
      readonly items: Effect.Success<ReturnType<typeof readWeeklyMix>>["items"];
    }
  | {
      readonly state: "empty";
      readonly weekStart: string;
      readonly reason: "insufficient_signal" | "no_candidate";
    };

export const getWeeklyMix = Effect.fn("WeeklyMix.get")(function* (userId: string) {
  const now = yield* Clock.currentTimeMillis;
  const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const daysSinceMonday = (new Date(dayStart).getUTCDay() + 6) % 7;
  const monday = dayStart - daysSinceMonday * DAY_MS;
  const profileStart = monday - 56 * DAY_MS;
  const weekStart = `${midnightKey(monday).slice(0, -1)}Z`;
  const result = yield* readWeeklyMix({
    userId,
    profileFrom: midnightKey(profileStart),
    exclusionFrom: midnightKey(monday - 28 * DAY_MS),
    weekStart: midnightKey(monday),
    earliestProfileDay: utcDay(profileStart - DAY_MS),
    safeCatalogueDay: utcDay(monday - DAY_MS),
    latestDay: utcDay(monday + DAY_MS),
  });
  if (result.items.length > 0) {
    return { state: "ready", weekStart, items: result.items } satisfies WeeklyMix;
  }
  return {
    state: "empty",
    weekStart,
    reason: result.has_signal === 0 ? "insufficient_signal" : "no_candidate",
  } satisfies WeeklyMix;
});
