#!/usr/bin/env node
import { z } from "zod";
import { createSonarSession } from "./api.ts";
import { createMcpHttpServer } from "./http-server.ts";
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

const connect = async () => {
  try {
    return await createSonarSession({
      baseUrl: config.baseUrl,
      username: config.username,
      password: config.password,
    });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
};

const client = await connect();

const server = createMcpHttpServer({
  token: config.token,
  createServer: () => createSonarMcpServer({ client, readOnly: config.readOnly }),
});

server.listen(config.port, config.host, () => {
  process.stderr.write(
    `sonar MCP HTTP ready on http://${config.host}:${config.port}/mcp (${config.readOnly ? "read-only" : "read-write"})\n`,
  );
});
