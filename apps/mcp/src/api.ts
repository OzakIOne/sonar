import { createClient } from "@sonar/api-client";
import type { SonarClient } from "@sonar/api-client";

export interface SessionOptions {
  readonly baseUrl: string;
  readonly username: string;
  readonly password: string;
  readonly fetch?: typeof fetch;
}

const mergeCookies = (jar: Map<string, string>, headers: ReadonlyArray<string>): void => {
  for (const header of headers) {
    const pair = header.split(";")[0]?.trim() ?? "";
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    if (value.length === 0) jar.delete(name);
    else jar.set(name, value);
  }
};

const cookieHeader = (jar: Map<string, string>): string =>
  [...jar.entries()].map(([name, value]) => `${name}=${value}`).join("; ");

export const createSonarSession = async (options: SessionOptions): Promise<SonarClient> => {
  const jar = new Map<string, string>();
  const baseFetch = options.fetch ?? fetch;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    const cookies = cookieHeader(jar);
    if (cookies.length > 0) headers.set("cookie", cookies);
    const response = await baseFetch(input, { ...init, headers });
    mergeCookies(jar, response.headers.getSetCookie());
    return response;
  }) as typeof fetch;

  const client = createClient({ baseUrl: options.baseUrl, fetch: fetchImpl, credentials: "omit" });
  const status = await client.auth.status();
  if (status.setupRequired) {
    throw new Error(
      "sonar has no owner yet: create the owner account in the web UI or with POST /auth/setup before starting the MCP server",
    );
  }
  try {
    await client.auth.login({ username: options.username, password: options.password });
  } catch (error) {
    throw new Error(
      `sonar login failed for "${options.username}": ${error instanceof Error ? error.message : "unknown error"}`,
    );
  }
  return client;
};
