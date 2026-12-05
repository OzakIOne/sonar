import { Clock, Context, Effect, Layer, Option, Ref, Schema } from "effect";

const WINDOW_MS = 15 * 60 * 1000;
const ACCOUNT_LIMIT = 10;
const ADDRESS_LIMIT = 30;
const MAX_KEYS = 1000;

export class LoginRateLimited extends Schema.TaggedError<LoginRateLimited>()("LoginRateLimited", {
  retryAfterSeconds: Schema.Number,
}) {}

export interface LoginAttempt {
  readonly surface: "web" | "subsonic";
  readonly address: string | null;
  readonly username: string;
}

type FailureLog = ReadonlyMap<string, ReadonlyArray<number>>;

interface Buckets {
  readonly accounts: FailureLog;
  readonly addresses: FailureLog;
}

interface BucketKeys {
  readonly account: string;
  readonly address: string;
}

const keysOf = (attempt: LoginAttempt): BucketKeys => {
  const address = attempt.address ?? "unknown";
  return {
    account: `${attempt.surface}:${address}:${attempt.username.toLowerCase()}`,
    address,
  };
};

const recentFailures = (input: {
  readonly log: FailureLog;
  readonly key: string;
  readonly now: number;
}): ReadonlyArray<number> =>
  (input.log.get(input.key) ?? []).filter((at) => input.now - at < WINDOW_MS);

const keepRiskiest = (log: FailureLog, now: number): FailureLog => {
  if (log.size <= MAX_KEYS) return log;
  const ranked = [...log.keys()]
    .map((key) => ({ key, recent: recentFailures({ log, key, now }) }))
    .filter((entry) => entry.recent.length > 0)
    .sort(
      (left, right) =>
        left.recent.length - right.recent.length ||
        (left.recent.at(-1) ?? 0) - (right.recent.at(-1) ?? 0),
    );
  return new Map(
    ranked.slice(Math.max(0, ranked.length - MAX_KEYS)).map((entry) => [entry.key, entry.recent]),
  );
};

const withFailure = (input: {
  readonly log: FailureLog;
  readonly key: string;
  readonly now: number;
}): FailureLog =>
  keepRiskiest(new Map(input.log).set(input.key, [...recentFailures(input), input.now]), input.now);

const withoutKey = (log: FailureLog, key: string): FailureLog => {
  const next = new Map(log);
  next.delete(key);
  return next;
};

const withoutOneFailure = (input: {
  readonly log: FailureLog;
  readonly key: string;
  readonly at: number;
}): FailureLog => {
  const failures = input.log.get(input.key) ?? [];
  const index = failures.lastIndexOf(input.at);
  if (index < 0) return input.log;
  const remaining = failures.filter((_, position) => position !== index);
  return remaining.length === 0
    ? withoutKey(input.log, input.key)
    : new Map(input.log).set(input.key, remaining);
};

const waitBelowLimit = (input: {
  readonly failures: ReadonlyArray<number>;
  readonly limit: number;
  readonly now: number;
}): number => {
  if (input.failures.length < input.limit) return 0;
  const releasing = input.failures[input.failures.length - input.limit] ?? input.now;
  return releasing + WINDOW_MS - input.now;
};

const blockedForMs = (input: {
  readonly buckets: Buckets;
  readonly keys: BucketKeys;
  readonly now: number;
}): number =>
  Math.max(
    waitBelowLimit({
      failures: recentFailures({
        log: input.buckets.accounts,
        key: input.keys.account,
        now: input.now,
      }),
      limit: ACCOUNT_LIMIT,
      now: input.now,
    }),
    waitBelowLimit({
      failures: recentFailures({
        log: input.buckets.addresses,
        key: input.keys.address,
        now: input.now,
      }),
      limit: ADDRESS_LIMIT,
      now: input.now,
    }),
  );

const admit = (input: {
  readonly buckets: Buckets;
  readonly keys: BucketKeys;
  readonly now: number;
}): readonly [number, Buckets] => {
  const blockedMs = blockedForMs(input);
  if (blockedMs > 0) return [blockedMs, input.buckets];
  return [
    0,
    {
      accounts: withFailure({
        log: input.buckets.accounts,
        key: input.keys.account,
        now: input.now,
      }),
      addresses: withFailure({
        log: input.buckets.addresses,
        key: input.keys.address,
        now: input.now,
      }),
    },
  ];
};

const succeed = (input: {
  readonly buckets: Buckets;
  readonly keys: BucketKeys;
  readonly at: number;
}): Buckets => ({
  accounts: withoutKey(input.buckets.accounts, input.keys.account),
  addresses: withoutOneFailure({
    log: input.buckets.addresses,
    key: input.keys.address,
    at: input.at,
  }),
});

export class LoginLimiter extends Context.Service<
  LoginLimiter,
  {
    readonly guard: <A, E, R>(input: {
      readonly attempt: LoginAttempt;
      readonly verify: Effect.Effect<Option.Option<A>, E, R>;
    }) => Effect.Effect<Option.Option<A>, E | LoginRateLimited, R>;
  }
>()("sonar/auth/LoginLimiter") {
  static readonly layer = Layer.effect(
    LoginLimiter,
    Effect.gen(function* () {
      const state = yield* Ref.make<Buckets>({ accounts: new Map(), addresses: new Map() });
      const guard = <A, E, R>(input: {
        readonly attempt: LoginAttempt;
        readonly verify: Effect.Effect<Option.Option<A>, E, R>;
      }) =>
        Effect.gen(function* () {
          const keys = keysOf(input.attempt);
          const now = yield* Clock.currentTimeMillis;
          const blockedMs = yield* Ref.modify(state, (buckets) => admit({ buckets, keys, now }));
          if (blockedMs > 0) {
            return yield* new LoginRateLimited({ retryAfterSeconds: Math.ceil(blockedMs / 1000) });
          }
          const verified = yield* input.verify;
          if (Option.isSome(verified)) {
            yield* Ref.update(state, (buckets) => succeed({ buckets, keys, at: now }));
          }
          return verified;
        }).pipe(Effect.withSpan("LoginLimiter.guard"));
      return LoginLimiter.of({ guard });
    }),
  );
}
