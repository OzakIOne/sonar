import { describe, expect, test } from "vitest";
import type { FetchLike } from "@sonar/api-client";
import { createSonarSession } from "./api.ts";

const json = (body: unknown, status = 200, cookies: ReadonlyArray<string> = []): Response => {
  const headers = new Headers({ "content-type": "application/json" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
};

const owner = {
  id: "00000000-0000-7000-8000-000000000001",
  username: "owner",
  displayName: "Owner",
  role: "owner",
  createdAt: "2026-01-01T00:00:00Z",
  scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
};

interface Counters {
  logins: number;
  statuses: number;
}

const fetcher =
  (counters: Counters, options: { readonly loginFails: boolean }): FetchLike =>
  async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith("/api/v1/auth/status")) {
      counters.statuses += 1;
      if (counters.statuses === 2) return json({ code: "unauthorized" }, 401);
      return json({ setupRequired: false, authenticated: true });
    }
    if (url.endsWith("/api/v1/auth/login")) {
      counters.logins += 1;
      if (options.loginFails && counters.logins > 1)
        return json({ code: "invalid_credentials" }, 401);
      return json({ user: owner, csrfToken: "csrf" }, 200, [
        `session=${counters.logins}; Path=/; HttpOnly`,
      ]);
    }
    return json({ code: "not_found" }, 404);
  };

describe("sonar session", () => {
  test("reconnects once on a 401 and replays the request", async () => {
    const counters: Counters = { logins: 0, statuses: 0 };
    const client = await createSonarSession({
      baseUrl: "http://sonar",
      username: "owner",
      password: "pw",
      fetch: fetcher(counters, { loginFails: false }),
    });

    await expect(client.auth.status()).resolves.toEqual({
      setupRequired: false,
      authenticated: true,
    });
    expect(counters.logins).toBe(2);
  });

  test("returns the second 401 without looping when the login fails", async () => {
    const counters: Counters = { logins: 0, statuses: 0 };
    const client = await createSonarSession({
      baseUrl: "http://sonar",
      username: "owner",
      password: "pw",
      fetch: fetcher(counters, { loginFails: true }),
    });

    await expect(client.auth.status()).rejects.toMatchObject({ status: 401 });
    expect(counters.logins).toBe(2);
  });
});
