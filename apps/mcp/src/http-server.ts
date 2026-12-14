import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

export const SESSION_IDLE_TTL_MS = 30 * 60 * 1000;
export const MAX_SESSIONS = 32;
export const MAX_BODY_BYTES = 1_000_000;

const JsonBody = z.json();

export interface McpHttpOptions {
  readonly token: string;
  readonly createServer: () => McpServer;
  readonly ttlMs?: number;
  readonly maxSessions?: number;
  readonly now?: () => number;
}

interface Session {
  readonly transport: StreamableHTTPServerTransport;
  lastSeenAt: number;
}

const tooLarge = (outgoing: ServerResponse): void => {
  outgoing.writeHead(413, { "content-type": "application/json" });
  outgoing.end(JSON.stringify({ error: "payload_too_large" }));
};

const readBody = (incoming: IncomingMessage, maxBytes: number): Promise<string | null> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let overflow = false;
    incoming.on("data", (chunk: Buffer) => {
      if (overflow) return;
      size += chunk.length;
      if (size > maxBytes) {
        overflow = true;
        chunks.length = 0;
        resolve(null);
        return;
      }
      chunks.push(chunk);
    });
    incoming.on("end", () => {
      if (!overflow) resolve(Buffer.concat(chunks).toString("utf8"));
    });
    incoming.on("error", reject);
  });

export const createMcpHttpServer = (options: McpHttpOptions): Server => {
  const ttlMs = options.ttlMs ?? SESSION_IDLE_TTL_MS;
  const maxSessions = options.maxSessions ?? MAX_SESSIONS;
  const now = options.now ?? (() => Date.now());
  const sessions = new Map<string, Session>();

  const expected = Buffer.from(options.token);
  const authorized = (header: string | undefined): boolean => {
    if (header === undefined || !header.startsWith("Bearer ")) return false;
    const received = Buffer.from(header.slice("Bearer ".length));
    return received.length === expected.length && timingSafeEqual(received, expected);
  };

  const isExpired = (session: Session): boolean => now() - session.lastSeenAt > ttlMs;

  const lookup = (sessionId: string): Session | undefined => {
    const session = sessions.get(sessionId);
    if (session === undefined) return undefined;
    if (isExpired(session)) {
      sessions.delete(sessionId);
      void session.transport.close();
      return undefined;
    }
    session.lastSeenAt = now();
    return session;
  };

  const remember = (sessionId: string, transport: StreamableHTTPServerTransport): void => {
    if (sessions.size >= maxSessions) {
      let oldestId: string | undefined = undefined;
      let oldestAt = Number.POSITIVE_INFINITY;
      for (const [id, candidate] of sessions) {
        if (candidate.lastSeenAt < oldestAt) {
          oldestAt = candidate.lastSeenAt;
          oldestId = id;
        }
      }
      if (oldestId !== undefined) {
        const evicted = sessions.get(oldestId);
        sessions.delete(oldestId);
        void evicted?.transport.close();
      }
    }
    sessions.set(sessionId, { transport, lastSeenAt: now() });
  };

  return createServer((incoming: IncomingMessage, outgoing: ServerResponse) => {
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
    const sessionId = Array.isArray(sessionHeader) ? undefined : sessionHeader;
    const existing = sessionId === undefined ? undefined : lookup(sessionId);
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

        const raw = incoming.method === "POST" ? await readBody(incoming, MAX_BODY_BYTES) : "";
        if (raw === null) {
          tooLarge(outgoing);
          return;
        }
        let parsed: z.infer<typeof JsonBody> | undefined = undefined;
        if (raw.length > 0) {
          try {
            parsed = JsonBody.parse(JSON.parse(raw));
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
        const mcp = options.createServer();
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
          remember(transport.sessionId, transport);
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
};
