import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { createServer, type IncomingHttpHeaders } from "node:http";
import { HttpClient } from "./http-client.ts";

interface Captured {
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly method: string;
}

const withServer = async <A>(run: (port: number, captured: Array<Captured>) => Promise<A>) => {
  const captured: Array<Captured> = [];
  const server = createServer((request, response) => {
    captured.push({
      url: request.url ?? "",
      headers: request.headers,
      method: request.method ?? "",
    });
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  try {
    return await run(port, captured);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
};

const request = <A>(effect: Effect.Effect<A, unknown, HttpClient>): Promise<A> =>
  Effect.runPromise(Effect.provide(effect, HttpClient.Live({ requestsPerMinute: -1 })));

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
          client.post(`http://127.0.0.1:${port}/media`, { track_tokens: ["t"] }),
        ),
      );
      expect(captured[0]?.method).toBe("POST");
      expect(captured[0]?.headers["content-type"]).toBe("application/json");
    });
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
  it("disables certificate checks only when verifySsl is false", async () => {
    await withTlsEnv(async () => {
      delete process.env["NODE_TLS_REJECT_UNAUTHORIZED"];
      await buildLayer({});
      expect(process.env["NODE_TLS_REJECT_UNAUTHORIZED"]).toBeUndefined();

      await buildLayer({ verifySsl: false });
      expect(process.env["NODE_TLS_REJECT_UNAUTHORIZED"]).toBe("0");
    });
  });
});
