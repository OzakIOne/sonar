import { describe, expect, it } from "vitest";
import { Effect, Fiber, Layer, Logger, Result } from "effect";
import { TestClock } from "effect/testing";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  HttpClient,
  HttpClientError,
  type HttpClientOptions,
  isRetryableStatus,
} from "./http-client.ts";

interface Captured {
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly method: string;
}

interface Reply {
  readonly status: number;
  readonly headers?: Record<string, string>;
  readonly body?: string;
}

const okBody = JSON.stringify({ ok: true });

const okReply: Reply = {
  status: 200,
  headers: { "content-type": "application/json" },
  body: okBody,
};

const withServer = async <A>(
  run: (port: number, captured: Array<Captured>) => Promise<A>,
  respond?: (attempt: number) => Reply | undefined,
): Promise<A> => {
  const captured: Array<Captured> = [];
  let attempts = 0;
  const server = createServer((request, response) => {
    captured.push({
      url: request.url ?? "",
      headers: request.headers,
      method: request.method ?? "",
    });
    attempts += 1;
    const reply = respond === undefined ? okReply : respond(attempts);
    if (reply === undefined) return;
    response.writeHead(reply.status, reply.headers ?? {});
    response.end(reply.body ?? "");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  try {
    return await run(port, captured);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

const waitForRequests = async (captured: Array<Captured>, count: number): Promise<void> => {
  while (captured.length < count) {
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 20));

const request = <A, E>(
  effect: Effect.Effect<A, E, HttpClient>,
  options: HttpClientOptions = {},
): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, HttpClient.Live({ requestsPerMinute: -1, ...options })));

const runWithTestClock = <A, E>(
  effect: Effect.Effect<A, E, HttpClient>,
  options: HttpClientOptions,
): Promise<A> =>
  Effect.runPromise(
    Effect.provide(effect, Layer.merge(HttpClient.Live(options), TestClock.layer())),
  );

describe("HttpClient request building", () => {
  it("puts query values in the URL and keeps custom headers separate", async () => {
    await withServer(async (port, captured) => {
      const result = await request(
        Effect.flatMap(HttpClient, (client) =>
          client.getJsonValue(`http://127.0.0.1:${port}/album/get`, {
            headers: { "X-App-Id": "42" },
            query: { album_id: "7", limit: 500, offset: 0 },
          }),
        ),
      );

      expect(result).toEqual({ ok: true });
      expect(captured).toHaveLength(1);
      expect(captured[0]?.url).toBe("/album/get?album_id=7&limit=500&offset=0");
      expect(captured[0]?.headers["x-app-id"]).toBe("42");
      expect(captured[0]?.headers["album_id"]).toBeUndefined();
      expect(captured[0]?.headers["limit"]).toBeUndefined();
    });
  });

  it("appends to an existing query string", async () => {
    await withServer(async (port, captured) => {
      await request(
        Effect.flatMap(HttpClient, (client) =>
          client.getText(`http://127.0.0.1:${port}/search?q=blue`, {
            query: { limit: 5 },
          }),
        ),
      );
      expect(captured[0]?.url).toBe("/search?q=blue&limit=5");
    });
  });

  it("drops undefined query values and encodes the rest", async () => {
    await withServer(async (port, captured) => {
      await request(
        Effect.flatMap(HttpClient, (client) =>
          client.getText(`http://127.0.0.1:${port}/search`, {
            query: { q: "fleetwood mac", offset: undefined, extra: "" },
          }),
        ),
      );
      expect(captured[0]?.url).toBe("/search?q=fleetwood+mac&extra=");
    });
  });

  it("sends a JSON body when posting", async () => {
    await withServer(async (port, captured) => {
      await request(
        Effect.flatMap(HttpClient, (client) =>
          client.post({ url: `http://127.0.0.1:${port}/media`, body: { track_tokens: ["t"] } }),
        ),
      );
      expect(captured[0]?.method).toBe("POST");
      expect(captured[0]?.headers["content-type"]).toBe("application/json");
    });
  });
});

interface FetchScript {
  readonly calls: Array<string>;
  readonly fetch: typeof fetch;
}

const requestUrlOf = (input: Parameters<typeof fetch>[0]): string => {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
};

const scriptFetch = (replies: ReadonlyArray<Response>): FetchScript => {
  const calls: Array<string> = [];
  const scripted: typeof fetch = async (input) => {
    calls.push(requestUrlOf(input));
    const reply = replies[calls.length - 1];
    if (reply === undefined) throw new Error(`unscripted request ${calls.length}`);
    return reply;
  };
  return { calls, fetch: scripted };
};

const withFetch = async <A>(replacement: typeof fetch, run: () => Promise<A>): Promise<A> => {
  const previous = globalThis.fetch;
  globalThis.fetch = replacement;
  try {
    return await run();
  } finally {
    globalThis.fetch = previous;
  }
};

const redirectTo = (location: string): Response =>
  new Response(null, { status: 302, headers: { location } });

const okResponse = (): Response =>
  new Response(okBody, { status: 200, headers: { "content-type": "application/json" } });

const failureOf = <A, E>(outcome: Result.Result<A, E>): E => {
  if (Result.isSuccess(outcome))
    throw new Error(`expected a failure, got ${String(outcome.success)}`);
  return outcome.failure;
};

describe("HttpClient redirects", () => {
  it("refuses a redirect to a host outside the provider allow-list without a second request", async () => {
    await withServer(async (targetPort, targetRequests) => {
      await withServer(
        async (port) => {
          const outcome = await request(
            Effect.result(
              Effect.flatMap(HttpClient, (client) =>
                client.getText(`http://127.0.0.1:${port}/share`),
              ),
            ),
          );

          expect(targetRequests).toHaveLength(0);
          const error = failureOf(outcome);
          expect(error).toBeInstanceOf(HttpClientError);
          expect(error.status).toBe(302);
          expect(error.message).toContain("localhost");
        },
        () => ({
          status: 302,
          headers: { location: `http://localhost:${targetPort}/steal` },
        }),
      );
    });
  });

  it("follows a redirect to a provider host", async () => {
    const script = scriptFetch([redirectTo("https://dzr.page.link/abc"), okResponse()]);

    const result = await withFetch(script.fetch, () =>
      request(
        Effect.flatMap(HttpClient, (client) =>
          client.getJsonValue("https://www.deezer.com/track/7"),
        ),
      ),
    );

    expect(result).toEqual({ ok: true });
    expect(script.calls).toEqual(["https://www.deezer.com/track/7", "https://dzr.page.link/abc"]);
  });

  it("gives up after five redirects", async () => {
    const script = scriptFetch([
      redirectTo("https://www.deezer.com/1"),
      redirectTo("https://www.deezer.com/2"),
      redirectTo("https://www.deezer.com/3"),
      redirectTo("https://www.deezer.com/4"),
      redirectTo("https://www.deezer.com/5"),
      redirectTo("https://www.deezer.com/6"),
    ]);

    const error = await withFetch(script.fetch, () =>
      request(
        Effect.flip(
          Effect.flatMap(HttpClient, (client) => client.getText("https://www.deezer.com/track/7")),
        ),
      ),
    );

    expect(error).toBeInstanceOf(HttpClientError);
    expect(error.message).toContain("redirect");
    expect(script.calls).toHaveLength(6);
  });
});

describe("HttpClient rate limiting", () => {
  it("keeps the limit when concurrent fibers race for a slot", async () => {
    await withServer(async (port, captured) => {
      const url = `http://127.0.0.1:${port}/album/get`;
      const program = Effect.gen(function* () {
        const client = yield* HttpClient;
        const fibers = yield* Effect.forEach([1, 2, 3], () =>
          client.getText(url).pipe(Effect.forkChild),
        );
        yield* Effect.promise(() => waitForRequests(captured, 2));
        yield* Effect.promise(settle);
        expect(captured).toHaveLength(2);

        yield* TestClock.adjust("1 minute");
        yield* Effect.promise(() => waitForRequests(captured, 3));
        yield* Effect.promise(settle);
        expect(captured).toHaveLength(3);

        const bodies = yield* Effect.forEach(fibers, (fiber) => Fiber.join(fiber));
        expect(bodies).toEqual([okBody, okBody, okBody]);
      });

      await runWithTestClock(program, { requestsPerMinute: 2 });
      expect(captured).toHaveLength(3);
    });
  });

  it("grants at most requestsPerMinute over any sliding sixty-second window", async () => {
    await withServer(async (port, captured) => {
      const url = `http://127.0.0.1:${port}/album/get`;
      const program = Effect.gen(function* () {
        const client = yield* HttpClient;

        yield* client.getText(url);
        expect(captured).toHaveLength(1);

        yield* TestClock.adjust("30 seconds");
        yield* client.getText(url);
        expect(captured).toHaveLength(2);

        yield* TestClock.adjust("30 seconds");
        const burst = yield* Effect.forEach([1, 2], () =>
          client.getText(url).pipe(Effect.forkChild),
        );
        yield* Effect.promise(() => waitForRequests(captured, 3));
        yield* Effect.promise(settle);
        expect(captured).toHaveLength(3);

        yield* TestClock.adjust("30 seconds");
        yield* Effect.promise(() => waitForRequests(captured, 4));
        const bodies = yield* Effect.forEach(burst, (fiber) => Fiber.join(fiber));
        expect(bodies).toEqual([okBody, okBody]);
      });

      await runWithTestClock(program, { requestsPerMinute: 2 });
      expect(captured).toHaveLength(4);
    });
  });
});

describe("HttpClient failures", () => {
  it("fails with a typed error when a request exceeds the timeout", async () => {
    await withServer(
      async (port) => {
        const error = await request(
          Effect.flip(
            Effect.flatMap(HttpClient, (client) => client.getText(`http://127.0.0.1:${port}/slow`)),
          ),
          { timeout: "50 millis" },
        );
        expect(error).toBeInstanceOf(HttpClientError);
        expect(error._tag).toBe("HttpClientError");
        expect(error.status).toBe(0);
        expect(error.message).toBe("request timed out");
        expect(error.url).toBe(`http://127.0.0.1:${port}/slow`);
      },
      () => undefined,
    );
  });

  it("does not retry a definitive 404", async () => {
    await withServer(
      async (port, captured) => {
        const error = await request(
          Effect.flip(
            Effect.flatMap(HttpClient, (client) =>
              client.getText(`http://127.0.0.1:${port}/album/get`),
            ),
          ),
        );
        expect(error.status).toBe(404);
        expect(captured).toHaveLength(1);
      },
      () => ({ status: 404 }),
    );
  });

  it("redacts credentials carried in the query string", async () => {
    await withServer(
      async (port) => {
        const error = await request(
          Effect.flip(
            Effect.flatMap(HttpClient, (client) =>
              client.getText(`http://127.0.0.1:${port}/user/login`, {
                query: {
                  email: "someone@example.com",
                  password: "hunter2",
                  user_auth_token: "auth-token-1",
                  app_id: "123456789",
                  album_id: "7",
                },
              }),
            ),
          ),
        );

        expect(error.status).toBe(401);
        expect(error.url).not.toContain("hunter2");
        expect(error.url).not.toContain("auth-token-1");
        expect(error.url).not.toContain("someone@example.com");
        expect(error.url).toContain("password=REDACTED");
        expect(error.url).toContain("user_auth_token=REDACTED");
        expect(error.url).toContain("app_id=REDACTED");
        expect(error.url).toContain("album_id=7");
      },
      () => ({ status: 401 }),
    );
  });

  it("redacts credentials already embedded in the url", async () => {
    await withServer(
      async (port) => {
        const error = await request(
          Effect.flip(
            Effect.flatMap(HttpClient, (client) =>
              client.getText(
                `http://127.0.0.1:${port}/file?track_id=7&request_sig=deadbeef&request_ts=1`,
              ),
            ),
          ),
        );

        expect(error.status).toBe(401);
        expect(error.url).not.toContain("deadbeef");
        expect(error.url).toContain("request_sig=REDACTED");
        expect(error.url).toContain("track_id=7");
        expect(error.url).toContain("request_ts=1");
      },
      () => ({ status: 401 }),
    );
  });

  it("fails with a typed error when the body stalls before its declared length", async () => {
    const path = join(tmpdir(), "streamrip-http-stalled.bin");
    const server = createServer((_request, response) => {
      response.writeHead(200, { "content-length": "1024" });
      response.write("partial");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;
    try {
      const error = await request(
        Effect.flip(
          Effect.flatMap(HttpClient, (client) =>
            client.downloadToFile({ url: `http://127.0.0.1:${port}/file`, path }),
          ),
        ),
        { timeout: "100 millis" },
      );

      expect(error).toBeInstanceOf(HttpClientError);
      expect(error._tag).toBe("HttpClientError");
      expect(error.status).toBe(0);
      expect(error.message).toBe("request timed out");
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe("HttpClient retries", () => {
  it("retries a 429 and succeeds on the next attempt", async () => {
    await withServer(
      async (port, captured) => {
        const url = `http://127.0.0.1:${port}/album/get`;
        const program = Effect.gen(function* () {
          const client = yield* HttpClient;
          const fiber = yield* client.getJsonValue(url).pipe(Effect.forkChild);
          yield* Effect.promise(() => waitForRequests(captured, 1));
          yield* TestClock.adjust("1 second").pipe(
            Effect.andThen(Effect.promise(settle)),
            Effect.repeat({ until: () => captured.length >= 2, times: 100 }),
          );
          return yield* Fiber.join(fiber);
        });

        expect(await runWithTestClock(program, { requestsPerMinute: -1 })).toEqual({ ok: true });
        expect(captured).toHaveLength(2);
      },
      (attempt) => (attempt === 1 ? { status: 429, headers: { "retry-after": "0" } } : okReply),
    );
  });

  it("waits the Retry-After delay before retrying", async () => {
    await withServer(
      async (port, captured) => {
        const url = `http://127.0.0.1:${port}/album/get`;
        const program = Effect.gen(function* () {
          const client = yield* HttpClient;
          const fiber = yield* client.getJsonValue(url).pipe(Effect.forkChild);
          yield* Effect.promise(() => waitForRequests(captured, 1));

          yield* TestClock.adjust("1 minute");
          yield* Effect.promise(settle);
          expect(captured).toHaveLength(1);

          yield* TestClock.adjust("1 minute");
          return yield* Fiber.join(fiber);
        });

        expect(
          await runWithTestClock(program, { requestsPerMinute: -1, timeout: "10 minutes" }),
        ).toEqual({ ok: true });
        expect(captured).toHaveLength(2);
      },
      (attempt) => (attempt === 1 ? { status: 429, headers: { "retry-after": "90" } } : okReply),
    );
  });

  it("honours a Retry-After carrying an http date", async () => {
    const retryAt = new Date(90_000).toUTCString();
    await withServer(
      async (port, captured) => {
        const url = `http://127.0.0.1:${port}/album/get`;
        const program = Effect.gen(function* () {
          const client = yield* HttpClient;
          const fiber = yield* client.getJsonValue(url).pipe(Effect.forkChild);
          yield* Effect.promise(() => waitForRequests(captured, 1));

          yield* TestClock.adjust("1 minute");
          yield* Effect.promise(settle);
          expect(captured).toHaveLength(1);

          yield* TestClock.adjust("1 minute");
          return yield* Fiber.join(fiber);
        });

        expect(
          await runWithTestClock(program, { requestsPerMinute: -1, timeout: "10 minutes" }),
        ).toEqual({ ok: true });
        expect(captured).toHaveLength(2);
      },
      (attempt) => (attempt === 1 ? { status: 429, headers: { "retry-after": retryAt } } : okReply),
    );
  });
});

const withTlsEnv = async <A>(run: () => Promise<A>): Promise<A> => {
  const previous = process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
  try {
    return await run();
  } finally {
    if (previous === undefined) delete process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
    else process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = previous;
  }
};

const buildLayer = (options: { readonly verifySsl?: boolean }): Promise<void> =>
  Effect.runPromise(
    Effect.provide(
      Effect.flatMap(HttpClient, () => Effect.void),
      HttpClient.Live({ requestsPerMinute: -1, ...options }),
    ),
  );

describe("HttpClient TLS verification", () => {
  it("leaves NODE_TLS_REJECT_UNAUTHORIZED untouched whatever verifySsl says", async () => {
    await withTlsEnv(async () => {
      delete process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
      await buildLayer({});
      expect(process.env["NODE_TLS_REJECT_UNAUTHORIZED"]).toBeUndefined();

      await buildLayer({ verifySsl: false });
      expect(process.env["NODE_TLS_REJECT_UNAUTHORIZED"]).toBeUndefined();

      process.env["NODE_TLS_REJECT_UNAUTHORIZED"] = "1";
      await buildLayer({ verifySsl: false });
      expect(process.env["NODE_TLS_REJECT_UNAUTHORIZED"]).toBe("1");
    });
  });

  it("emits the verifySsl warning once per layer, not once per process", async () => {
    const messages: Array<string> = [];
    const collector = Logger.make<unknown, void>((options) => {
      messages.push(String(options.message));
    });

    const buildWithLogger = Effect.provide(
      Effect.flatMap(HttpClient, () => Effect.void),
      Layer.provide(
        HttpClient.Live({ requestsPerMinute: -1, verifySsl: false }),
        Logger.layer([collector]),
      ),
    );

    await Effect.runPromise(buildWithLogger);
    await Effect.runPromise(buildWithLogger);

    expect(messages.filter((message) => message.includes("verify_ssl_ignored"))).toHaveLength(2);
  });
});

describe("isRetryableStatus", () => {
  it("retries 429 and server errors, never a definitive client error or a timeout", () => {
    expect(isRetryableStatus(429)).toBe(true);
    expect(isRetryableStatus(500)).toBe(true);
    expect(isRetryableStatus(503)).toBe(true);
    expect(isRetryableStatus(0)).toBe(false);
    expect(isRetryableStatus(400)).toBe(false);
    expect(isRetryableStatus(401)).toBe(false);
    expect(isRetryableStatus(404)).toBe(false);
  });
});
