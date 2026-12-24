import { expect, test } from "vitest";
import { createClient, SonarApiError, type FetchLike } from "./index.ts";

interface Captured {
  readonly url: string;
  readonly method: string;
  readonly headers: Record<string, string>;
  readonly body: BodyInit | null | undefined;
}

const fakeFetch = (
  handler: (captured: Captured) => Response,
): { readonly fetch: FetchLike; readonly calls: Captured[] } => {
  const calls: Captured[] = [];
  const fetchImpl: FetchLike = async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const captured = { url, method: init?.method ?? "GET", headers, body: init?.body };
    calls.push(captured);
    return handler(captured);
  };
  return { fetch: fetchImpl, calls };
};

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const validUser = {
  id: "u",
  username: "owner",
  displayName: "Owner",
  role: "owner" as const,
  createdAt: "2026-01-01T00:00:00Z",
  scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
};

const validTag = {
  id: "tag-1",
  facet: "genre" as const,
  slug: "rap",
  name: "Rap",
  color: null,
  hidden: false,
  valueType: "enum" as const,
  parents: [],
  aliases: [],
  createdAt: "2026-01-01T00:00:00Z",
};

test("builds URLs, skips undefined params and sends the CSRF token", async () => {
  const fake = fakeFetch((captured) => {
    if (captured.url.endsWith("/api/v1/auth/login")) {
      return json({ user: validUser, csrfToken: "csrf-1" });
    }
    if (captured.url.endsWith("/api/v1/tags") && captured.method === "POST") {
      return json(validTag, 201);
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

test("rejects malformed JSON and schema-violating 2xx payloads", async () => {
  const badJson = fakeFetch(() => new Response("not-json", { status: 200 }));
  const clientBadJson = createClient({ baseUrl: "http://server", fetch: badJson.fetch });
  await expect(clientBadJson.auth.status()).rejects.toMatchObject({ code: "invalid_json" });

  const badShape = fakeFetch(() => json({ setupRequired: "nope" }));
  const clientBadShape = createClient({ baseUrl: "http://server", fetch: badShape.fetch });
  await expect(clientBadShape.auth.status()).rejects.toMatchObject({ code: "invalid_response" });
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
  // @ts-expect-error The contract lists the accepted sorts; this one checks the 422 answer.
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

test("patches one playlist item with a fractional position and decodes its response", async () => {
  const item = {
    trackId: "track /1",
    position: 0.5,
    origin: "manual",
    addedAt: "2026-01-01T00:00:00Z",
    addedBy: validUser.id,
    track: {
      id: "track /1",
      title: "Nuit",
      albumId: "album",
      albumTitle: "Album",
      coverId: null,
      artists: [],
      trackNo: null,
      discNo: null,
      durationMs: 1200,
      addedAt: "2026-01-01T00:00:00Z",
      releaseDate: null,
      isrc: null,
      mbid: null,
      path: "/music/nuit.flac",
      format: "flac",
      bitRate: null,
      sampleRate: null,
      channels: null,
      sizeBytes: 120,
      explicit: false,
      favorite: false,
      playCount: 0,
      lastPlayedAt: null,
      tags: [],
    },
  };
  const fake = fakeFetch(({ method }) =>
    method === "PATCH" ? json(item) : json({ user: validUser, csrfToken: "csrf-1" }),
  );
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });
  await client.auth.login({ username: "owner", password: "pw" });
  await expect(
    client.playlists.updateItem({
      playlistId: "playlist /1",
      trackId: item.trackId,
      body: { position: 0.5 },
    }),
  ).resolves.toEqual(item);
  expect(fake.calls[1]).toEqual({
    method: "PATCH",
    url: "http://server/api/v1/playlists/playlist%20%2F1/items/track%20%2F1",
    headers: { "content-type": "application/json", "x-sonar-csrf": "csrf-1" },
    body: '{"position":0.5}',
  });
});

test("exposes playback URLs without fetching", () => {
  const client = createClient({ baseUrl: "http://server", fetch: fakeFetch(() => json({})).fetch });
  expect(client.urls.stream("t1", { format: "aac", maxBitrate: 192 })).toBe(
    "http://server/api/v1/stream/t1?format=aac&maxBitrate=192",
  );
  expect(client.urls.cover("album", "c1")).toBe("http://server/api/v1/cover/album/c1");
});

test("manages member accounts with CSRF on every mutation", async () => {
  const member = { ...validUser, id: "m", username: "lea", displayName: "Léa", role: "member" };
  const fake = fakeFetch((captured) => {
    if (captured.url.endsWith("/api/v1/auth/login")) {
      return json({ user: validUser, csrfToken: "csrf-owner" });
    }
    if (captured.method === "DELETE") return new Response(null, { status: 204 });
    if (captured.method === "GET") {
      return json({ items: [validUser, member], total: 2, limit: 50, offset: 0 });
    }
    return json(member, captured.method === "POST" ? 201 : 200);
  });
  const client = createClient({ baseUrl: "http://sonar.test", fetch: fake.fetch });
  await client.auth.login({ username: "owner", password: "pw" });
  await expect(client.users.list()).resolves.toMatchObject({ total: 2 });
  await expect(
    client.users.create({ username: "lea", password: "secret", displayName: "Léa" }),
  ).resolves.toMatchObject({ role: "member" });
  await expect(client.users.update("m", { password: "reset" })).resolves.toMatchObject({
    id: "m",
  });
  await expect(client.users.remove("m")).resolves.toBeUndefined();
  const calls = fake.calls.slice(1).map((call) => ({
    method: call.method,
    url: call.url,
    csrf: call.headers["x-sonar-csrf"],
  }));
  expect(calls).toEqual([
    { method: "GET", url: "http://sonar.test/api/v1/users", csrf: undefined },
    { method: "POST", url: "http://sonar.test/api/v1/users", csrf: "csrf-owner" },
    { method: "PATCH", url: "http://sonar.test/api/v1/users/m", csrf: "csrf-owner" },
    { method: "DELETE", url: "http://sonar.test/api/v1/users/m", csrf: "csrf-owner" },
  ]);
});

test("sends the room edit key with CSRF and decodes room and taste results", async () => {
  const roomId = "018bcfe5-8f4a-7c3e-9b2a-000000000001";
  const fake = fakeFetch((captured) => {
    if (captured.url.endsWith("/api/v1/auth/login")) {
      return json({ user: validUser, csrfToken: "csrf-room" });
    }
    if (captured.method === "PATCH") return new Response(null, { status: 204 });
    if (captured.url.endsWith("/result"))
      return json({ state: "insufficient_signal", basis: "favorites" });
    return json({
      roomId,
      host: { id: roomId, displayName: "Host" },
      guest: null,
      queueVersion: 2,
      queue: [{ entryId: roomId, trackId: roomId }],
    });
  });
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });
  await client.auth.login({ username: "owner", password: "pw" });
  await client.social.rooms.mutateQueue({
    roomId,
    idempotencyKey: "6f1c2a4e-3b5d-4c7e-8f90-123456789abc",
    body: { expectedVersion: 1, edit: { kind: "append", trackId: roomId } },
  });
  expect(fake.calls[1]?.url).toBe(`http://server/api/v1/rooms/${roomId}`);
  expect(fake.calls[1]?.headers["idempotency-key"]).toBe("6f1c2a4e-3b5d-4c7e-8f90-123456789abc");
  expect(fake.calls[1]?.headers["x-sonar-csrf"]).toBe("csrf-room");
  expect((await client.social.rooms.get(roomId)).queueVersion).toBe(2);
  expect(await client.social.tasteBlends.result(roomId)).toEqual({
    state: "insufficient_signal",
    basis: "favorites",
  });
});

test("omits the plugin action input when there is nothing to send", async () => {
  const fake = fakeFetch((captured) => {
    if (captured.url.endsWith("/api/v1/auth/login")) {
      return json({ user: validUser, csrfToken: "csrf-plugins" });
    }
    return json({ ok: true, result: { echoed: null } });
  });
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });
  await client.auth.login({ username: "owner", password: "pw" });

  await client.plugins.action({ pluginId: "echo", action: "echo" });
  expect(fake.calls[1]?.body).toBe("{}");

  await client.plugins.action({ pluginId: "echo", action: "echo", input: { hello: "world" } });
  expect(fake.calls[2]?.body).toBe(JSON.stringify({ input: { hello: "world" } }));
});

test("accepts only the query parameters of the contract", async () => {
  const fake = fakeFetch(() => json({ items: [], total: 0, limit: 50, offset: 0 }));
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });

  await client.library.tracks({ q: "nuit", tagId: undefined });
  expect(fake.calls[0]?.url).toBe("http://server/api/v1/tracks?q=nuit");

  // @ts-expect-error An unknown filter must not compile.
  await client.library.tracks({ favorite: true });
});

