import { Clock, Effect, Schema } from "effect";
import { HttpClient, HttpClientError } from "./http-client.ts";

export class SpooferError extends Schema.TaggedError<
  SpooferError,
  { readonly brand: unique symbol }
>()("SpooferError", {
  message: Schema.String,
}) {}

const SEED_TIMEZONE_REGEX =
  /[a-z]\.initialSeed\("(?<seed>[\w=]+)",window\.utimezone\.(?<timezone>[a-z]+)\)/g;
const APP_ID_REGEX =
  /production:\{api:\{appId:"(?<app_id>\d{9})",appSecret:"(?<app_secret>\w{32})"/;

export const getAppIdAndSecrets = Effect.gen(function* () {
  const client = yield* HttpClient;

  const loginPage = yield* client
    .getText("https://play.qobuz.com/login")
    .pipe(
      Effect.mapError(
        (err) => new SpooferError({ message: `Failed to fetch login page: ${err.message}` }),
      ),
    );

  const bundleUrlMatch =
    /<script src="(\/resources\/\d+\.\d+\.\d+-[a-z]\d{3}\/bundle\.js)"><\/script>/.exec(loginPage);
  if (bundleUrlMatch === null || bundleUrlMatch[1] === undefined) {
    return yield* Effect.fail(new SpooferError({ message: "Could not find bundle.js URL" }));
  }
  const bundleUrl = bundleUrlMatch[1];

  const bundle = yield* client
    .getText(`https://play.qobuz.com${bundleUrl}`)
    .pipe(
      Effect.mapError(
        (err) => new SpooferError({ message: `Failed to fetch bundle: ${err.message}` }),
      ),
    );

  const appIdMatch = APP_ID_REGEX.exec(bundle);
  if (appIdMatch?.groups === undefined || appIdMatch.groups["app_id"] === undefined) {
    return yield* Effect.fail(new SpooferError({ message: "Could not find app_id in bundle" }));
  }
  const appId: string = appIdMatch.groups["app_id"];

  const secrets = new Map<string, string[]>();
  let seedMatch: RegExpExecArray | null;
  SEED_TIMEZONE_REGEX.lastIndex = 0;
  while ((seedMatch = SEED_TIMEZONE_REGEX.exec(bundle)) !== null) {
    if (seedMatch.groups === undefined) continue;
    const seed = seedMatch.groups["seed"];
    const timezone = seedMatch.groups["timezone"];
    if (seed !== undefined && timezone !== undefined) {
      secrets.set(timezone, [seed]);
    }
  }

  const seeded = [...secrets.entries()];
  const keypairs: Array<[string, string[]]> = [];
  const first = seeded[0];
  const second = seeded[1];
  if (first !== undefined && second !== undefined) {
    keypairs.push(second, first);
  } else if (first !== undefined) {
    keypairs.push(first);
  }
  keypairs.push(...seeded.slice(2));

  const timezones = [...secrets.keys()];
  const infoExtrasRegex = new RegExp(
    `name:"\\w+/(?<timezone>${timezones.map((t) => t.charAt(0).toUpperCase() + t.slice(1)).join("|")})",info:"(?<info>[\\w=]+)",extras:"(?<extras>[\\w=]+)"`,
    "g",
  );

  let infoMatch: RegExpExecArray | null;
  while ((infoMatch = infoExtrasRegex.exec(bundle)) !== null) {
    if (infoMatch.groups === undefined) continue;
    const tz = infoMatch.groups["timezone"]?.toLowerCase();
    const info = infoMatch.groups["info"];
    const extras = infoMatch.groups["extras"];
    if (tz !== undefined && info !== undefined && extras !== undefined) {
      const existing = secrets.get(tz) ?? [];
      existing.push(info, extras);
      secrets.set(tz, existing);
    }
  }

  const secretList: string[] = [];
  for (const [, parts] of keypairs) {
    const joined = parts.join("").slice(0, -44);
    try {
      const decoded = Buffer.from(joined, "base64").toString("utf-8");
      if (decoded.length > 0) secretList.push(decoded);
    } catch {
      // skip invalid
    }
  }

  if (secretList.length === 0) {
    return yield* Effect.fail(new SpooferError({ message: "No valid secrets extracted" }));
  }

  return { appId, secrets: secretList };
});

export interface SecretProbe {
  readonly trackId: string;
  readonly quality: number;
  readonly secret: string;
  readonly appId: string;
  readonly userAuthToken: string;
}

const discardBody = (response: Response): Effect.Effect<{ status: number }> =>
  Effect.tryPromise({
    try: () => response.body?.cancel() ?? Promise.resolve(),
    catch: () => undefined,
  }).pipe(Effect.ignore, Effect.as({ status: response.status }));

export const testSecret = (probe: SecretProbe, now: number) =>
  Effect.gen(function* () {
    const client = yield* HttpClient;
    const formatId = getQobuzFormatId(probe.quality);
    const ts = Math.floor(now / 1000);
    const sig = makeRequestSig({
      trackId: probe.trackId,
      formatId,
      timestamp: ts,
      secret: probe.secret,
    });
    const url = `https://www.qobuz.com/api.json/0.2/track/getFileUrl?track_id=${probe.trackId}&format_id=${formatId}&intent=stream&request_ts=${ts}&request_sig=${sig}`;
    const result = yield* client
      .get(url, {
        headers: {
          "X-App-Id": probe.appId,
          "X-User-Auth-Token": probe.userAuthToken,
        },
      })
      .pipe(
        Effect.flatMap(discardBody),
        Effect.catch((err: unknown) =>
          err instanceof HttpClientError
            ? Effect.succeed({ status: err.status })
            : Effect.fail(err instanceof Error ? err : new Error(String(err))),
        ),
      );
    if (result.status === 400) return null;
    if (result.status === 200 || result.status === 401) return probe.secret;
    return null;
  });

export const getValidSecret = (
  secrets: ReadonlyArray<string>,
  session: { readonly appId: string; readonly userAuthToken: string },
) =>
  Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const results = yield* Effect.forEach(
      secrets,
      (secret) =>
        testSecret(
          {
            trackId: "19512574",
            quality: 4,
            secret,
            appId: session.appId,
            userAuthToken: session.userAuthToken,
          },
          now,
        ),
      { concurrency: secrets.length },
    );
    const working = results.filter((s): s is string => s !== null);
    const first = working[0];
    if (first === undefined) {
      return yield* Effect.fail(
        new SpooferError({ message: `No valid secret found among ${secrets.length} candidates` }),
      );
    }
    return first;
  });

const QOBUZ_QUALITY_FORMAT_MAP: Record<number, string> = {
  0: "5",
  1: "5",
  2: "6",
  3: "7",
  4: "27",
};

export const getQobuzFormatId = (quality: number): string =>
  QOBUZ_QUALITY_FORMAT_MAP[quality] ?? "6";

export const makeRequestSig = (input: {
  readonly trackId: string;
  readonly formatId: string;
  readonly timestamp: number;
  readonly secret: string;
}): string => {
  const raw = `trackgetFileUrlformat_id${input.formatId}intentstreamtrack_id${input.trackId}${input.timestamp}${input.secret}`;
  return md5Hex(raw);
};

import { createHash } from "node:crypto";

const md5Hex = (input: string): string => createHash("md5").update(input, "utf-8").digest("hex");
