import { Effect, SubscriptionRef } from "effect";

export const makeState = <Value>(initial: Value) => {
  const reference = Effect.runSync(SubscriptionRef.make(initial));
  return {
    get: () => Effect.runSync(SubscriptionRef.get(reference)),
    set: (value: Value) => Effect.runSync(SubscriptionRef.set(reference, value)),
    changes: SubscriptionRef.changes(reference),
  };
};
