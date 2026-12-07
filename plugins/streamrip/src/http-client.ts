import { Clock, Context, Duration, Effect, Layer, Ref, Schedule, Schema } from "effect";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:83.0) Gecko/20100101 Firefox/83.0";

const DEFAULT_REQUESTS_PER_MINUTE = 60;
const DEFAULT_TIMEOUT: Duration.Input = "30 seconds";
const RATE_LIMIT_WINDOW_MILLIS = 60_000;
const RETRY_ATTEMPTS = 3;
const RETRY_BASE_DELAY: Duration.Input = "500 millis";
const MAX_RETRY_AFTER = Duration.minutes(2);
const TIMEOUT_MESSAGE = "request timed out";
const REDACTED_VALUE = "REDACTED";
const SENSITIVE_QUERY_NAME = /pass|secret|token|key|sig|email|user_?id|app_?id|client_?id|session/i;

export type QueryValue = string | number | boolean | undefined;

export interface HttpRequestOptions {
  readonly headers?: Record<string, string>;
  readonly query?: Record<string, QueryValue>;
}

const buildUrl = (url: string, query?: Record<string, QueryValue>): string => {
  if (query === undefined) return url;
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) {
    if (value !== undefined) search.append(key, String(value));
  }
  const encoded = search.toString();
  if (encoded.length === 0) return url;
  return `${url}${url.includes("?") ? "&" : "?"}${encoded}`;
};

const redactQueryPair = (pair: string): string => {
  const separator = pair.indexOf("=");
  if (separator === -1) return pair;
  const name = pair.slice(0, separator);
  return SENSITIVE_QUERY_NAME.test(name) ? `${name}=${REDACTED_VALUE}` : pair;
};

const redactUrl = (url: string): string => {
  const queryStart = url.indexOf("?");
  if (queryStart === -1) return url;
  const fragmentStart = url.indexOf("#", queryStart);
  const queryEnd = fragmentStart === -1 ? url.length : fragmentStart;
  const query = url
    .slice(queryStart + 1, queryEnd)
    .split("&")
    .map(redactQueryPair)
    .join("&");
  return `${url.slice(0, queryStart + 1)}${query}${url.slice(queryEnd)}`;
};