test("types the stream format and the plugin input from the contract", async () => {
  const fake = fakeFetch(() => json({ ok: true, result: null }));
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });

  expect(client.urls.stream("t1", { format: "opus", timeOffset: 30 })).toBe(
    "http://server/api/v1/stream/t1?format=opus&timeOffset=30",
  );
  // @ts-expect-error The server refuses a format outside the contract.
  client.urls.stream("t1", { format: "mp3" });
  // @ts-expect-error The server refuses an input that is not an object.
  await client.plugins.action({ pluginId: "echo", action: "echo", input: ["a"] });
});

test("refuses a list answered without its page", async () => {
  const fake = fakeFetch(() => json({ items: [], total: 0 }));
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });

  await expect(client.library.tracks()).rejects.toMatchObject({ code: "invalid_response" });
});

test("sends a personal token instead of cookies and CSRF", async () => {
  const requests: RequestInit[] = [];
  const client = createClient({
    baseUrl: "http://server",
    token: "sonar_pat_secret",
    credentials: "include",
    fetch: async (_input, init) => {
      requests.push(init ?? {});
      return init?.method === "POST"
        ? json({ user: validUser, csrfToken: "csrf-1" })
        : new Response(null, { status: 204 });
    },
  });

  await client.auth.login({ username: "owner", password: "pw" });
  await client.library.setFavorite({ trackId: "track-1", favorite: true });

  expect(requests.map((init) => init.credentials)).toEqual(["omit", "omit"]);
  const headers = new Headers(requests[1]?.headers);
  expect(headers.get("authorization")).toBe("Bearer sonar_pat_secret");
  expect(headers.has("x-sonar-csrf")).toBe(false);
});

