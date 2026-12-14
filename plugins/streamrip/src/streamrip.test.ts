import { describe, expect, it } from "vitest";
import {
  parseUrl,
  isLastfmUrl,
  isYoutubeUrl,
  isSpotifyUrl,
  isAppleMusicUrl,
  extractDeezerDynamicInfo,
  extractQobuzInterpreterId,
} from "./parse-url.ts";
import { cleanFilename, formatTrackPath, formatFolderPath } from "./filepath-utils.ts";
import {
  searchResultsFromPages,
  albumFromQobuz,
  albumFromDeezer,
  albumFromSoundcloud,
  albumFromTidal,
  coversFromQobuz,
  playlistFromResp,
  trackFromSoundcloud,
  trackFromTidal,
  trackFromResp,
} from "./metadata.ts";
import { parseM3u8Segments } from "./downloadable.ts";
import { defaultConfig, defaultSearchLimit, StreamripConfig, Source } from "./types.ts";
import { decodeHtmlEntities, scrapeLastfmPlaylist } from "./lastfm.ts";
import { HttpClient, HttpClientError, type HttpClientShape } from "./http-client.ts";
import type { AlbumMetadata } from "./types.ts";
import { Effect, Layer, Schema } from "effect";

describe("parseUrl", () => {
  it("parses Qobuz album URL", () => {
    const result = parseUrl(
      "https://www.qobuz.com/us-en/album/rumours-fleetwood-mac/0603497941032",
    );
    expect(result).not.toBeNull();
    expect(result?.source).toBe("qobuz");
    expect(result?.mediaType).toBe("album");
    expect(result?.itemId).toBe("0603497941032");
  });

  it("parses Tidal track URL", () => {
    const result = parseUrl("https://tidal.com/browse/track/12345678");
    expect(result?.source).toBe("tidal");
    expect(result?.mediaType).toBe("track");
  });

  it("parses Deezer playlist URL", () => {
    const result = parseUrl("https://www.deezer.com/fr/playlist/908622995");
    expect(result?.source).toBe("deezer");
    expect(result?.mediaType).toBe("playlist");
    expect(result?.itemId).toBe("908622995");
  });

  it("parses SoundCloud URL (https and http)", () => {
    expect(parseUrl("https://soundcloud.com/artist/track-name")?.source).toBe("soundcloud");
    expect(parseUrl("http://soundcloud.com/artist/track")?.source).toBe("soundcloud");
    expect(parseUrl("https://on.soundcloud.com/abc123")?.source).toBe("soundcloud");
  });

  it("parses Qobuz interpreter URL as artist", () => {
    const result = parseUrl("https://www.qobuz.com/fr-fr/interpreter/fleetwood-mac/12345");
    expect(result?.source).toBe("qobuz");
    expect(result?.mediaType).toBe("artist");
  });

  it("parses Deezer dynamic link", () => {
    const result = parseUrl("https://deezer.page.link/abc123");
    expect(result?.source).toBe("deezer");
    expect(result?.needsResolve).toBe(true);
  });

  it("parses Qobuz label URL", () => {
    const result = parseUrl("https://www.qobuz.com/us-en/label/blue-note-records/12345");
    expect(result?.mediaType).toBe("label");
  });

  it("keeps Tidal UUID playlist ids whole", () => {
    const result = parseUrl(
      "https://tidal.com/browse/playlist/8f1d5c2a-1b34-4d0e-9a1f-3c2b1a4d5e6f",
    );
    expect(result?.source).toBe("tidal");
    expect(result?.mediaType).toBe("playlist");
    expect(result?.itemId).toBe("8f1d5c2a-1b34-4d0e-9a1f-3c2b1a4d5e6f");
  });

  it("keeps short alphanumeric Qobuz ids", () => {
    const result = parseUrl("https://www.qobuz.com/us-en/album/some-album/id123456");
    expect(result?.mediaType).toBe("album");
    expect(result?.itemId).toBe("id123456");
  });

  it("returns null for invalid URL", () => {
    expect(parseUrl("https://example.com")).toBeNull();
    expect(parseUrl("not a url")).toBeNull();
  });
});

