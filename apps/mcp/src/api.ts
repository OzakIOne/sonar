import { createClient, type FetchLike, type SonarClient } from "@sonar/api-client";

export interface SessionOptions {
  readonly baseUrl: string;
  readonly username: string;
  readonly password: string;
  readonly fetch?: FetchLike;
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

const urlOf = (input: string | URL | Request): string =>
  input instanceof Request ? input.url : String(input);

const LOGIN_PATH = "/api/v1/auth/login";

export const createSonarSession = async (options: SessionOptions): Promise<SonarClient> => {
  const jar = new Map<string, string>();
  const baseFetch = options.fetch ?? fetch;

  const raw: FetchLike = async (input, init) => {
    const headers = new Headers(init?.headers);
    const cookies = cookieHeader(jar);
    if (cookies.length > 0) headers.set("cookie", cookies);
    const response = await baseFetch(input, { ...init, headers });
    mergeCookies(jar, response.headers.getSetCookie());
    return response;
  };

  let relogin: Promise<void> | null = null;

  const reconnect = async (): Promise<void> => {
    relogin ??= (async () => {
      jar.clear();
      const response = await raw(new URL(LOGIN_PATH, options.baseUrl), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username: options.username, password: options.password }),
      });
      if (response.status !== 200) {
        throw new Error(`sonar relogin answered ${response.status}`);
      }
    })().finally(() => {
      relogin = null;
    });
    return relogin;
  };

  const replaying: FetchLike = async (input, init) => {
    const response = await raw(input, init);
    if (response.status !== 401 || urlOf(input).endsWith(LOGIN_PATH)) return response;
    try {
      await reconnect();
    } catch {
      return response;
    }
    return raw(input, init);
  };

  const client = createClient({
    baseUrl: options.baseUrl,
    fetch: replaying,
    credentials: "omit",
  });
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
