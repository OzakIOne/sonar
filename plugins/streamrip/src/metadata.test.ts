import { describe, expect, it } from "vitest";
import { Effect, type Schema } from "effect";
import {
  albumFromDeezer,
  albumFromQobuz,
  albumFromSoundcloud,
  albumFromTidal,
  albumFromTrackResp,
  albumTrackIds,
  coversFromQobuz,
  playlistFromResp,
  searchResultsFromPages,
  trackFromDeezer,
  trackFromQobuz,
  trackFromResp,
  trackFromSoundcloud,
  trackFromTidal,
} from "./metadata.ts";
import type { ClientError } from "./clients.ts";
import type { AlbumMetadata } from "./types.ts";

const run = <A>(effect: Effect.Effect<A, ClientError>): Promise<A> => Effect.runPromise(effect);

const failureOf = <A>(effect: Effect.Effect<A, ClientError>): Promise<ClientError> =>
  Effect.runPromise(effect.pipe(Effect.asVoid, Effect.flip));

const tidalAlbum = async (resp: Record<string, unknown>): Promise<AlbumMetadata> => {
  const album = await run(albumFromTidal({ allowStreaming: true, ...resp }));
  if (album === null) throw new Error("expected a streamable album");
  return album;
};

const discovery = (): Promise<AlbumMetadata> =>
  run(
    albumFromDeezer({
      id: 302127,
      title: "Discovery",
      artist: { name: "Daft Punk" },
      release_date: "2001-03-07",
      nb_tracks: 14,
      cover_xl: "https://e-cdns-images.dzcdn.net/images/cover/xl.jpg",
    }),
  );

describe("identifiers per source", () => {
  it("reads numeric Deezer album track ids as non-empty strings", () => {
    const ids = albumTrackIds("deezer", {
      tracks: { data: [{ id: 3135556 }, { id: 3135557 }, { id: 3135558 }] },
    });

    expect(ids).toEqual(["3135556", "3135557", "3135558"]);
  });

  it("reads numeric Deezer playlist track ids", () => {
    const playlist = playlistFromResp({
      source: "deezer",
      id: "908622995",
      resp: {
        title: "Daft Punk essentials",
        description: "The robots",
        picture_xl: "https://e-cdns-images.dzcdn.net/images/playlist/xl.jpg",
        tracks: { data: [{ id: 3135556 }, { id: 3135557 }] },
      },
    });

    expect(playlist.trackIds).toEqual(["3135556", "3135557"]);
    expect(playlist.id).toBe("908622995");
  });

  it("keeps the numeric id of a Deezer album and track", async () => {
    const album = await discovery();
    const track = trackFromDeezer(album, {
      id: 3135556,
      title: "One More Time",
      artist: { name: "Daft Punk" },
      track_position: 1,
      disk_number: 1,
      explicit_lyrics: false,
    });

    expect(album.info.id).toBe("302127");
    expect(track?.info.id).toBe("3135556");
  });

  it("keeps Qobuz album track ids", () => {
    const ids = albumTrackIds("qobuz", {
      tracks: { items: [{ id: "m2k9z8l4p7" }, { id: "m2k9z8l4p8" }] },
    });

    expect(ids).toEqual(["m2k9z8l4p7", "m2k9z8l4p8"]);
  });

  it("keeps only streamable Qobuz playlist tracks and accepts numeric ids", () => {
    const playlist = playlistFromResp({
      source: "qobuz",
      id: "pl-1",
      resp: {
        name: "French touch",
        tracks: {
          items: [
            { id: "101", streamable: true },
            { id: "102", streamable: false },
            { id: 103, streamable: true },
            { id: "104" },
          ],
        },
      },
    });

    expect(playlist.trackIds).toEqual(["101", "103"]);
  });

  it("keeps the id of a Qobuz album and track", async () => {
    const album = await run(
      albumFromQobuz({
        id: "0603497941032",
        qobuz_id: 608790,
        title: "Discovery",
        maximum_bit_depth: 16,
        maximum_sampling_rate: 44.1,
      }),
    );
    const track = trackFromQobuz(album, {
      id: 993,
      streamable: true,
      title: "One More Time",
      performer: { name: "Daft Punk" },
    });

    expect(album.info.id).toBe("608790");
    expect(track?.info.id).toBe("993");
  });

  it("reads numeric Tidal album track ids", () => {
    const ids = albumTrackIds("tidal", {
      tracks: { items: [{ id: 3135556 }, { id: 3135557 }] },
    });

    expect(ids).toEqual(["3135556", "3135557"]);
  });

  it("reads numeric Tidal playlist track ids", () => {
    const playlist = playlistFromResp({
      source: "tidal",
      id: "0e0b0b5c-1111-2222-3333-444455556666",
      resp: {
        title: "French touch",
        tracks: [{ id: 3135556 }, { id: 3135557 }],
      },
    });

    expect(playlist.trackIds).toEqual(["3135556", "3135557"]);
  });

  it("builds a Tidal track album from the album payload, not from the track id", async () => {
    const album = await run(
      albumFromTrackResp(
        {
          id: 111111,
          title: "One More Time",
          album: {
            id: 222222,
            title: "Discovery",
            cover: "9d5f0c1a-1111-2222-3333-444455556666",
          },
          artists: [{ name: "Daft Punk" }],
          audioQuality: "LOSSLESS",
        },
        "tidal",
      ),
    );

    expect(album.info.id).toBe("222222");
    expect(album.album).toBe("Discovery");
  });

  it("keeps the numeric id of a Tidal track", async () => {
    const album = await tidalAlbum({ id: 222222, title: "Discovery", audioQuality: "LOSSLESS" });
    const track = trackFromTidal(album, {
      id: 3135556,
      title: "One More Time",
      allowStreaming: true,
      audioQuality: "LOSSLESS",
    });

    expect(track?.info.id).toBe("3135556");
  });

  it("keeps the numeric id of a SoundCloud upload and track", async () => {
    const album = await run(albumFromSoundcloud({ id: 777001, title: "One More Time" }));
    const track = trackFromSoundcloud(album, {
      id: 888002,
      title: "One More Time",
      user: { username: "daftpunk" },
    });

    expect(album.info.id).toBe("777001");
    expect(track?.info.id).toBe("888002");
  });

  it("reads numeric ids from every source search page", () => {
    const ids = (
      source: "qobuz" | "tidal" | "deezer" | "soundcloud",
      page: Schema.Json,
    ): Array<string> =>
      searchResultsFromPages({ source, mediaType: "track", pages: [page] }).map((item) => item.id);

    expect(ids("qobuz", { tracks: { items: [{ id: "993" }] } })).toEqual(["993"]);
    expect(ids("tidal", { items: [{ id: 3135556 }] })).toEqual(["3135556"]);
    expect(ids("deezer", { data: [{ id: 3135556 }] })).toEqual(["3135556"]);
    expect(ids("soundcloud", { collection: [{ id: 888002 }] })).toEqual(["888002"]);
  });
});