describe("URL type detection", () => {
  it("detects last.fm playlist URLs", () => {
    expect(isLastfmUrl("https://www.last.fm/user/test/playlists/12126195")).toBe(true);
    expect(isLastfmUrl("https://www.qobuz.com/album/123")).toBe(false);
  });

  it("detects YouTube URLs", () => {
    expect(isYoutubeUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(true);
    expect(isYoutubeUrl("https://open.spotify.com/track/123")).toBe(false);
  });

  it("detects Spotify URLs", () => {
    expect(isSpotifyUrl("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC")).toBe(true);
    expect(isSpotifyUrl("https://www.qobuz.com/album/123")).toBe(false);
  });

  it("detects Apple Music URLs", () => {
    expect(isAppleMusicUrl("https://music.apple.com/us/album/123456789")).toBe(true);
    expect(isAppleMusicUrl("https://open.spotify.com/track/123")).toBe(false);
  });
});

describe("extractDeezerDynamicInfo", () => {
  it("extracts media type and id from Deezer HTML", () => {
    const html = '<html><a href="https://www.deezer.com/fr/album/12345">link</a></html>';
    const result = extractDeezerDynamicInfo(html);
    expect(result?.mediaType).toBe("album");
    expect(result?.itemId).toBe("12345");
  });
});

describe("filepath utils", () => {
  it("cleanFilename removes forbidden characters", () => {
    expect(cleanFilename('AC/DC: "Highway to Hell"')).toBe("AC_DC_ _Highway to Hell_");
  });

  it("cleanFilename handles empty strings", () => {
    expect(cleanFilename("")).toBe("Unknown");
    expect(cleanFilename("...")).toBe("Unknown");
  });

  it("formatTrackPath honours the zero-padding spec", () => {
    const meta = {
      id: "track-1",
      tracknumber: 3,
      artist: "Artist",
      albumartist: "Album Artist",
      composer: null,
      title: "Song",
      albumcomposer: null,
      explicit: true,
    };
    expect(formatTrackPath("{tracknumber:02}. {title}{explicit}", meta)).toBe(
      "03. Song (Explicit) ",
    );
    expect(formatTrackPath("{tracknumber}. {title}", meta)).toBe("3. Song");
    expect(formatTrackPath("{unknown} {title}", meta)).toBe("{unknown} Song");
    expect(formatTrackPath("{tracknumber:02d}. {title}", meta)).toBe("03. Song");
  });

  it("plafonne un nom de fichier à 255 octets", () => {
    const cleaned = cleanFilename("é".repeat(200));
    expect(Buffer.byteLength(cleaned, "utf8")).toBeLessThanOrEqual(255);
    expect(cleaned.length).toBeLessThan(200);
  });

  it("sanitises a slash inside a track title into one segment", () => {
    const meta = {
      id: "1",
      tracknumber: 1,
      artist: "AC/DC",
      albumartist: "AC/DC",
      composer: null,
      title: "Intro/Outro",
      albumcomposer: null,
      explicit: false,
    };
    expect(cleanFilename(formatTrackPath("{tracknumber:02}. {artist} - {title}", meta))).toBe(
      "01. AC_DC - Intro_Outro",
    );
  });

  it("cleanFilename keeps accents unless restricted", () => {
    expect(cleanFilename("Sigur Rós")).toBe("Sigur Rós");
    expect(cleanFilename("Sigur Rós", true)).toBe("Sigur Ros");
  });

  it("formatFolderPath substitutes all fields", () => {
    const result = formatFolderPath("{albumartist} - {title} ({year}) [{container}]", {
      albumartist: "Fleetwood Mac",
      title: "Rumours",
      year: "1977",
      bitDepth: 16,
      samplingRate: 44.1,
      container: "flac",
      id: "123",
      albumcomposer: null,
    });
    expect(result).toContain("Fleetwood Mac");
    expect(result).toContain("Rumours");
    expect(result).toContain("1977");
    expect(result).toContain("flac");
  });
});

describe("searchResultsFromPages", () => {
  it("unwraps nested qobuz albums response", () => {
    const pages = [
      {
        albums: {
          items: [
            {
              id: "abc123",
              title: "Rumours",
              artist: { name: "Fleetwood Mac" },
              image: { large: "http://img" },
            },
          ],
        },
      },
    ];
    const results = searchResultsFromPages({ source: "qobuz", mediaType: "album", pages });
    expect(results.length).toBe(1);
    expect(results[0]?.title).toBe("Rumours");
    expect(results[0]?.artist).toBe("Fleetwood Mac");
  });

  it("unwraps nested tidal tracks response", () => {
    const pages = [
      {
        tracks: {
          items: [{ id: "999", title: "Song", artist: { name: "Artist" }, cover: "uuid-1234" }],
        },
      },
    ];
    const results = searchResultsFromPages({ source: "tidal", mediaType: "track", pages });
    expect(results.length).toBe(1);
    expect(results[0]?.title).toBe("Song");
  });

  it("handles deezer flat data array", () => {
    const pages = [{ data: [{ id: "42", title: "Track", artist: { name: "A" } }] }];
    const results = searchResultsFromPages({ source: "deezer", mediaType: "track", pages });
    expect(results.length).toBe(1);
    expect(results[0]?.id).toBe("42");
  });

  it("handles soundcloud collection", () => {
    const pages = [
      { collection: [{ id: "77", title: "SC Track", user: { username: "SC Artist" } }] },
    ];
    const results = searchResultsFromPages({ source: "soundcloud", mediaType: "track", pages });
    expect(results.length).toBe(1);
    expect(results[0]?.artist).toBe("SC Artist");
  });
});

describe("StreamripConfig schema", () => {
  it("validates a default config", () => {
    const config = defaultConfig("/tmp/downloads");
    const decoded = Schema.decodeUnknownSync(StreamripConfig)(config);
    expect(decoded.downloadsFolder).toBe("/tmp/downloads");
    expect(decoded.filters.nonRemaster).toBe(false);
  });

  it("rejects invalid source", () => {
    expect(() => Schema.decodeUnknownSync(Source)("spotify")).toThrow();
  });

  it("accepts valid source", () => {
    expect(Schema.decodeUnknownSync(Source)("qobuz")).toBe("qobuz");
  });
});

describe("parseM3u8Segments", () => {
  it("parses simple segment list", () => {
    const m3u8 = `#EXTM3U
#EXT-X-TARGETDURATION:10
#EXTINF:10.0,
https://example.com/seg1.ts
#EXTINF:10.0,
https://example.com/seg2.ts
#EXT-X-ENDLIST`;
    const segments = parseM3u8Segments(m3u8);
    expect(segments.length).toBe(2);
    expect(segments[0]).toBe("https://example.com/seg1.ts");
    expect(segments[1]).toBe("https://example.com/seg2.ts");
  });

  it("parses EXT-X-STREAM-INF followed by URL", () => {
    const m3u8 = `#EXTM3U
#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="mp4a.40.2",RESOLUTION=1280x720
https://example.com/stream.m3u8
#EXT-X-ENDLIST`;
    const segments = parseM3u8Segments(m3u8);
    expect(segments.length).toBe(1);
    expect(segments[0]).toBe("https://example.com/stream.m3u8");
  });

  it("returns empty array for empty content", () => {
    expect(parseM3u8Segments("")).toEqual([]);
    expect(parseM3u8Segments("#EXTM3U\n#EXT-X-ENDLIST")).toEqual([]);
  });
});

describe("extractQobuzInterpreterId", () => {
  it("extracts artist ID from interpreter HTML", () => {
    const html = `<script>getSimilarArtist('abc123xyz')</script>`;
    expect(extractQobuzInterpreterId(html)).toBe("abc123xyz");
  });

  it("returns null when no match", () => {
    expect(extractQobuzInterpreterId("<html></html>")).toBeNull();
  });
});

describe("albumFromQobuz", () => {
  it("parses Qobuz album response with booklets", async () => {
    const resp: Schema.Json = {
      id: "0603497941032",
      title: "Rumours",
      artist: { name: "Fleetwood Mac" },
      artists: [{ name: "Fleetwood Mac" }],
      image: {
        large: "https://static.qobuz.com/images/covers/600.jpg",
        small: "https://static.qobuz.com/images/covers/150.jpg",
        thumbnail: "https://static.qobuz.com/images/covers/50.jpg",
      },
      tracks_count: 11,
      maximum_bit_depth: 16,
      maximum_sampling_rate: 44.1,
      release_date_original: "1977-02-04",
      genre: { name: "Rock" },
      goodies: [
        { type: "booklet", url: "https://example.com/booklet.pdf", name: "Booklet" },
        { type: "other", url: "https://example.com/other" },
      ],
    };
    const album = await Effect.runPromise(albumFromQobuz(resp));
    expect(album.album).toBe("Rumours");
    expect(album.albumartist).toBe("Fleetwood Mac");
    expect(album.booklets.length).toBe(1);
    expect(album.booklets[0]?.url).toBe("https://example.com/booklet.pdf");
  });
});

describe("trackFromResp", () => {
  it("returns null for non-streamable Qobuz track", async () => {
    const album = await Effect.runPromise(
      albumFromQobuz({
        id: "1",
        title: "Test",
        artist: { name: "A" },
        tracks_count: 1,
        image: {},
      }),
    );
    const track = trackFromResp({
      album,
      source: "qobuz",
      resp: { id: "123", streamable: false, title: "Song" },
    });
    expect(track).toBeNull();
  });

  it("parses streamable Qobuz track with version", async () => {
    const album = await Effect.runPromise(
      albumFromQobuz({
        id: "1",
        title: "Test",
        artist: { name: "A" },
        tracks_count: 1,
        image: {},
      }),
    );
    const track = trackFromResp({
      album,
      source: "qobuz",
      resp: {
        id: "123",
        streamable: true,
        title: "Song",
        version: "Remastered",
        performer: { name: "Artist" },
        track_number: 3,
        media_number: 1,
        isrc: "USABC1234567",
      },
    });
    expect(track).not.toBeNull();
    expect(track?.title).toContain("Remastered");
    expect(track?.tracknumber).toBe(3);
    expect(track?.isrc).toBe("USABC1234567");
  });
});

describe("metadata divergences fixed against upstream", () => {
  const tidalAlbum = async (resp: Record<string, unknown>): Promise<AlbumMetadata> => {
    const album = await Effect.runPromise(albumFromTidal({ allowStreaming: true, ...resp }));
    if (album === null) throw new Error("expected a streamable album");
    return album;
  };

  it("derives Tidal quality and bit depth from audioQuality and leaves the sampling rate null", async () => {
    const hiRes = await tidalAlbum({
      id: 1,
      title: "Album",
      artists: [{ name: "A" }, { name: "B" }],
      numberOfTracks: 10,
      numberOfVolumes: 1,
      releaseDate: "2020-01-01",
      audioQuality: "HI_RES",
      type: "ALBUM",
    });
    expect(hiRes.info.quality).toBe(3);
    expect(hiRes.info.bitDepth).toBe(24);
    expect(hiRes.info.samplingRate).toBeNull();
    expect(hiRes.albumartist).toBe("A, B");
    expect(hiRes.genre).toEqual([]);

    const lossless = await tidalAlbum({
      id: 2,
      title: "Album",
      audioQuality: "LOSSLESS",
      releaseDate: "2020-01-01",
      artists: [],
      artist: { name: "Solo" },
    });
    expect(lossless.info.quality).toBe(2);
    expect(lossless.info.bitDepth).toBe(16);
    expect(lossless.info.samplingRate).toBeNull();
    expect(lossless.albumartist).toBe("Solo");

    const lossy = await tidalAlbum({ id: 3, title: "Album", audioQuality: "HIGH", artists: [] });
    expect(lossy.info.quality).toBe(1);
    expect(lossy.info.bitDepth).toBeNull();
    expect(lossy.info.samplingRate).toBeNull();
  });

  it("keeps the Tidal sampling rate only when the payload states one", async () => {
    const album = await tidalAlbum({
      id: 1,
      title: "Album",
      audioQuality: "HI_RES",
      samplingRate: 96,
      artists: [],
    });
    expect(album.info.samplingRate).toBe(96);

    const unusable = await tidalAlbum({
      id: 2,
      title: "Album",
      audioQuality: "HI_RES",
      samplingRate: 0,
      artists: [],
    });
    expect(unusable.info.samplingRate).toBeNull();
  });

  it("passes the stated Tidal sampling rate down to the track", async () => {
    const album = await tidalAlbum({ id: 222222, title: "Discovery", audioQuality: "HI_RES" });
    const track = trackFromTidal(album, {
      id: 3135556,
      title: "One More Time",
      allowStreaming: true,
      audioQuality: "HI_RES",
      samplingRate: 96,
    });
    expect(track?.info.samplingRate).toBe(96);
    expect(track?.info.bitDepth).toBe(24);
  });

  it("ignores albums and tracks Tidal does not allow to stream", async () => {
    expect(
      await Effect.runPromise(albumFromTidal({ id: 1, title: "Album", allowStreaming: false })),
    ).toBeNull();
    expect(await Effect.runPromise(albumFromTidal({ id: 1, title: "Album" }))).toBeNull();
    const album = await tidalAlbum({ id: 1, title: "Album", artists: [] });
    expect(
      trackFromTidal(album, {
        id: 9,
        title: "Song",
        allowStreaming: false,
        audioQuality: "LOSSLESS",
      }),
    ).toBeNull();
  });

  it("appends the Tidal version and joins featured artists", async () => {
    const album = await tidalAlbum({ id: 1, title: "Album", artists: [{ name: "A" }] });
    const track = trackFromTidal(album, {
      id: 9,
      title: "Song",
      version: "Remix",
      allowStreaming: true,
      artists: [{ name: "A" }, { name: "B" }],
      trackNumber: 2,
      volumeNumber: 1,
      audioQuality: "HI_RES",
    });
    expect(track?.title).toBe("Song (Remix)");
    expect(track?.artist).toBe("A, B");
    expect(track?.info.bitDepth).toBe(24);
  });

  it("reads SoundCloud publisher metadata", async () => {
    const album = await Effect.runPromise(
      albumFromSoundcloud({
        id: 1,
        title: "Upload title",
        user: { username: "uploader" },
        genre: "Pop/Rock",
        label_name: "Label",
        publisher_metadata: {
          album_title: "Release album",
          artist: "Release artist",
          explicit: true,
          p_line: "2020 Label",
        },
      }),
    );
    expect(album.album).toBe("Release album");
    expect(album.albumartist).toBe("Release artist");
    expect(album.info.explicit).toBe(true);
    expect(album.info.label).toBe("Label");
    expect(album.copyright).toBe("2020 Label");
    expect(album.genre).toEqual(["Pop", "Rock"]);
  });

  it("accepts Deezer explicit_lyrics, track_total and every genre", async () => {
    const album = await Effect.runPromise(
      albumFromDeezer({
        id: 1,
        title: "Album",
        artist: { name: "A" },
        release_date: "2020-01-01",
        explicit_lyrics: true,
        track_total: 12,
        genres: { data: [{ name: "Pop" }, { name: "Rock" }] },
        tracks: { data: [{ disk_number: 1 }] },
      }),
    );
    expect(album.info.explicit).toBe(true);
    expect(album.tracktotal).toBe(12);
    expect(album.genre).toEqual(["Pop", "Rock"]);
  });

  it("splits Qobuz genres, uses qobuz_id and rewrites the last cover size", async () => {
    const album = await Effect.runPromise(
      albumFromQobuz({
        id: "abc",
        qobuz_id: 42,
        title: "Album",
        genre: { name: "Pop/Rock" },
        release_date: "2020-01-01",
        maximum_bit_depth: 16,
        maximum_sampling_rate: 44.1,
        image: { large: "https://img/600/cover600.jpg", small: "s", thumbnail: "t" },
      }),
    );
    expect(album.info.id).toBe("42");
    expect(album.genre).toEqual(["Pop", "Rock"]);
    expect(coversFromQobuz({ image: { large: "https://img/600/cover600.jpg" } })[0]?.url).toBe(
      "https://img/600/coverorg.jpg",
    );
  });
});

describe("alignement des métadonnées sur upstream", () => {
  it("écrit le conteneur en majuscules comme les dossiers Python", async () => {
    expect(
      (
        await Effect.runPromise(
          albumFromQobuz({
            id: "1",
            title: "A",
            maximum_bit_depth: 16,
            maximum_sampling_rate: 44.1,
          }),
        )
      ).info.container,
    ).toBe("FLAC");
    expect((await Effect.runPromise(albumFromQobuz({ id: "1", title: "A" }))).info.container).toBe(
      "MP3",
    );
    expect((await Effect.runPromise(albumFromDeezer({ id: 1, title: "A" }))).info.container).toBe(
      "FLAC",
    );
    expect(
      (await Effect.runPromise(albumFromSoundcloud({ id: 1, title: "A" }))).info.container,
    ).toBe("MP3");
    expect(
      (
        await Effect.runPromise(
          albumFromTidal({ id: 1, title: "A", allowStreaming: true, audioQuality: "LOSSLESS" }),
        )
      )?.info.container,
    ).toBe("MP4");
  });

  it("lit l'ISRC SoundCloud et laisse le disque à zéro", async () => {
    const album = await Effect.runPromise(albumFromSoundcloud({ id: 1, title: "A" }));
    const track = trackFromSoundcloud(album, {
      id: 2,
      title: "Song",
      user: { username: "uploader" },
      description: "not lyrics",
      publisher_metadata: { isrc: "USABC1234567" },
    });
    expect(track?.discnumber).toBe(0);
    expect(track?.isrc).toBe("USABC1234567");
    expect(track?.lyrics).toBeNull();
  });

  it("retire les pistes Qobuz non streamables d'une playlist", () => {
    const playlist = playlistFromResp({
      source: "qobuz",
      id: "pl",
      resp: {
        name: "Mix",
        tracks: {
          items: [{ id: "1", streamable: true }, { id: "2", streamable: false }, { id: "3" }],
        },
      },
    });
    expect(playlist.trackIds).toEqual(["1"]);
  });
});

const notStubbed = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 404, message: "not stubbed" });

