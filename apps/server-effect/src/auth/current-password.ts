import { Effect, Option } from "effect";
import { httpError, rateLimited } from "../http/problem.ts";
import { LoginLimiter } from "./login-limiter.ts";
import { verifyPassword } from "./password.ts";

export const verifyCurrentPassword = Effect.fn("Auth.verifyCurrentPassword")(function* (input: {
  readonly username: string;
  readonly passwordHash: string;
  readonly password: string;
  readonly address: string | null;
}) {
  const limiter = yield* LoginLimiter;
  const valid = yield* limiter
    .guard({
      attempt: { surface: "web", address: input.address, username: input.username },
      verify: verifyPassword(input.password, input.passwordHash).pipe(
        Effect.map((matches) => (matches ? Option.some(true) : Option.none<boolean>())),
      ),
    })
    .pipe(
      Effect.catchTag("LoginRateLimited", (limited) =>
        Effect.fail(
          rateLimited({
            detail: "Too many password attempts",
            retryAfterSeconds: limited.retryAfterSeconds,
          }),
        ),
      ),
    );
  if (Option.isNone(valid)) {
    return yield* Effect.fail(
      httpError({
        status: 401,
        code: "invalid_credentials",
        detail: "Current password is invalid",
      }),
    );
  }
});
