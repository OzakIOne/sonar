#!/usr/bin/env node
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { createSonarSession } from "./api.ts";
import { createSonarMcpServer } from "./server.ts";

const fail = (message: string): never => {
  process.stderr.write(`sonar MCP HTTP: ${message}\n`);
  process.exit(1);
};

const HttpEnv = z.object({
  SONAR_URL: z.string().url().default("http://127.0.0.1:8080"),
  SONAR_MCP_HTTP_HOST: z.string().min(1).default("127.0.0.1"),
  SONAR_MCP_HTTP_PORT: z.coerce.number().int().min(1).max(65535).default(8090),
  SONAR_USERNAME: z.string().min(1),
  SONAR_PASSWORD: z.string().min(1),
  SONAR_MCP_TOKEN: z.string().min(16),
  SONAR_MCP_READ_ONLY: z.string().optional(),
});

const parsedEnv = HttpEnv.safeParse(process.env);
if (!parsedEnv.success) {
  const details = parsedEnv.error.issues
    .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
    .join("; ");
  process.stderr.write(`sonar MCP HTTP: invalid environment (${details})\n`);
  process.exit(1);
}

const config = {
  baseUrl: parsedEnv.data.SONAR_URL,
  host: parsedEnv.data.SONAR_MCP_HTTP_HOST,
  port: parsedEnv.data.SONAR_MCP_HTTP_PORT,
  username: parsedEnv.data.SONAR_USERNAME,
  password: parsedEnv.data.SONAR_PASSWORD,
  token: parsedEnv.data.SONAR_MCP_TOKEN,
  readOnly: parsedEnv.data.SONAR_MCP_READ_ONLY === "1",
};

const authorized = (header: string | undefined): boolean => {
  if (header === undefined || !header.startsWith("Bearer ")) return false;
  const received = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(config.token);
  return received.length === expected.length && timingSafeEqual(received, expected);
};

const readBody = (incoming: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    incoming.on("error", reject);
  });

const client = await createSonarSession({
  baseUrl: config.baseUrl,
  username: config.username,
  password: config.password,
}).catch((error: unknown) => fail(error instanceof Error ? error.message : String(error)));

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
      let parsed: unknown = undefined;
      if (raw.length > 0) {
        try {
          parsed = JSON.parse(raw);
        } catch (parseError) {
          outgoing.writeHead(400, { "content-type": "application/json" });
          outgoing.end(
            JSON.stringify({
              jsonrpc: "2.0",
              error: {
                code: -32700,
                message: parseError instanceof Error ? parseError.message : "invalid JSON",
              },
              id: null,
            }),
          );
          return;
        }
      }
      const mcp = createSonarMcpServer({ client, readOnly: config.readOnly });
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
        outgoing.writeHead(500, { "content-type": "application/json" });
        outgoing.end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: error instanceof Error ? error.message : "internal error",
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

server.listen(config.port, config.host, () => {
  process.stderr.write(
    `sonar MCP HTTP ready on http://${config.host}:${config.port}/mcp (${config.readOnly ? "read-only" : "read-write"})\n`,
  );
});