describe("lastfm html entities", () => {
  it("décode les entités renvoyées par last.fm", () => {
    expect(decodeHtmlEntities("AC/DC &amp; Friends")).toBe("AC/DC & Friends");
    expect(decodeHtmlEntities("&lt;b&gt; &quot;hi&quot;")).toBe('<b> "hi"');
    expect(decodeHtmlEntities("it&#39;s &#x27;quoted&#x27;")).toBe("it's 'quoted'");
    expect(decodeHtmlEntities("Sigur R&#243;s")).toBe("Sigur Rós");
    expect(decodeHtmlEntities("&amp;amp;")).toBe("&amp;");
    expect(decodeHtmlEntities("&unknown; &amp")).toBe("&unknown; &amp");
  });

  it("décode le nom, les titres et les artistes avant de construire les requêtes", async () => {
    const url = "https://www.last.fm/user/clem/playlists/rock";
    const html = `<html><body>
<h1 class="playlisting-playlist-header-title">Rock &amp; Roll</h1>
<div title="Thunderstruck &amp; Roll" class="playlisting-playlist-item__track-name"></div>
<div title="AC&#x2F;DC" class="playlisting-playlist-item__artist-name"></div>
</body></html>`;
    const shape: HttpClientShape = {
      get: (target) => Effect.fail(notStubbed(target)),
      getText: (target) =>
        target === url ? Effect.succeed(html) : Effect.fail(notStubbed(target)),
      post: (input) => Effect.fail(notStubbed(input.url)),
      postForm: (input) => Effect.fail(notStubbed(input.url)),
      postJsonValue: (input) => Effect.fail(notStubbed(input.url)),
      getJsonValue: (target) => Effect.fail(notStubbed(target)),
      downloadToFile: () => Effect.succeed(0),
      head: () => Effect.succeed(0),
    };
    const result = await Effect.runPromise(
      Effect.provide(scrapeLastfmPlaylist(url), Layer.succeed(HttpClient, HttpClient.of(shape))),
    );
    expect(result.name).toBe("Rock & Roll");
    expect(result.tracks).toEqual([{ title: "Thunderstruck & Roll", artist: "AC/DC" }]);
  });
});

describe("shared search default", () => {
  it("uses the upstream limit of 100 results", () => {
    expect(defaultSearchLimit).toBe(100);
  });
});
