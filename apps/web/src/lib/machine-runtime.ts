import { Effect } from "effect";

export const runMachineSync = <A, E>(effect: Effect.Effect<A, E>): A => Effect.runSync(effect);