test("creates, lists and revokes personal tokens", async () => {
  const apiToken = {
    id: "token/1",
    name: "script",
    scope: "read" as const,
    createdAt: "2026-01-01T00:00:00Z",
    expiresAt: null,
    lastUsedAt: null,
    lastUsedAddress: null,
    allowedNetworks: [],
    parentId: null,
    fromServerKey: false,
  };
  const fake = fakeFetch((captured) => {
    if (captured.method === "POST") return json({ apiToken, token: "sonar_pat_secret" }, 201);
    if (captured.method === "DELETE") return new Response(null, { status: 204 });
    return json({ items: [apiToken] });
  });
  const client = createClient({ baseUrl: "http://server", fetch: fake.fetch });

  const created = await client.apiTokens.create({
    name: "script",
    scope: "read",
    expiresInDays: null,
  });
  expect(created.token).toBe("sonar_pat_secret");
  expect((await client.apiTokens.list()).items).toEqual([apiToken]);
  await client.apiTokens.revoke(apiToken.id);
  expect(fake.calls.map((call) => `${call.method} ${call.url}`)).toEqual([
    "POST http://server/api/v1/settings/api-tokens",
    "GET http://server/api/v1/settings/api-tokens",
    "DELETE http://server/api/v1/settings/api-tokens/token%2F1",
  ]);
});