describe("absent identifiers", () => {
  it("drops tracks without a readable id instead of inventing an empty one", () => {
    const ids = albumTrackIds("deezer", {
      tracks: { data: [{ id: 3135556 }, { id: null }, { id: {} }, { title: "no id" }, { id: "" }] },
    });

    expect(ids).toEqual(["3135556"]);
  });

  it("returns no track when the payload has no id", async () => {
    const album = await discovery();

    expect(trackFromDeezer(album, { title: "One More Time" })).toBeNull();
    expect(
      trackFromResp({
        album,
        source: "tidal",
        resp: { title: "One More Time", allowStreaming: true },
      }),
    ).toBeNull();
    expect(
      trackFromResp({
        album: await run(albumFromSoundcloud({ id: 1 })),
        source: "soundcloud",
        resp: {
          title: "One More Time",
        },
      }),
    ).toBeNull();
  });

  it("fails an album payload without an id in the typed channel instead of throwing", async () => {
    const failures = await Promise.all([
      failureOf(albumFromQobuz({ title: "Discovery" })),
      failureOf(albumFromDeezer({ title: "Discovery" })),
      failureOf(albumFromSoundcloud({ title: "Discovery" })),
      failureOf(albumFromTidal({ title: "Discovery", allowStreaming: true })),
    ]);

    expect(failures.map((error) => error._tag)).toEqual([
      "ClientError",
      "ClientError",
      "ClientError",
      "ClientError",
    ]);
    expect(failures.map((error) => error.source)).toEqual([
      "qobuz",
      "deezer",
      "soundcloud",
      "tidal",
    ]);
    expect(failures.map((error) => error.message)).toEqual([
      "missing or invalid identifier: album.id",
      "missing or invalid identifier: album.id",
      "missing or invalid identifier: album.id",
      "missing or invalid identifier: album.id",
    ]);
  });

  it("drops search results without a readable id", () => {
    const results = searchResultsFromPages({
      source: "deezer",
      mediaType: "album",
      pages: [{ data: [{ title: "no id" }, { id: 302127, title: "Discovery" }, { id: null }] }],
    });

    expect(results.map((item) => item.id)).toEqual(["302127"]);
  });

  it("does not read an empty string or an object as an id", () => {
    expect(
      albumTrackIds("qobuz", {
        tracks: { items: [{ id: "" }, { id: { value: 1 } }, { id: true }] },
      }),
    ).toEqual([]);
  });
});

