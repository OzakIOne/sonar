#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createSonarSession } from "./api.ts";
import { createSonarMcpServer } from "./server.ts";

const baseUrl = process.env["SONAR_URL"] ?? "http://127.0.0.1:8080";
const username = process.env["SONAR_USERNAME"];
const password = process.env["SONAR_PASSWORD"];

if (username === undefined || password === undefined) {
  process.stderr.write(
    "sonar MCP: SONAR_USERNAME and SONAR_PASSWORD are required (owner account). Optional: SONAR_URL, SONAR_MCP_READ_ONLY=1.\n",
  );
  process.exit(1);
}

const client = await createSonarSession({ baseUrl, username, password }).catch((error: unknown) => {
  process.stderr.write(`sonar MCP: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});

const server = createSonarMcpServer({
  client,
  readOnly: process.env["SONAR_MCP_READ_ONLY"] === "1",
});
await server.connect(new StdioServerTransport());
process.stderr.write(
  `sonar MCP ready on ${baseUrl} (${process.env["SONAR_MCP_READ_ONLY"] === "1" ? "read-only" : "read-write"})\n`,
);
