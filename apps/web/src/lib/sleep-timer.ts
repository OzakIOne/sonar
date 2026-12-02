import * as Schema from "effect/Schema";

export const minuteMs = 60_000;
const maxDateMs = 8.64e15;

export const SleepMinutes = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: Math.floor(maxDateMs / 2 / minuteMs) }),
).pipe(Schema.brand("SleepMinutes"));

export const SleepTimer = Schema.Union([
  Schema.Struct({ mode: Schema.Literal("off") }),
  Schema.Struct({ mode: Schema.Literal("track-end") }),
  Schema.Struct({
    mode: Schema.Literal("deadline"),
    deadline: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: maxDateMs })),
  }),
]);
export type SleepTimer = typeof SleepTimer.Type;

export const sleepTimerOff = { mode: "off" } satisfies SleepTimer;
