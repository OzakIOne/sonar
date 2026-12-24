import { createServer, type RequestListener } from "node:http";
import { Effect } from "effect";
import { afterEach, describe, expect, test } from "vitest";
import { fetchFederationCatalogPage, fetchFederationCover } from "./peer-client.ts";

const PNG_HEADER = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);

const startServer = async (
  handler: RequestListener,
): Promise<{ readonly url: string; readonly close: () => Promise<void> }> => {
  const server = createServer(handler);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = address !== null && typeof address === "object" ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
};

describe("federation peer client hardening", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    await Promise.all(closers.map((close) => close()));
    closers.length = 0;
  });

  test("returns the sniffed image MIME instead of an untrusted peer Content-Type header", async () => {
    const server = await startServer((_request, response) => {
      response.writeHead(200, { "content-type": "image/svg+xml" });
      response.end(PNG_HEADER);
    });
    closers.push(server.close);

    const cover = await Effect.runPromise(
      fetchFederationCover({ baseUrl: server.url, token: "t", coverId: "c1" }),
    );
    expect(cover.mime).toBe("image/png");
  });

  test("rejects dot-segment track and cover identifiers from a peer catalog", async () => {
    const makePayload = (input: { readonly id: string; readonly coverId: string | null }) =>
      JSON.stringify({
        serverId: "peer-1",
        revision: "rev-1",
        items: [
          {
            id: input.id,
            title: "Track",
            artists: ["Artist"],
            album: { title: "Album", artist: "Artist", coverId: input.coverId },
            trackNo: 1,
            discNo: 1,
            durationMs: 1000,
            format: "flac",
            bitRate: 1000,
            sampleRate: 44100,
            channels: 2,
            sizeBytes: 1000,
            contentHash: null,
            explicit: false,
            releaseDate: null,
            loudnessLufs: null,
            loudnessPeakDb: null,
          },
        ],
        nextCursor: null,
      });

    let current = makePayload({ id: "..", coverId: null });
    const server = await startServer((_request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(current);
    });
    closers.push(server.close);

    const badTrack = await Effect.runPromise(
      Effect.flip(
        fetchFederationCatalogPage({ baseUrl: server.url, token: "t", cursor: null, limit: 10 }),
      ),
    );
    expect(badTrack._tag).toBe("PeerInvalidResponseError");

    current = makePayload({ id: "track-1", coverId: ".." });
    const badCover = await Effect.runPromise(
      Effect.flip(
        fetchFederationCatalogPage({ baseUrl: server.url, token: "t", cursor: null, limit: 10 }),
      ),
    );
    expect(badCover._tag).toBe("PeerInvalidResponseError");
  });
});
