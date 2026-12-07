import { Context, Effect, Layer, Ref, Schema } from "effect";

const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:83.0) Gecko/20100101 Firefox/83.0";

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
}) {}

export interface HttpClientOptions {
  readonly requestsPerMinute?: number;
  readonly verifySsl?: boolean;
}

export class HttpClient extends Context.Service<HttpClient, HttpClientShape>()(
  "streamrip/HttpClient",
) {
  static Live = (options: HttpClientOptions = {}) =>
    Layer.effect(
      HttpClient,
      Effect.gen(function* () {
        if (options.verifySsl === false) {
          process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "0";
        }

        const rateLimitRef = yield* Ref.make({ count: 0, resetAt: Date.now() + 60_000 });
        const requestsPerMinute = options.requestsPerMinute ?? 60;

        const rateLimited = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
          Effect.gen(function* () {
            if (requestsPerMinute <= 0) return yield* effect;
            const now = Date.now();
            const state = yield* Ref.get(rateLimitRef);
            if (now > state.resetAt) {
              yield* Ref.set(rateLimitRef, { count: 0, resetAt: now + 60_000 });
            }
            const current = yield* Ref.get(rateLimitRef);
            if (current.count >= requestsPerMinute) {
              const waitMs = current.resetAt - now;
              yield* Effect.sleep(waitMs);
              yield* Ref.set(rateLimitRef, { count: 0, resetAt: Date.now() + 60_000 });
            }
            yield* Ref.update(rateLimitRef, (s) => ({ ...s, count: s.count + 1 }));
            return yield* effect;
          });

        const baseHeaders = { "User-Agent": DEFAULT_USER_AGENT };

        const fetchAttempt = (
          url: string,
          init: FetchInit,
        ): Effect.Effect<Response, HttpClientError> =>
          Effect.tryPromise({
            try: () =>
              fetch(url, {
                ...init,
                headers: {
                  ...baseHeaders,
                  ...init.headers,
                },
              }),
            catch: (err) =>
              new HttpClientError({
                url: url,
                status: 0,
                message: err instanceof Error ? err.message : String(err),
              }),
          });

        const doFetch = (url: string, init: FetchInit): Effect.Effect<Response, HttpClientError> =>
          rateLimited(fetchAttempt(url, init));

        const ensureOk = (url: string, resp: Response): Effect.Effect<Response, HttpClientError> =>
          resp.ok
            ? Effect.succeed(resp)
            : Effect.fail(
                new HttpClientError({ url: url, status: resp.status, message: resp.statusText }),
              );

        const get = (url: string, options?: HttpRequestOptions) =>
          Effect.flatMap(
            doFetch(buildUrl(url, options?.query), {
              method: "GET",
              headers: options?.headers,
            }),
            (resp) => ensureOk(url, resp),
          );

        const getFile = (url: string, headers?: Record<string, string>) =>
          Effect.flatMap(
            fetchAttempt(buildUrl(url, undefined), { method: "GET", headers }),
            (resp) => ensureOk(url, resp),
          );

        const post = (url: string, body: unknown, options?: HttpRequestOptions) =>
          Effect.flatMap(
            doFetch(buildUrl(url, options?.query), {
              method: "POST",
              headers: { "Content-Type": "application/json", ...options?.headers },
              body: JSON.stringify(body),
            }),
            (resp) => ensureOk(url, resp),
          );

        const postForm = (
          url: string,
          params: Record<string, string>,
          headers?: Record<string, string>,
        ) =>
          Effect.flatMap(
            doFetch(url, {
              method: "POST",
              headers: {
                "Content-Type": "application/x-www-form-urlencoded",
                ...headers,
              },
              body: new URLSearchParams(params).toString(),
            }),
            (resp) => ensureOk(url, resp),
          );

        const getText = (url: string, options?: HttpRequestOptions) =>
          Effect.flatMap(get(url, options), (resp) =>
            Effect.tryPromise({
              try: () => resp.text(),
              catch: (err) =>
                new HttpClientError({ url: url, status: resp.status, message: String(err) }),
            }),
          );

        const readJson = (url: string, resp: Response) =>
          Effect.gen(function* () {
            const text = yield* Effect.tryPromise({
              try: () => resp.text(),
              catch: (err) =>
                new HttpClientError({ url: url, status: resp.status, message: String(err) }),
            });
            return yield* Effect.try({
              try: (): unknown => JSON.parse(text),
              catch: () =>
                new HttpClientError({ url: url, status: resp.status, message: "invalid JSON" }),
            });
          });

        const getJsonValue = (url: string, options?: HttpRequestOptions) =>
          Effect.flatMap(get(url, options), (resp) => readJson(url, resp));

        const getJson = <A>(
          url: string,
          schema: { decode: (u: unknown) => Effect.Effect<A, unknown> },
          options?: HttpRequestOptions,
        ): Effect.Effect<A, HttpClientError> =>
          Effect.flatMap(getJsonValue(url, options), (json) =>
            schema
              .decode(json)
              .pipe(
                Effect.mapError(
                  (err) => new HttpClientError({ url: url, status: 0, message: String(err) }),
                ),
              ),
          );

        const postJsonValue = (url: string, body: unknown, options?: HttpRequestOptions) =>
          Effect.flatMap(post(url, body, options), (resp) => readJson(url, resp));

        const downloadToFile = (
          url: string,
          path: string,
          onProgress?: (bytes: number) => void,
          headers?: Record<string, string>,
        ): Effect.Effect<number, HttpClientError> =>
          Effect.gen(function* () {
            const resp = yield* getFile(url, headers);
            const total = Number(resp.headers.get("content-length") ?? 0);
            const reader = resp.body?.getReader();
            if (reader === undefined) {
              const buf = yield* Effect.tryPromise({
                try: () => resp.arrayBuffer(),
                catch: (err) =>
                  new HttpClientError({ url: url, status: resp.status, message: String(err) }),
              });
              const fs = yield* Effect.promise(() => import("node:fs/promises"));
              yield* Effect.promise(() => fs.writeFile(path, Buffer.from(buf)));
              onProgress?.(buf.byteLength);
              return buf.byteLength || total;
            }
            const fs = yield* Effect.promise(() => import("node:fs/promises"));
            const handle = yield* Effect.promise(() => fs.open(path, "w"));
            let received = 0;
            yield* Effect.gen(function* () {
              while (true) {
                const { done, value } = yield* Effect.tryPromise({
                  try: () => reader.read(),
                  catch: (err) =>
                    new HttpClientError({ url: url, status: resp.status, message: String(err) }),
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
          Effect.flatMap(doFetch(url, { method: "HEAD", headers }), (resp) =>
            resp.ok
              ? Effect.succeed(Number(resp.headers.get("content-length") ?? 0))
              : Effect.fail(
                  new HttpClientError({ url: url, status: resp.status, message: resp.statusText }),
                ),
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
