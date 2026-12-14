#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { createSonarSession } from "./api.ts";
import { createSonarMcpServer } from "./server.ts";

const StdioEnv = z.object({
  SONAR_URL: z.string().url().default("http://127.0.0.1:8080"),
  SONAR_USERNAME: z.string().min(1),
  SONAR_PASSWORD: z.string().min(1),
  SONAR_MCP_READ_ONLY: z.string().optional(),
});

const parsedEnv = StdioEnv.safeParse(process.env);
if (!parsedEnv.success) {
  process.stderr.write(
    "sonar MCP: SONAR_USERNAME and SONAR_PASSWORD are required (owner account). Optional: SONAR_URL, SONAR_MCP_READ_ONLY=1.\n",
  );
  process.exit(1);
}

const config = {
  baseUrl: parsedEnv.data.SONAR_URL,
  username: parsedEnv.data.SONAR_USERNAME,
  password: parsedEnv.data.SONAR_PASSWORD,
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
    process.stderr.write(`sonar MCP: ${error instanceof Error ? error.message : String(error)}\n`);
    return process.exit(1);
  }
};

const client = await connect();

const server = createSonarMcpServer({ client, readOnly: config.readOnly });
await server.connect(new StdioServerTransport());
process.stderr.write(
  `sonar MCP ready on ${config.baseUrl} (${config.readOnly ? "read-only" : "read-write"})\n`,
);
