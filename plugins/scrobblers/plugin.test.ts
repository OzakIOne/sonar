import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { afterEach, describe, expect, test } from "vitest";
import type { PluginScrobble } from "../../packages/contract/src/plugin.ts";
import plugin from "./plugin.ts";

interface Captured {
  readonly method: string;
  readonly path: string;
  readonly authorization: string | undefined;
  readonly userAgent: string | undefined;
  readonly body: string;
}

interface Answer {
  readonly status: number;
  readonly body: string;
  readonly contentType?: string;
}

const closers: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const startService = async (answer: Answer) => {
  const requests: Array<Captured> = [];
  const server = createServer((incoming, outgoing) => {
    const chunks: Array<Buffer> = [];
    incoming.on("data", (chunk: Buffer) => chunks.push(chunk));
    incoming.on("end", () => {
      requests.push({
        method: incoming.method ?? "",
        path: incoming.url ?? "",
        authorization: incoming.headers.authorization,
        userAgent: incoming.headers["user-agent"],
        body: Buffer.concat(chunks).toString("utf8"),
      });
      outgoing.writeHead(answer.status, {
        "content-type": answer.contentType ?? "application/json",
      });
      outgoing.end(answer.body);
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  closers.push(
    () =>
      new Promise((resolve) => {
        server.close(() => resolve());
      }),
  );
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { requests, url: `http://127.0.0.1:${port}` };
};

const contextFor = (address: string) => ({
  address,
  version: "9.9.9",
  signal: AbortSignal.timeout(5_000),
  log: () => undefined,
});

const scrobble: PluginScrobble = {
  playedAt: "2026-01-01T00:00:00.500Z",
  title: "Nuit Blanche",
  artist: "QB9",
  album: "Album",
  durationMs: 200_400,
  recordingMbid: "33333333-0000-7000-8000-000000000001",
  releaseMbid: null,
  artistMbids: [],
};

const PLAYED_AT = 1_767_225_600;
const md5 = (value: string): string => createHash("md5").update(value).digest("hex");
const json = (value: object, status = 200): Answer => ({ status, body: JSON.stringify(value) });

describe("ListenBrainz-like services", () => {
  const { maloja, koito, rocksky } = plugin.scrobblers;

  test("checks the token and keeps the user name", async () => {
    const service = await startService(json({ valid: true, user_name: "ada" }));
    const result = await koito.connect({ token: "good" }, contextFor(service.url));
    expect(result).toEqual({
      status: "connected",
      username: "ada",
      credentials: { token: "good" },
    });
    expect(service.requests).toEqual([
      {
        method: "GET",
        path: "/apis/listenbrainz/1/validate-token",
        authorization: "Token good",
        userAgent: "Sonar/9.9.9",
        body: "",
      },
    ]);
  });

  test("reports a refused token whether the service answers 401 or 200", async () => {
    const unauthorized = await startService(json({ error: "no" }, 401));
    const invalid = await startService(json({ valid: false }));
    expect(await maloja.connect({ token: "bad" }, contextFor(unauthorized.url))).toEqual({
      status: "refused",
    });
    expect(await rocksky.connect({ token: "bad" }, contextFor(invalid.url))).toEqual({
      status: "refused",
    });
  });

  test("fails when the address is not such a service", async () => {
    const page = await startService({ status: 200, body: "<html></html>" });
    await expect(maloja.connect({ token: "good" }, contextFor(page.url))).rejects.toThrow(
      "unexpected validate-token answer (200)",
    );
  });

  test("does not repeat a path already in the address", async () => {
    const service = await startService(json({ status: "ok" }));
    for (const suffix of ["", "/apis/listenbrainz", "/apis/listenbrainz/1"]) {
      await koito.submit(
        { credentials: { token: "good" }, scrobble },
        contextFor(`${service.url}${suffix}`),
      );
    }
    expect(new Set(service.requests.map((entry) => entry.path))).toEqual(
      new Set(["/apis/listenbrainz/1/submit-listens"]),
    );
  });

  test("sends one listen, with the duration in the unit each service reads", async () => {
    const service = await startService(json({ status: "ok" }));
    const input = { credentials: { token: "good" }, scrobble };
    await koito.submit(input, contextFor(service.url));
    await maloja.submit(input, contextFor(service.url));
    const bodies: ReadonlyArray<unknown> = service.requests.map((entry) => JSON.parse(entry.body));
    expect(bodies[0]).toEqual({
      listen_type: "single",
      payload: [
        {
          listened_at: PLAYED_AT,
          track_metadata: {
            artist_name: "QB9",
            track_name: "Nuit Blanche",
            release_name: "Album",
            additional_info: {
              submission_client: "Sonar",
              submission_client_version: "9.9.9",
              duration_ms: 200_400,
              recording_mbid: scrobble.recordingMbid,
            },
          },
        },
      ],
    });
    expect(bodies[1]).toMatchObject({
      payload: [{ track_metadata: { additional_info: { duration: 200 } } }],
    });
  });

  test("fails on a refusal answered with HTTP 200, and accepts an answer it does not know", async () => {
    const input = { credentials: { token: "good" }, scrobble };
    const refusals: ReadonlyArray<Answer> = [
      json({ error: "Invalid token" }),
      json({ status: "error" }),
      { status: 200, body: "<html></html>", contentType: "text/html; charset=utf-8" },
    ];
    for (const answer of refusals) {
      const service = await startService(answer);
      await expect(koito.submit(input, contextFor(service.url))).rejects.toThrow(
        "submit-listens answered 200",
      );
    }
    for (const answer of [json({ accepted: 1 }), { status: 200, body: "" }]) {
      const service = await startService(answer);
      await expect(koito.submit(input, contextFor(service.url))).resolves.toBeUndefined();
    }
  });

  test("takes a Maloja duplicate as delivered, and nothing else", async () => {
    const duplicate = await startService(json({ status: "error" }, 409));
    const input = { credentials: { token: "good" }, scrobble };
    await expect(maloja.submit(input, contextFor(duplicate.url))).resolves.toBeUndefined();
    await expect(koito.submit(input, contextFor(duplicate.url))).rejects.toThrow(
      "submit-listens answered 409",
    );
  });
});

describe("Libre.fm", () => {
  const { librefm } = plugin.scrobblers;

  test("trades the password for a session and keeps only the session", async () => {
    const service = await startService(json({ session: { name: "ada", key: "session-key" } }));
    const result = await librefm.connect(
      { username: "Ada", password: "p4ss" },
      contextFor(service.url),
    );
    expect(result).toEqual({
      status: "connected",
      username: "ada",
      credentials: { sessionKey: "session-key" },
    });
    const sent = new URLSearchParams(service.requests[0]?.body);
    expect(service.requests[0]?.path).toBe("/2.0/");
    expect(sent.get("method")).toBe("auth.getMobileSession");
    expect(sent.get("username")).toBe("ada");
    expect(sent.get("authToken")).toBe(md5(`ada${md5("p4ss")}`));
    expect(service.requests[0]?.body).not.toContain("p4ss");
  });

  test("reports refused credentials, answered with HTTP 200", async () => {
    const service = await startService(json({ error: 4, message: "Invalid authentication token" }));
    expect(
      await librefm.connect({ username: "ada", password: "bad" }, contextFor(service.url)),
    ).toEqual({ status: "refused" });
  });

  test("sends a scrobble and fails on an error answered with HTTP 200", async () => {
    const input = { credentials: { sessionKey: "session-key" }, scrobble };
    const accepted = await startService(json({ scrobbles: { scrobble: {} } }));
    await librefm.submit(input, contextFor(accepted.url));
    const sent = new URLSearchParams(accepted.requests[0]?.body);
    expect(Object.fromEntries(sent)).toMatchObject({
      method: "track.scrobble",
      artist: "QB9",
      track: "Nuit Blanche",
      album: "Album",
      timestamp: String(PLAYED_AT),
      duration: "200",
      sk: "session-key",
    });

    for (const answer of [
      json({ error: 9, message: "Invalid session key" }),
      json({ error: { "#text": "Invalid", code: "9" } }),
      { status: 200, body: "<html></html>" },
    ]) {
      const refused = await startService(answer);
      await expect(librefm.submit(input, contextFor(refused.url))).rejects.toThrow(
        "track.scrobble answered 200",
      );
    }
  });
});
