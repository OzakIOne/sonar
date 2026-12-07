import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, test } from "vitest";
import { MAX_BODY_BYTES, createMcpHttpServer, type McpHttpOptions } from "./http-server.ts";

interface Started {
  readonly port: number;
  readonly close: () => Promise<void>;
  readonly options: McpHttpOptions;
}

const TOKEN = "test-token-with-enough-length";

const start = async (
  overrides: Partial<Omit<McpHttpOptions, "createServer" | "token">> = {},
): Promise<Started> => {
  const options: McpHttpOptions = {
    token: TOKEN,
    createServer: () => new McpServer({ name: "stub", version: "1.0.0" }),
    ...overrides,
  };
  const server = createMcpHttpServer(options);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    options,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
};

const initializeBody = JSON.stringify({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "test", version: "1.0.0" },
  },
});

const openSession = (port: number): Promise<string> =>
  new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        headers: {
          authorization: `Bearer ${TOKEN}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "content-length": Buffer.byteLength(initializeBody),
        },
      },
      (response) => {
        response.resume();
        const id = response.headers["mcp-session-id"];
        response.on("end", () =>
          typeof id === "string"
            ? resolve(id)
            : reject(new Error(`no session: ${response.statusCode}`)),
        );
      },
    );
    req.on("error", reject);
    req.end(initializeBody);
  });

const reuse = (port: number, sessionId: string): Promise<number> =>
  new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1",
        port,
        path: "/mcp",
        method: "POST",
        headers: {
          authorization: `Bearer ${TOKEN}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          "mcp-session-id": sessionId,
          "content-length": Buffer.byteLength(initializeBody),
        },
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve(response.statusCode ?? 0));
      },
    );
    req.on("error", reject);
    req.end(initializeBody);
  });

describe("MCP HTTP transport", () => {
  let started: Started | undefined = undefined;

  afterEach(async () => {
    await started?.close();
    started = undefined;
  });

  test("evicts the least recently seen session once the cap is reached", async () => {
    started = await start({ maxSessions: 2 });
    const first = await openSession(started.port);
    const second = await openSession(started.port);
    expect(await reuse(started.port, second)).not.toBe(404);
    const third = await openSession(started.port);
    expect(third).not.toBe(first);

    expect(await reuse(started.port, third)).not.toBe(404);
    expect(await reuse(started.port, first)).toBe(404);
  });

  test("forgets a session idle for longer than the delay", async () => {
    let clock = 0;
    started = await start({ ttlMs: 1_000, now: () => clock });
    const session = await openSession(started.port);
    clock = 500;
    expect(await reuse(started.port, session)).not.toBe(404);
    clock = 2_000;
    expect(await reuse(started.port, session)).toBe(404);
  });

  test("refuses a body larger than the limit with 413", async () => {
    started = await start();
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port: started?.port ?? 0,
          path: "/mcp",
          method: "POST",
          headers: {
            authorization: `Bearer ${TOKEN}`,
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            "transfer-encoding": "chunked",
          },
        },
        (response) => {
          response.resume();
          response.on("end", () => resolve(response.statusCode ?? 0));
        },
      );
      req.on("error", reject);
      const chunk = Buffer.alloc(64 * 1024, 97);
      for (let sent = 0; sent < MAX_BODY_BYTES + chunk.length; sent += chunk.length) {
        req.write(chunk);
      }
      req.end();
    });
    expect(status).toBe(413);
  });
});
