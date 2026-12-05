import { Clock, Context, Data, Deferred, Effect, Exit, Layer, Option, Ref, Schema } from "effect";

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

interface LimiterState {
  readonly accounts: FailureLog;
  readonly addresses: FailureLog;
  readonly pendingAccounts: ReadonlyMap<string, number>;
  readonly pendingAddresses: ReadonlyMap<string, number>;
  readonly released: Deferred.Deferred<void>;
}

type Admission = Data.TaggedEnum<{
  Admitted: {};
  Busy: { readonly released: Deferred.Deferred<void> };
  Blocked: { readonly retryAfterMs: number };
}>;

const Admission = Data.taggedEnum<Admission>();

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

const waitBelowLimit = (input: {
  readonly failures: ReadonlyArray<number>;
  readonly limit: number;
  readonly now: number;
}): number => {
  if (input.failures.length < input.limit) return 0;
  const releasing = input.failures[input.failures.length - input.limit] ?? input.now;
  return releasing + WINDOW_MS - input.now;
};

const withPending = (input: {
  readonly pending: ReadonlyMap<string, number>;
  readonly key: string;
  readonly delta: number;
}): ReadonlyMap<string, number> => {
  const next = new Map(input.pending);
  const count = (input.pending.get(input.key) ?? 0) + input.delta;
  if (count > 0) next.set(input.key, count);
  else next.delete(input.key);
  return next;
};

const admit = (input: {
  readonly state: LimiterState;
  readonly keys: BucketKeys;
  readonly now: number;
}): readonly [Admission, LimiterState] => {
  const { state, keys, now } = input;
  const accountFailures = recentFailures({ log: state.accounts, key: keys.account, now });
  const addressFailures = recentFailures({ log: state.addresses, key: keys.address, now });
  const retryAfterMs = Math.max(
    waitBelowLimit({ failures: accountFailures, limit: ACCOUNT_LIMIT, now }),
    waitBelowLimit({ failures: addressFailures, limit: ADDRESS_LIMIT, now }),
  );
  if (retryAfterMs > 0) return [Admission.Blocked({ retryAfterMs }), state];
  const busy =
    accountFailures.length + (state.pendingAccounts.get(keys.account) ?? 0) >= ACCOUNT_LIMIT ||
    addressFailures.length + (state.pendingAddresses.get(keys.address) ?? 0) >= ADDRESS_LIMIT;
  if (busy) return [Admission.Busy({ released: state.released }), state];
  return [
    Admission.Admitted(),
    {
      ...state,
      pendingAccounts: withPending({ pending: state.pendingAccounts, key: keys.account, delta: 1 }),
      pendingAddresses: withPending({
        pending: state.pendingAddresses,
        key: keys.address,
        delta: 1,
      }),
    },
  ];
};

const settle = (input: {
  readonly state: LimiterState;
  readonly keys: BucketKeys;
  readonly succeeded: boolean;
  readonly now: number;
  readonly released: Deferred.Deferred<void>;
}): LimiterState => {
  const { state, keys, now } = input;
  const pending = {
    pendingAccounts: withPending({ pending: state.pendingAccounts, key: keys.account, delta: -1 }),
    pendingAddresses: withPending({
      pending: state.pendingAddresses,
      key: keys.address,
      delta: -1,
    }),
    released: input.released,
  };
  if (input.succeeded) {
    return { ...state, ...pending, accounts: withoutKey(state.accounts, keys.account) };
  }
  return {
    ...state,
    ...pending,
    accounts: withFailure({ log: state.accounts, key: keys.account, now }),
    addresses: withFailure({ log: state.addresses, key: keys.address, now }),
  };
};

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
      const state = yield* Ref.make<LimiterState>({
        accounts: new Map(),
        addresses: new Map(),
        pendingAccounts: new Map(),
        pendingAddresses: new Map(),
        released: yield* Deferred.make<void>(),
      });

      const tryAdmit = (keys: BucketKeys) =>
        Effect.flatMap(Clock.currentTimeMillis, (now) =>
          Ref.modify(state, (current) => admit({ state: current, keys, now })),
        );

      const release = (input: { readonly keys: BucketKeys; readonly succeeded: boolean }) =>
        Effect.gen(function* () {
          const released = yield* Deferred.make<void>();
          const now = yield* Clock.currentTimeMillis;
          const previous = yield* Ref.modify(state, (current) => [
            current.released,
            settle({ state: current, keys: input.keys, succeeded: input.succeeded, now, released }),
          ]);
          yield* Deferred.succeed(previous, undefined);
        });

      const guard = <A, E, R>(input: {
        readonly attempt: LoginAttempt;
        readonly verify: Effect.Effect<Option.Option<A>, E, R>;
      }) =>
        Effect.uninterruptibleMask((restore) =>
          Effect.gen(function* () {
            const keys = keysOf(input.attempt);
            let admission = yield* tryAdmit(keys);
            while (admission._tag === "Busy") {
              yield* restore(Deferred.await(admission.released));
              admission = yield* tryAdmit(keys);
            }
            if (admission._tag === "Blocked") {
              return yield* new LoginRateLimited({
                retryAfterSeconds: Math.ceil(admission.retryAfterMs / 1000),
              });
            }
            return yield* restore(input.verify).pipe(
              Effect.onExit((exit) =>
                release({ keys, succeeded: Exit.isSuccess(exit) && Option.isSome(exit.value) }),
              ),
            );
          }),
        ).pipe(Effect.withSpan("LoginLimiter.guard"));
      return LoginLimiter.of({ guard });
    }),
  );
}
