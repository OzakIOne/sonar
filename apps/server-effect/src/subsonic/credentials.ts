import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { Clock, Effect, Option } from "effect";
import { SqlClient } from "effect/sql";
import { requireLiveCredential, type Credential } from "../auth/credential.ts";
import { insertSecurityEvent, type SecurityActor } from "../repositories/security-events.ts";
import * as credentials from "../repositories/subsonic-credentials.ts";

const SUBSONIC_REST_PATH = "/rest";

const derivedKeyCache = new Map<string, Buffer>();

const derivedKey = (input: { readonly secret: string; readonly purpose: string }): Buffer => {
  const cacheKey = `${input.purpose}\u0000${input.secret}`;
  const cached = derivedKeyCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const key = Buffer.from(hkdfSync("sha256", input.secret, "sonar-subsonic", input.purpose, 32));
  if (derivedKeyCache.size >= 32) derivedKeyCache.clear();
  derivedKeyCache.set(cacheKey, key);
  return key;
};

const encryptionKey = (secret: string): Buffer =>
  derivedKey({ secret, purpose: "password-encryption" });

const apiKeyHashKey = (secret: string): Buffer => derivedKey({ secret, purpose: "api-key-index" });

const apiKeyHashOf = (input: { readonly secret: string; readonly apiKey: string }): string =>
  createHmac("sha256", apiKeyHashKey(input.secret)).update(input.apiKey).digest("hex");

const encrypt = (input: {
  readonly secret: string;
  readonly userId: string;
  readonly plaintext: string;
}): string => {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(input.secret), iv);
  cipher.setAAD(Buffer.from(input.userId, "utf8"));
  const encrypted = Buffer.concat([cipher.update(input.plaintext, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64")).join(":");
};

const decrypt = (input: {
  readonly secret: string;
  readonly userId: string;
  readonly payload: string;
}): string | null => {
  const [ivPart, tagPart, dataPart] = input.payload.split(":");
  if (ivPart === undefined || tagPart === undefined || dataPart === undefined) return null;
  try {
    const decipher = createDecipheriv(
      "aes-256-gcm",
      encryptionKey(input.secret),
      Buffer.from(ivPart, "base64"),
    );
    decipher.setAAD(Buffer.from(input.userId, "utf8"));
    decipher.setAuthTag(Buffer.from(tagPart, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(dataPart, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
};

export const secretsMatch = (expected: string, received: string): boolean =>
  timingSafeEqual(
    createHash("sha256").update(expected).digest(),
    createHash("sha256").update(received).digest(),
  );

const isoSeconds = (millis: number): string =>
  new Date(Math.floor(millis / 1000) * 1000).toISOString().replace(".000Z", "Z");

export const subsonicSettings = Effect.fn("Subsonic.settings")(function* (user: {
  readonly id: string;
  readonly username: string;
}) {
  const stored = yield* credentials.findSubsonicCredential(user.id);
  return {
    configured: Option.isSome(stored),
    username: user.username,
    restPath: SUBSONIC_REST_PATH,
    createdAt: Option.isSome(stored) ? stored.value.created_at : null,
  };
});

export const rotateSubsonicPassword = Effect.fn("Subsonic.rotatePassword")(function* (input: {
  readonly user: { readonly id: string; readonly username: string };
  readonly credential: Credential;
  readonly actor: SecurityActor;
  readonly secret: string;
}) {
  const password = randomBytes(18).toString("base64url");
  const createdAt = isoSeconds(yield* Clock.currentTimeMillis);
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    requireLiveCredential(input.credential).pipe(
      Effect.andThen(
        credentials.replaceSubsonicCredential({
          userId: input.user.id,
          passwordEnc: encrypt({
            secret: input.secret,
            userId: input.user.id,
            plaintext: password,
          }),
          apiKeyHash: apiKeyHashOf({ secret: input.secret, apiKey: password }),
          createdAt,
        }),
      ),
      Effect.andThen(
        insertSecurityEvent({
          userId: input.user.id,
          kind: "subsonic_password_set",
          actor: input.actor,
          subject: null,
        }),
      ),
    ),
  );
  return { username: input.user.username, password, createdAt };
});

export const revokeSubsonicPassword = Effect.fn("Subsonic.revokePassword")(function* (input: {
  readonly userId: string;
  readonly credential: Credential;
  readonly actor: SecurityActor;
}) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* requireLiveCredential(input.credential);
      const existing = yield* credentials.findSubsonicCredential(input.userId);
      if (Option.isNone(existing)) return;
      yield* credentials.deleteSubsonicCredential(input.userId);
      yield* insertSecurityEvent({
        userId: input.userId,
        kind: "subsonic_password_removed",
        actor: input.actor,
        subject: null,
      });
    }),
  );
});

export const subsonicPasswordOf = Effect.fn("Subsonic.passwordOf")(function* (input: {
  readonly userId: string;
  readonly secret: string;
}) {
  const stored = yield* credentials.findSubsonicCredential(input.userId);
  if (Option.isNone(stored)) return Option.none<string>();
  return Option.fromNullOr(
    decrypt({ secret: input.secret, userId: input.userId, payload: stored.value.password_enc }),
  );
});

export const userIdForApiKey = Effect.fn("Subsonic.userIdForApiKey")(function* (input: {
  readonly apiKey: string;
  readonly secret: string;
}) {
  const stored = yield* credentials.findSubsonicCredentialByApiKeyHash(
    apiKeyHashOf({ secret: input.secret, apiKey: input.apiKey }),
  );
  if (Option.isNone(stored)) return Option.none<string>();
  const password = decrypt({
    secret: input.secret,
    userId: stored.value.user_id,
    payload: stored.value.password_enc,
  });
  if (password === null || !secretsMatch(password, input.apiKey)) return Option.none<string>();
  return Option.some(stored.value.user_id);
});