interface FetchInit {
  readonly method: string;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

export interface HttpClientShape {
  readonly get: (
    url: string,
    options?: HttpRequestOptions,
  ) => Effect.Effect<Response, HttpClientError>;
  readonly getJsonValue: (
    url: string,
    options?: HttpRequestOptions,
  ) => Effect.Effect<unknown, HttpClientError>;
  readonly getJson: <A>(
    url: string,
    schema: { decode: (u: unknown) => Effect.Effect<A, unknown> },
    options?: HttpRequestOptions,
  ) => Effect.Effect<A, HttpClientError>;
  readonly getText: (
    url: string,
    options?: HttpRequestOptions,
  ) => Effect.Effect<string, HttpClientError>;
  readonly post: (
    url: string,
    body: unknown,
    options?: HttpRequestOptions,
  ) => Effect.Effect<Response, HttpClientError>;
  readonly postForm: (
    url: string,
    params: Record<string, string>,
    headers?: Record<string, string>,
  ) => Effect.Effect<Response, HttpClientError>;
  readonly postJsonValue: (
    url: string,
    body: unknown,
    options?: HttpRequestOptions,
  ) => Effect.Effect<unknown, HttpClientError>;
  readonly downloadToFile: (
    url: string,
    path: string,
    onProgress?: (bytes: number) => void,
    headers?: Record<string, string>,
  ) => Effect.Effect<number, HttpClientError>;
  readonly head: (
    url: string,
    headers?: Record<string, string>,
  ) => Effect.Effect<number, HttpClientError>;
}

export class HttpClientError extends Schema.TaggedError<HttpClientError>()("HttpClientError", {
  url: Schema.String,
  status: Schema.Number,
  message: Schema.String,
  retryAfterMs: Schema.optional(Schema.Number),
}) {}

export interface HttpClientOptions {
  readonly requestsPerMinute?: number;
  readonly timeout?: Duration.Input;
  /**
   * Certificate checks stay on: the transport has no per-request TLS switch, so
   * `false` is ignored and reported once through a warning log.
   */
  readonly verifySsl?: boolean;
}

interface RequestErrorInput {
  readonly url: string;
  readonly status: number;
  readonly message: string;
  readonly retryAfterMs?: number | undefined;
}

const requestError = (input: RequestErrorInput): HttpClientError =>
  new HttpClientError({
    url: redactUrl(input.url),
    status: input.status,
    message: input.message,
    retryAfterMs: input.retryAfterMs,
  });

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const retryAfterSeconds = (header: string): number | undefined => {
  const seconds = Number.parseInt(header, 10);
  return Number.isFinite(seconds) && seconds >= 0 ? seconds : undefined;
};

const retryAfterMillis = (header: string | null): Effect.Effect<number | undefined> => {
  if (header === null) return Effect.succeed(undefined);
  const trimmed = header.trim();
  const seconds = retryAfterSeconds(trimmed);
  if (seconds !== undefined) return Effect.succeed(seconds * 1_000);
  const epochMillis = Date.parse(trimmed);
  if (Number.isNaN(epochMillis)) return Effect.succeed(undefined);
  return Clock.currentTimeMillis.pipe(Effect.map((now) => Math.max(epochMillis - now, 0)));
};

export const isRetryableStatus = (status: number): boolean => status === 429 || status >= 500;

const isRetryable = (error: HttpClientError): boolean => isRetryableStatus(error.status);

let verifySslWarningEmitted = false;

const warnVerifySslIgnored: Effect.Effect<void> = Effect.suspend(() => {
  if (verifySslWarningEmitted) return Effect.void;
  verifySslWarningEmitted = true;
  return Effect.logWarning(
    "http.verify_ssl_ignored",
    "certificate checks cannot be disabled per request; keep verification on and point NODE_EXTRA_CA_CERTS at the private CA",
  );
});

interface RateLimitState {
  readonly count: number;
  readonly resetAt: number;
}

interface RateLimitDecision {
  readonly waitMillis: number;
}

export class HttpClient extends Context.Service<HttpClient, HttpClientShape>()(
  "streamrip/HttpClient",
) {
  static Live = (options: HttpClientOptions = {}) =>
    Layer.effect(
      HttpClient,
      Effect.gen(function* () {
        const requestsPerMinute = options.requestsPerMinute ?? DEFAULT_REQUESTS_PER_MINUTE;
        const timeout = options.timeout ?? DEFAULT_TIMEOUT;
        if (options.verifySsl === false) {
          yield* warnVerifySslIgnored;
        }

        const rateLimitRef = yield* Ref.make<RateLimitState>({ count: 0, resetAt: 0 });

        const acquireSlot = Effect.fn("HttpClient.acquireSlot")(function* () {
          if (requestsPerMinute <= 0) return;
          while (true) {
            const now = yield* Clock.currentTimeMillis;
            const decision = yield* Ref.modify(
              rateLimitRef,
              (state): readonly [RateLimitDecision, RateLimitState] => {
                const windowExpired = state.resetAt <= now;
                const count = windowExpired ? 0 : state.count;
                const resetAt = windowExpired ? now + RATE_LIMIT_WINDOW_MILLIS : state.resetAt;
                return count < requestsPerMinute
                  ? [{ waitMillis: 0 }, { count: count + 1, resetAt }]
                  : [{ waitMillis: resetAt - now }, { count, resetAt }];
              },
            );
            if (decision.waitMillis <= 0) return;
            yield* Effect.sleep(Duration.millis(decision.waitMillis));
          }
        });

        const retrySchedule = Schedule.exponential(RETRY_BASE_DELAY).pipe(
          Schedule.jittered,
          Schedule.upTo({ times: RETRY_ATTEMPTS }),
          Schedule.setInputType<HttpClientError>(),
          Schedule.tap(({ input }) =>
            isRetryable(input)
              ? Effect.logWarning("http.request_retry").pipe(
                  Effect.annotateLogs({ url: input.url, status: input.status }),
                )
              : Effect.void,
          ),
          Schedule.modifyDelay(({ input, duration }) =>
            Effect.succeed(
              input.retryAfterMs === undefined
                ? duration
                : Duration.max(
                    duration,
                    Duration.min(Duration.millis(input.retryAfterMs), MAX_RETRY_AFTER),
                  ),
            ),
          ),
        );

        const baseHeaders = { "User-Agent": DEFAULT_USER_AGENT };

        const ensureOk = (
          url: string,
          response: Response,
        ): Effect.Effect<Response, HttpClientError> =>
          response.ok
            ? Effect.succeed(response)
            : Effect.flatMap(
                retryAfterMillis(response.headers.get("retry-after")),
                (retryAfterMs) =>
                  Effect.fail(
                    requestError({
                      url,
                      status: response.status,
                      message: response.statusText,
                      retryAfterMs,
                    }),
                  ),
              );

        const attempt = Effect.fn("HttpClient.attempt")(function* (url: string, init: FetchInit) {
          const response = yield* Effect.tryPromise({
            try: (signal) =>
              fetch(url, {
                ...init,
                headers: {
                  ...baseHeaders,
                  ...init.headers,
                },
                signal,
              }),
            catch: (error) => requestError({ url, status: 0, message: messageOf(error) }),
          }).pipe(
            Effect.timeoutOrElse({
              duration: timeout,
              orElse: () => Effect.fail(requestError({ url, status: 0, message: TIMEOUT_MESSAGE })),
            }),
          );
          return yield* ensureOk(url, response);
        });

        const doFetch = (url: string, init: FetchInit): Effect.Effect<Response, HttpClientError> =>
          Effect.retry(
            Effect.flatMap(acquireSlot(), () => attempt(url, init)),
            { schedule: retrySchedule, while: isRetryable },
          );

        const get = (url: string, options?: HttpRequestOptions) =>
          doFetch(buildUrl(url, options?.query), { method: "GET", headers: options?.headers });

        const getFile = (url: string, headers?: Record<string, string>) =>
          doFetch(buildUrl(url, undefined), { method: "GET", headers });

        const post = (url: string, body: unknown, options?: HttpRequestOptions) =>
          doFetch(buildUrl(url, options?.query), {
            method: "POST",
            headers: { "Content-Type": "application/json", ...options?.headers },
            body: JSON.stringify(body),
          });

        const postForm = (
          url: string,
          params: Record<string, string>,
          headers?: Record<string, string>,
        ) =>
          doFetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/x-www-form-urlencoded",
              ...headers,
            },
            body: new URLSearchParams(params).toString(),
          });

        const getText = (url: string, options?: HttpRequestOptions) =>
          Effect.flatMap(get(url, options), (response) =>
            Effect.tryPromise({
              try: () => response.text(),
              catch: (error) =>
                requestError({ url, status: response.status, message: messageOf(error) }),
            }),
          );

        const readJson = (url: string, response: Response) =>
          Effect.gen(function* () {
            const text = yield* Effect.tryPromise({
              try: () => response.text(),
              catch: (error) =>
                requestError({ url, status: response.status, message: messageOf(error) }),
            });
            return yield* Effect.try({
              try: (): unknown => JSON.parse(text),
              catch: () => requestError({ url, status: response.status, message: "invalid JSON" }),
            });
          });

        const getJsonValue = (url: string, options?: HttpRequestOptions) =>
          Effect.flatMap(get(url, options), (response) => readJson(url, response));

        const getJson = <A>(
          url: string,
          schema: { decode: (u: unknown) => Effect.Effect<A, unknown> },
          options?: HttpRequestOptions,
        ): Effect.Effect<A, HttpClientError> =>
          Effect.flatMap(getJsonValue(url, options), (json) =>
            schema
              .decode(json)
              .pipe(
                Effect.mapError((error) =>
                  requestError({ url, status: 0, message: String(error) }),
                ),
              ),
          );

        const postJsonValue = (url: string, body: unknown, options?: HttpRequestOptions) =>
          Effect.flatMap(post(url, body, options), (response) => readJson(url, response));

        const downloadToFile = (
          url: string,
          path: string,
          onProgress?: (bytes: number) => void,
          headers?: Record<string, string>,
        ): Effect.Effect<number, HttpClientError> =>
          Effect.gen(function* () {
            const response = yield* getFile(url, headers);
            const total = Number(response.headers.get("content-length") ?? 0);
            const reader = response.body?.getReader();
            if (reader === undefined) {
              const buffer = yield* Effect.tryPromise({
                try: () => response.arrayBuffer(),
                catch: (error) =>
                  requestError({ url, status: response.status, message: messageOf(error) }),
              });
              const fs = yield* Effect.promise(() => import("node:fs/promises"));
              yield* Effect.promise(() => fs.writeFile(path, Buffer.from(buffer)));
              onProgress?.(buffer.byteLength);
              return buffer.byteLength || total;
            }
            const fs = yield* Effect.promise(() => import("node:fs/promises"));
            const handle = yield* Effect.promise(() => fs.open(path, "w"));
            let received = 0;
            yield* Effect.gen(function* () {
              while (true) {
                const { done, value } = yield* Effect.tryPromise({
                  try: () => reader.read(),
                  catch: (error) =>
                    requestError({ url, status: response.status, message: messageOf(error) }),
                });
                if (done) return;
                received += value.byteLength;
                yield* Effect.promise(() => handle.write(value));
                onProgress?.(value.byteLength);
              }
            }).pipe(Effect.ensuring(Effect.promise(() => handle.close().catch(() => undefined))));
            return received || total;
          });

        const head = (url: string, headers?: Record<string, string>) =>
          Effect.map(doFetch(url, { method: "HEAD", headers }), (response) =>
            Number(response.headers.get("content-length") ?? 0),
          );

        return HttpClient.of({
          get,
          getJsonValue,
          getJson,
          getText,
          post,
          postForm,
          postJsonValue,
          downloadToFile,
          head,
        });
      }),
    );
}

export const HttpClientLive = HttpClient.Live;
