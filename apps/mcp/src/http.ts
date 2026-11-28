#!/usr/bin/env node
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createSonarSession } from "./api.ts";
import { createSonarMcpServer } from "./server.ts";

const baseUrl = process.env["SONAR_URL"] ?? "http://127.0.0.1:8080";
const host = process.env["SONAR_MCP_HTTP_HOST"] ?? "127.0.0.1";
const port = Number(process.env["SONAR_MCP_HTTP_PORT"] ?? 8090);

const fail = (message: string): never => {
  process.stderr.write(`sonar MCP HTTP: ${message}\n`);
  process.exit(1);
};

const requireEnv = (name: string, minimum = 1): string => {
  const value = process.env[name];
  if (value === undefined || value.length < minimum) {
    return fail(`${name} must be set${minimum > 1 ? ` to at least ${minimum} characters` : ""}`);
  }
  return value;
};

const username = requireEnv("SONAR_USERNAME");
const password = requireEnv("SONAR_PASSWORD");
const token = requireEnv("SONAR_MCP_TOKEN", 16);

const authorized = (header: string | undefined): boolean => {
  if (header === undefined || !header.startsWith("Bearer ")) return false;
  const received = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(token);
  return received.length === expected.length && timingSafeEqual(received, expected);
};

const readBody = (incoming: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    incoming.on("error", reject);
  });

const client = await createSonarSession({ baseUrl, username, password }).catch((error: unknown) =>
  fail(error instanceof Error ? error.message : String(error)),
);

interface Session {
  readonly transport: StreamableHTTPServerTransport;
}

const sessions = new Map<string, Session>();

const server = createServer((incoming: IncomingMessage, outgoing: ServerResponse) => {
  const path = (incoming.url ?? "/").split("?")[0];
  if (path !== "/mcp") {
    outgoing.writeHead(404, { "content-type": "application/json" });
    outgoing.end(JSON.stringify({ error: "not_found" }));
    return;
  }
  if (!authorized(incoming.headers.authorization)) {
    outgoing.writeHead(401, { "content-type": "application/json", "www-authenticate": "Bearer" });
    outgoing.end(JSON.stringify({ error: "unauthorized" }));
    return;
  }

  const sessionHeader = incoming.headers["mcp-session-id"];
  const sessionId = typeof sessionHeader === "string" ? sessionHeader : undefined;
  const existing = sessionId === undefined ? undefined : sessions.get(sessionId);
  if (sessionId !== undefined && existing === undefined) {
    outgoing.writeHead(404, { "content-type": "application/json" });
    outgoing.end(JSON.stringify({ error: "session_not_found" }));
    return;
  }

  void (async () => {
    try {
      if (existing !== undefined) {
        await existing.transport.handleRequest(incoming, outgoing);
        return;
      }

      const raw = incoming.method === "POST" ? await readBody(incoming) : "";
      const parsed: unknown = raw.length === 0 ? undefined : JSON.parse(raw);
      const mcp = createSonarMcpServer({
        client,
        readOnly: process.env["SONAR_MCP_READ_ONLY"] === "1",
      });
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        enableJsonResponse: true,
      });
      transport.onclose = () => {
        if (transport.sessionId !== undefined) sessions.delete(transport.sessionId);
        void mcp.close();
      };
      await mcp.connect(transport);
      await transport.handleRequest(incoming, outgoing, parsed);
      if (transport.sessionId !== undefined) {
        sessions.set(transport.sessionId, { transport });
      }
    } catch (error) {
      if (!outgoing.headersSent) {
        outgoing.writeHead(400, { "content-type": "application/json" });
        outgoing.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32700,
              message: error instanceof Error ? error.message : "invalid request",
            },
            id: null,
          }),
        );
      } else {
        outgoing.end();
      }
    }
  })();
});

server.listen(port, host, () => {
  process.stderr.write(
    `sonar MCP HTTP ready on http://${host}:${port}/mcp (${process.env["SONAR_MCP_READ_ONLY"] === "1" ? "read-only" : "read-write"})\n`,
  );
});