describe("Tidal quality", () => {
  it("does not invent a sampling rate the response never states", async () => {
    const lossless = await tidalAlbum({ id: 1, title: "Discovery", audioQuality: "LOSSLESS" });
    const hiRes = await tidalAlbum({ id: 2, title: "Discovery", audioQuality: "HI_RES" });

    expect(lossless.info.samplingRate).toBeNull();
    expect(hiRes.info.samplingRate).toBeNull();
    expect(lossless.info.bitDepth).toBe(16);
    expect(hiRes.info.bitDepth).toBe(24);
    expect(lossless.info.quality).toBe(2);
    expect(hiRes.info.quality).toBe(3);
  });

  it("keeps lossy albums without bit depth or sampling rate", async () => {
    const lossy = await tidalAlbum({ id: 3, title: "Discovery", audioQuality: "HIGH" });

    expect(lossy.info.quality).toBe(1);
    expect(lossy.info.bitDepth).toBeNull();
    expect(lossy.info.samplingRate).toBeNull();
  });

  it("leaves the sampling rate of a Tidal track empty too", async () => {
    const album = await tidalAlbum({ id: 222222, title: "Discovery", audioQuality: "HI_RES" });
    const track = trackFromTidal(album, {
      id: 3135556,
      title: "One More Time",
      allowStreaming: true,
      audioQuality: "HI_RES",
    });

    expect(track?.info.samplingRate).toBeNull();
    expect(track?.info.bitDepth).toBe(24);
  });

  it("still reads the sampling rate when the payload states it", async () => {
    const album = await run(
      albumFromQobuz({
        id: "0603497941032",
        title: "Discovery",
        maximum_bit_depth: 24,
        maximum_sampling_rate: 96,
      }),
    );

    expect(album.info.samplingRate).toBe(96);
    expect(album.info.bitDepth).toBe(24);
  });
});

describe("payload shape", () => {
  it("fails in the typed channel when a track payload has no album object", async () => {
    const qobuz = await failureOf(
      albumFromTrackResp({ id: 1, album: null, title: "Song" }, "qobuz"),
    );
    const deezer = await failureOf(
      albumFromTrackResp({ id: 1, album: null, title: "Song" }, "deezer"),
    );

    expect(qobuz.message).toBe("missing album object in track response");
    expect(qobuz.source).toBe("qobuz");
    expect(deezer.source).toBe("deezer");
  });

  it("does not index an array with an object key", async () => {
    expect(coversFromQobuz({ image: [] })).toEqual([]);
    expect(
      (await run(albumFromQobuz({ id: "1", title: "Discovery", image: [], label: [] }))).info.label,
    ).toBeNull();
  });

  it("stops at scalars instead of inventing nested fields", () => {
    expect(albumTrackIds("qobuz", { tracks: "not-an-array" })).toEqual([]);
    expect(
      playlistFromResp({ source: "tidal", id: "pl", resp: { tracks: { items: "not-an-array" } } })
        .trackIds,
    ).toEqual([]);
  });

  it("reads frozen nested payloads without copying or losing fields", async () => {
    const payload = Object.freeze({
      id: 888002,
      title: "One More Time",
      user: Object.freeze({
        username: "daftpunk",
        avatar_url: "https://i1.sndcdn.com/avatars-large",
      }),
      publisher_metadata: Object.freeze({
        album_title: "Discovery",
        artist: "Daft Punk",
        isrc: "GBDUW0100014",
        explicit: true,
        p_line: "2001 Parlophone",
      }),
    });

    const album = await run(albumFromSoundcloud(payload));
    const track = trackFromSoundcloud(album, payload);

    expect(track?.isrc).toBe("GBDUW0100014");
    expect(track?.album.album).toBe("Discovery");
    expect(track?.artist).toBe("daftpunk");
    expect(album.albumartist).toBe("Daft Punk");
    expect(album.info.explicit).toBe(true);
    expect(album.copyright).toBe("2001 Parlophone");
    expect(album.covers[0]?.url).toBe("https://i1.sndcdn.com/avatars-t500x500");
  });
});
