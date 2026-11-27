import { expect, test } from "vitest";
import { createClient, SonarApiError } from "./index.ts";

interface Captured {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
}

const fakeFetch = (
  handler: (captured: Captured) => Response,
): { readonly fetch: typeof fetch; readonly calls: Captured[] } => {
  const calls: Captured[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const captured = { url, method: init?.method ?? "GET", headers };
    calls.push(captured);
    return handler(captured);
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

test("builds URLs, skips undefined params and sends the CSRF token", async () => {
  const fake = fakeFetch((captured) => {
    if (captured.url.endsWith("/api/v1/auth/login")) {
      return json({ user: { id: "u", username: "owner" }, csrfToken: "csrf-1" });
    }
    return json({ items: [], total: 0, limit: 50, offset: 0 });
  });
  const client = createClient({ baseUrl: "http://server/", fetch: fake.fetch });
  await client.auth.login({ username: "owner", password: "pw" });
  await client.library.tracks({ limit: 5, sort: undefined, q: "nuit" });

  expect(fake.calls[0]?.url).toBe("http://server/api/v1/auth/login");
  expect(fake.calls[1]?.url).toBe("http://server/api/v1/tracks?limit=5&q=nuit");
  expect(fake.calls[1]?.headers["x-sonar-csrf"]).toBeUndefined();
  await client.tags.create({ facet: "genre", slug: "rap", name: "Rap" });
  expect(fake.calls[2]?.headers["x-sonar-csrf"]).toBe("csrf-1");
});

test("maps problem+json to a typed error", async () => {
  const fake = fakeFetch(() =>
    json(
      {
        type: "about:blank",
        title: "invalid_sort",
        status: 422,
        detail: "Unknown sort value",
        instance: "",
        code: "invalid_sort",
      },
      422,
    ),
  );
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });
  const error = await client.library.tracks({ sort: "bogus" }).catch((caught: unknown) => caught);
  expect(error).toBeInstanceOf(SonarApiError);
  if (error instanceof SonarApiError) {
    expect(error.status).toBe(422);
    expect(error.code).toBe("invalid_sort");
    expect(error.detail).toBe("Unknown sort value");
  }
});

test("handles empty 204 responses", async () => {
  const fake = fakeFetch(() => new Response(null, { status: 204 }));
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });
  await expect(client.auth.logout()).resolves.toBeUndefined();
});

test("exposes playback URLs without fetching", () => {
  const client = createClient({ baseUrl: "http://server", fetch: fakeFetch(() => json({})).fetch });
  expect(client.urls.stream("t1", { format: "aac", maxBitrate: 192 })).toBe(
    "http://server/api/v1/stream/t1?format=aac&maxBitrate=192",
  );
  expect(client.urls.cover("album", "c1")).toBe("http://server/api/v1/cover/album/c1");
});
