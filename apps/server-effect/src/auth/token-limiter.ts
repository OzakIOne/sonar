import { Clock, Context, Effect, Layer, Ref, Schema } from "effect";
import { hashToken } from "./tokens.ts";
import { addressKey } from "./address-key.ts";

const WINDOW_MS = 15 * 60 * 1000;
const DISTINCT_LIMIT = 20;
const MAX_ADDRESSES = 1000;
const MAX_HASHES_PER_ADDRESS = 20;

export class TokenRateLimited extends Schema.TaggedError<
  TokenRateLimited,
  { readonly brand: unique symbol }
>()("TokenRateLimited", {
  retryAfterSeconds: Schema.Number,
}) {}

interface FailureEntry {
  readonly hash: string;
  readonly at: number;
}

type AddressLog = ReadonlyMap<string, ReadonlyArray<FailureEntry>>;

interface LimiterState {
  readonly addresses: AddressLog;
}

const recent = (entries: ReadonlyArray<FailureEntry>, now: number): ReadonlyArray<FailureEntry> =>
  entries.filter((entry) => now - entry.at < WINDOW_MS);

const lastAt = (entries: ReadonlyArray<FailureEntry>): number => entries.at(-1)?.at ?? 0;

const keepRiskiest = (addresses: AddressLog, now: number): AddressLog => {
  if (addresses.size <= MAX_ADDRESSES) return addresses;
  const ranked = [...addresses.entries()]
    .map(([key, entries]) => ({ key, recent: recent(entries, now) }))
    .filter((entry) => entry.recent.length > 0)
    .sort(
      (left, right) =>
        left.recent.length - right.recent.length || lastAt(left.recent) - lastAt(right.recent),
    );
  return new Map(
    ranked
      .slice(Math.max(0, ranked.length - MAX_ADDRESSES))
      .map((entry) => [entry.key, entry.recent]),
  );
};

const replaceAddress = (input: {
  readonly addresses: AddressLog;
  readonly key: string;
  readonly entries: ReadonlyArray<FailureEntry>;
}): AddressLog => {
  const next = new Map(input.addresses);
  if (input.entries.length === 0) next.delete(input.key);
  else next.set(input.key, input.entries);
  return next;
};

const addFailure = (input: {
  readonly state: LimiterState;
  readonly key: string;
  readonly hash: string;
  readonly now: number;
}): { readonly state: LimiterState; readonly becameBlocked: boolean } => {
  const existing = input.state.addresses.get(input.key) ?? [];
  const current = recent(existing, input.now);
  if (current.some((entry) => entry.hash === input.hash)) {
    if (current.length === existing.length) return { state: input.state, becameBlocked: false };
    return {
      state: {
        addresses: replaceAddress({
          addresses: input.state.addresses,
          key: input.key,
          entries: current,
        }),
      },
      becameBlocked: false,
    };
  }
  if (current.length >= MAX_HASHES_PER_ADDRESS) {
    return { state: input.state, becameBlocked: false };
  }
  const entries = [...current, { hash: input.hash, at: input.now }];
  const addresses = keepRiskiest(new Map(input.state.addresses).set(input.key, entries), input.now);
  return { state: { addresses }, becameBlocked: entries.length >= DISTINCT_LIMIT };
};

const retryAfterOf = (input: {
  readonly state: LimiterState;
  readonly key: string;
  readonly now: number;
}): { readonly state: LimiterState; readonly retryAfterMs: number } => {
  const existing = input.state.addresses.get(input.key);
  if (existing === undefined) return { state: input.state, retryAfterMs: 0 };
  const current = recent(existing, input.now);
  const state =
    current.length === existing.length
      ? input.state
      : {
          addresses: replaceAddress({
            addresses: input.state.addresses,
            key: input.key,
            entries: current,
          }),
        };
  if (current.length < DISTINCT_LIMIT) return { state, retryAfterMs: 0 };
  const releasing = current[current.length - DISTINCT_LIMIT];
  if (releasing === undefined) return { state, retryAfterMs: 0 };
  return { state, retryAfterMs: Math.max(1, releasing.at + WINDOW_MS - input.now) };
};

export class TokenLimiter extends Context.Service<
  TokenLimiter,
  {
    readonly assertAllowed: (input: {
      readonly address: string | null;
    }) => Effect.Effect<void, TokenRateLimited>;
    readonly recordFailure: (input: {
      readonly address: string | null;
      readonly token: string;
    }) => Effect.Effect<void>;
  }
>()("sonar/auth/TokenLimiter") {
  static readonly layer = Layer.effect(
    TokenLimiter,
    Effect.gen(function* () {
      const state = yield* Ref.make<LimiterState>({ addresses: new Map() });

      const assertAllowed = Effect.fn("TokenLimiter.assertAllowed")(function* (input: {
        readonly address: string | null;
      }) {
        const now = yield* Clock.currentTimeMillis;
        const retryAfterMs = yield* Ref.modify(state, (current) => {
          const result = retryAfterOf({ state: current, key: addressKey(input.address), now });
          return [result.retryAfterMs, result.state] as const;
        });
        if (retryAfterMs <= 0) return;
        return yield* Effect.fail(
          new TokenRateLimited({ retryAfterSeconds: Math.ceil(retryAfterMs / 1000) }),
        );
      });

      const recordFailure = Effect.fn("TokenLimiter.recordFailure")(function* (input: {
        readonly address: string | null;
        readonly token: string;
      }) {
        const now = yield* Clock.currentTimeMillis;
        const key = addressKey(input.address);
        const hash = hashToken(input.token);
        const becameBlocked = yield* Ref.modify(state, (current) => {
          const result = addFailure({ state: current, key, hash, now });
          return [result.becameBlocked, result.state] as const;
        });
        if (!becameBlocked) return;
        yield* Effect.logWarning("auth.token_limiter.blocked").pipe(
          Effect.annotateLogs({ address: key }),
        );
      });

      return TokenLimiter.of({ assertAllowed, recordFailure });
    }),
  );
}
