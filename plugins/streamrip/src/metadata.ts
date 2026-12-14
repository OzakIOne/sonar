import { Effect, Predicate, type Schema } from "effect";
import { ClientError } from "./clients.ts";
import { asJsonArray, asJsonObject, type JsonInput, type JsonRecord } from "./json.ts";
import type {
  AlbumInfo,
  AlbumMetadata,
  CoverEntry,
  CoverSize,
  PlaylistMetadata,
  SearchResultItem,
  Source,
  TrackInfo,
  TrackMetadata,
  MediaType,
} from "./types.ts";

const TIDAL_COVER_URL = "https://resources.tidal.com/images/{uuid}/{width}x{height}.jpg";

const safeGet = (obj: JsonInput, ...keys: ReadonlyArray<string>): JsonInput => {
  let current = obj;
  for (const key of keys) {
    const record = asJsonObject(current);
    if (record === undefined) return undefined;
    current = record[key];
  }
  return current;
};

const asString = (value: JsonInput, fallback = ""): string =>
  Predicate.isString(value) ? value : fallback;

const asId = (value: JsonInput): string | null => {
  if (Predicate.isString(value)) return value.length > 0 ? value : null;
  if (Predicate.isNumber(value)) return Number.isSafeInteger(value) ? String(value) : null;
  return null;
};

const firstId = (...candidates: ReadonlyArray<JsonInput>): string | null => {
  for (const candidate of candidates) {
    const id = asId(candidate);
    if (id !== null) return id;
  }
  return null;
};

const requiredId = (input: {
  readonly source: Source;
  readonly field: string;
  readonly id: string | null;
}): Effect.Effect<string, ClientError> =>
  input.id === null
    ? Effect.fail(
        new ClientError({
          source: input.source,
          message: `missing or invalid identifier: ${input.field}`,
        }),
      )
    : Effect.succeed(input.id);

const idsFrom = (items: ReadonlyArray<JsonInput>): ReadonlyArray<string> =>
  items.flatMap((item) => {
    const id = asId(safeGet(item, "id"));
    return id === null ? [] : [id];
  });

const asNumber = (value: JsonInput, fallback = 0): number =>
  Predicate.isNumber(value) ? value : fallback;

const asBool = (value: JsonInput, fallback = false): boolean =>
  Predicate.isBoolean(value) ? value : fallback;

const asStringOrNull = (value: JsonInput): string | null =>
  Predicate.isString(value) ? value : null;

const asNumberOrNull = (value: JsonInput): number | null =>
  Predicate.isNumber(value) ? value : null;

const getQualityId = (bitDepth: number | null, samplingRate: number | null): number => {
  if (bitDepth === null || samplingRate === null) return 1;
  if (bitDepth === 16) return 2;
  if (bitDepth === 24) return samplingRate <= 96 ? 3 : 4;
  return 1;
};

const TIDAL_QUALITY: Record<string, number> = { LOW: 0, HIGH: 1, LOSSLESS: 2, HI_RES: 3 };

const TIDAL_BIT_DEPTH_BY_QUALITY: ReadonlyArray<number | null> = [null, null, 16, 24];

interface TidalQuality {
  readonly quality: number;
  readonly bitDepth: number | null;
}

const tidalQuality = (resp: Schema.Json): TidalQuality => {
  const quality = TIDAL_QUALITY[asString(safeGet(resp, "audioQuality"))] ?? 0;
  return { quality, bitDepth: TIDAL_BIT_DEPTH_BY_QUALITY[quality] ?? null };
};

const tidalSamplingRate = (resp: Schema.Json): number | null => {
  const samplingRate = asNumberOrNull(safeGet(resp, "samplingRate"));
  return samplingRate !== null && samplingRate > 0 ? samplingRate : null;
};

const GENRE_SEPARATORS = /[\u2192/]/;

const splitGenres = (...sources: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...new Set(
    sources
      .join("/")
      .split(GENRE_SEPARATORS)
      .map((genre) => genre.trim())
      .filter((genre) => genre.length > 0),
  ),
];

const parseQobuzBooklets = (resp: Schema.Json): ReadonlyArray<{ url: string; name: string }> =>
  asJsonArray(safeGet(resp, "goodies")).flatMap((entry) => {
    const goody = asJsonObject(entry);
    return goody !== undefined && goody["type"] === "booklet" && Predicate.isString(goody["url"])
      ? [{ url: goody["url"], name: asString(goody["name"] ?? goody["title"], "booklet.pdf") }]
      : [];
  });

export const coversFromQobuz = (resp: Schema.Json): ReadonlyArray<CoverEntry> => {
  const img = asJsonObject(safeGet(resp, "image"));
  if (img === undefined) return [];
  const large = asString(img["large"]);
  const index = large.lastIndexOf("600");
  const original = index === -1 ? large : `${large.slice(0, index)}org${large.slice(index + 3)}`;
  return [
    { size: "original", url: original, path: null },
    { size: "large", url: large, path: null },
    { size: "small", url: asString(img["small"]), path: null },
    { size: "thumbnail", url: asString(img["thumbnail"]), path: null },
  ];
};

export const coversFromDeezer = (resp: Schema.Json): ReadonlyArray<CoverEntry> => [
  { size: "original", url: asString(safeGet(resp, "cover_xl")) || null, path: null },
  { size: "large", url: asString(safeGet(resp, "cover_big")) || null, path: null },
  { size: "small", url: asString(safeGet(resp, "cover_medium")) || null, path: null },
  { size: "thumbnail", url: asString(safeGet(resp, "cover_small")) || null, path: null },
];

const labelName = (value: JsonInput): string | null => {
  const record = asJsonObject(value);
  return record !== undefined ? asStringOrNull(record["name"]) : asStringOrNull(value);
};

const TIDAL_COVERS: ReadonlyArray<{ readonly size: CoverSize; readonly width: number }> = [
  { size: "thumbnail", width: 160 },
  { size: "small", width: 320 },
  { size: "large", width: 640 },
  { size: "original", width: 1280 },
];

export const coversFromTidal = (resp: Schema.Json): ReadonlyArray<CoverEntry> => {
  const uuid = asId(safeGet(resp, "cover"));
  if (uuid === null) return [];
  const cleanUuid = uuid.replaceAll("-", "/");
  return TIDAL_COVERS.map((cover) => ({
    size: cover.size,
    url: TIDAL_COVER_URL.replace("{uuid}", cleanUuid)
      .replaceAll("{width}", String(cover.width))
      .replaceAll("{height}", String(cover.width)),
    path: null,
  }));
};

export const coversFromSoundcloud = (resp: Schema.Json): ReadonlyArray<CoverEntry> => {
  const artworkUrl =
    asString(safeGet(resp, "artwork_url")) || asString(safeGet(resp, "user", "avatar_url"));
  const url = artworkUrl ? artworkUrl.replace("large", "t500x500") : null;
  return url ? [{ size: "large", url, path: null }] : [];
};

export const albumFromQobuz = (resp: Schema.Json): Effect.Effect<AlbumMetadata, ClientError> =>
  Effect.gen(function* () {
    const tracks = asJsonArray(safeGet(resp, "tracks", "items"));
    const disctotal =
      tracks.length > 0
        ? Math.max(...tracks.map((t) => asNumber(safeGet(t, "media_number"), 1)))
        : 1;
    const date =
      asStringOrNull(safeGet(resp, "release_date_original")) ??
      asStringOrNull(safeGet(resp, "release_date"));
    const bitDepth = asNumberOrNull(safeGet(resp, "maximum_bit_depth"));
    const samplingRate = asNumberOrNull(safeGet(resp, "maximum_sampling_rate"));
    const artists = asJsonArray(safeGet(resp, "artists"));
    const albumartist =
      artists.length > 0
        ? artists.map((a) => asString(safeGet(a, "name"))).join(", ")
        : asString(safeGet(resp, "artist", "name"));

    const info: AlbumInfo = {
      id: yield* requiredId({
        source: "qobuz",
        field: "album.id",
        id: firstId(safeGet(resp, "qobuz_id"), safeGet(resp, "id")),
      }),
      quality: getQualityId(bitDepth, samplingRate),
      container: samplingRate !== null && bitDepth !== null ? "FLAC" : "MP3",
      label: labelName(safeGet(resp, "label")),
      explicit: asBool(safeGet(resp, "parental_warning")),
      samplingRate,
      bitDepth,
    };

    return {
      info,
      album: asString(safeGet(resp, "title"), "Unknown Album"),
      albumartist: albumartist || "Unknown Artist",
      year: date !== null ? date.slice(0, 4) : "Unknown",
      genre: splitGenres(asString(safeGet(resp, "genre", "name"))),
      covers: coversFromQobuz(resp),
      tracktotal: asNumber(safeGet(resp, "tracks_count"), 1),
      disctotal,
      albumcomposer: asStringOrNull(safeGet(resp, "composer", "name")),
      copyright: asStringOrNull(safeGet(resp, "copyright")),
      date,
      description: asStringOrNull(safeGet(resp, "description")),
      booklets: parseQobuzBooklets(resp),
    };
  });

export const albumFromDeezer = (resp: Schema.Json): Effect.Effect<AlbumMetadata, ClientError> =>
  Effect.gen(function* () {
    const info: AlbumInfo = {
      id: yield* requiredId({ source: "deezer", field: "album.id", id: asId(safeGet(resp, "id")) }),
      quality: 2,
      container: "FLAC",
      label: asStringOrNull(safeGet(resp, "label")),
      explicit:
        asBool(safeGet(resp, "parental_warning")) || asBool(safeGet(resp, "explicit_lyrics")),
      samplingRate: 44.1,
      bitDepth: 16,
    };
    return {
      info,
      album: asString(safeGet(resp, "title"), "Unknown Album"),
      albumartist: asString(safeGet(resp, "artist", "name"), "Unknown Artist"),
      year: asString(safeGet(resp, "release_date")).slice(0, 4) || "Unknown",
      genre: asJsonArray(safeGet(resp, "genres", "data"))
        .map((genre) => asString(safeGet(genre, "name")))
        .filter((genre) => genre.length > 0),
      covers: coversFromDeezer(resp),
      tracktotal: asNumber(safeGet(resp, "track_total")) || asNumber(safeGet(resp, "nb_tracks"), 1),
      disctotal: Math.max(
        ...asJsonArray(safeGet(resp, "tracks", "data")).map((t) =>
          asNumber(safeGet(t, "disk_number"), 1),
        ),
        1,
      ),
      albumcomposer: null,
      copyright: null,
      date: asStringOrNull(safeGet(resp, "release_date")),
      description: null,
      booklets: [],
    };
  });

export const albumFromTidal = (
  resp: Schema.Json,
): Effect.Effect<AlbumMetadata | null, ClientError> => {
  if (!asBool(safeGet(resp, "allowStreaming"), false)) return Effect.succeed(null);
  const { quality, bitDepth } = tidalQuality(resp);
  const artists = asJsonArray(safeGet(resp, "artists"));
  return Effect.gen(function* () {
    const info: AlbumInfo = {
      id: yield* requiredId({ source: "tidal", field: "album.id", id: asId(safeGet(resp, "id")) }),
      quality,
      container: "MP4",
      label: null,
      explicit: asBool(safeGet(resp, "explicit")),
      samplingRate: tidalSamplingRate(resp),
      bitDepth,
    };
    return {
      info,
      album: asString(safeGet(resp, "title"), "Unknown Album"),
      albumartist:
        artists.map((artist) => asString(safeGet(artist, "name"))).join(", ") ||
        asString(safeGet(resp, "artist", "name"), "Unknown Artist"),
      year: asString(safeGet(resp, "releaseDate")).slice(0, 4) || "Unknown",
      genre: [],
      covers: coversFromTidal(resp),
      tracktotal: asNumber(safeGet(resp, "numberOfTracks"), 1),
      disctotal: asNumber(safeGet(resp, "numberOfVolumes"), 1),
      albumcomposer: null,
      copyright: asStringOrNull(safeGet(resp, "copyright")),
      date: asStringOrNull(safeGet(resp, "releaseDate")),
      description: asStringOrNull(safeGet(resp, "description")),
      booklets: [],
    };
  });
};

export const albumFromSoundcloud = (resp: Schema.Json): Effect.Effect<AlbumMetadata, ClientError> =>
  Effect.gen(function* () {
    const info: AlbumInfo = {
      id: yield* requiredId({
        source: "soundcloud",
        field: "album.id",
        id: asId(safeGet(resp, "id")),
      }),
      quality: 0,
      container: "MP3",
      label: asStringOrNull(safeGet(resp, "label_name")),
      explicit: asBool(safeGet(resp, "publisher_metadata", "explicit")),
      samplingRate: null,
      bitDepth: null,
    };
    return {
      info,
      album: asString(safeGet(resp, "publisher_metadata", "album_title"), "Unknown album"),
      albumartist:
        asStringOrNull(safeGet(resp, "publisher_metadata", "artist")) ??
        asString(safeGet(resp, "user", "username"), "Unknown"),
      year: asString(safeGet(resp, "created_at")).slice(0, 4) || "Unknown",
      genre: splitGenres(asString(safeGet(resp, "genre"))),
      covers: coversFromSoundcloud(resp),
      tracktotal: 1,
      disctotal: 1,
      albumcomposer: null,
      copyright: asStringOrNull(safeGet(resp, "publisher_metadata", "p_line")),
      date: asStringOrNull(safeGet(resp, "created_at")),
      description: asStringOrNull(safeGet(resp, "description")),
      booklets: [],
    };
  });

const requireAlbum = (
  source: Source,
  resp: Schema.Json,
): Effect.Effect<JsonRecord, ClientError> => {
  const album = asJsonObject(safeGet(resp, "album"));
  return album !== undefined
    ? Effect.succeed(album)
    : Effect.fail(new ClientError({ source, message: "missing album object in track response" }));
};

const albumFromTidalTrack = (resp: Schema.Json): Effect.Effect<AlbumMetadata, ClientError> =>
  Effect.gen(function* () {
    const albumResp = yield* requireAlbum("tidal", resp);
    const { quality, bitDepth } = tidalQuality(resp);
    const artists = asJsonArray(safeGet(resp, "artists"));
    const date = asStringOrNull(safeGet(resp, "streamStartDate"));
    const info: AlbumInfo = {
      id: yield* requiredId({
        source: "tidal",
        field: "album.id",
        id: asId(safeGet(albumResp, "id")),
      }),
      quality,
      container: "MP4",
      label: null,
      explicit: asBool(safeGet(resp, "explicit")),
      samplingRate: tidalSamplingRate(resp),
      bitDepth,
    };
    return {
      info,
      album: asString(safeGet(albumResp, "title"), "Unknown Album"),
      albumartist:
        artists.map((artist) => asString(safeGet(artist, "name"))).join(", ") ||
        asString(safeGet(resp, "artist", "name"), "Unknown Artist"),
      year: date !== null ? date.slice(0, 4) : "Unknown",
      genre: [],
      covers: coversFromTidal(albumResp),
      tracktotal: 1,
      disctotal: asNumber(safeGet(resp, "volumeNumber"), 1),
      albumcomposer: null,
      copyright: asStringOrNull(safeGet(resp, "copyright")),
      date,
      description: null,
      booklets: [],
    };
  });

export const albumFromTrackResp = (
  resp: Schema.Json,
  source: Source,
): Effect.Effect<AlbumMetadata, ClientError> => {
  switch (source) {
    case "qobuz":
      return Effect.flatMap(requireAlbum("qobuz", resp), albumFromQobuz);
    case "deezer":
      return Effect.flatMap(requireAlbum("deezer", resp), albumFromDeezer);
    case "tidal":
      return albumFromTidalTrack(resp);
    case "soundcloud":
      return albumFromSoundcloud(resp);
  }
};

export const trackFromQobuz = (album: AlbumMetadata, resp: Schema.Json): TrackMetadata | null => {
  const id = asId(safeGet(resp, "id"));
  if (id === null) return null;
  const streamable = asBool(safeGet(resp, "streamable"), false);
  if (!streamable) return null;
  let title = asString(safeGet(resp, "title")).trim();
  const version = asStringOrNull(safeGet(resp, "version"));
  const work = asStringOrNull(safeGet(resp, "work"));
  if (version !== null && !title.includes(version)) title = `${title} (${version})`;
  if (work !== null && !title.includes(work)) title = `${work}: ${title}`;

  const info: TrackInfo = {
    id,
    quality: album.info.quality,
    bitDepth: asNumberOrNull(safeGet(resp, "maximum_bit_depth")),
    explicit: false,
    samplingRate: asNumberOrNull(safeGet(resp, "maximum_sampling_rate")),
    work,
  };
  return {
    info,
    title,
    album,
    artist: asString(safeGet(resp, "performer", "name"), "Unknown"),
    tracknumber: asNumber(safeGet(resp, "track_number"), 1),
    discnumber: asNumber(safeGet(resp, "media_number"), 1),
    composer: asStringOrNull(safeGet(resp, "composer", "name")),
    isrc: asStringOrNull(safeGet(resp, "isrc")),
    lyrics: null,
  };
};

export const trackFromDeezer = (album: AlbumMetadata, resp: Schema.Json): TrackMetadata | null => {
  const id = asId(safeGet(resp, "id"));
  if (id === null) return null;
  const info: TrackInfo = {
    id,
    quality: album.info.quality,
    bitDepth: 16,
    explicit: asBool(safeGet(resp, "explicit_lyrics")),
    samplingRate: 44.1,
    work: null,
  };
  return {
    info,
    title: asString(safeGet(resp, "title")),
    album,
    artist: asString(safeGet(resp, "artist", "name"), "Unknown"),
    tracknumber: asNumber(safeGet(resp, "track_position"), 1),
    discnumber: asNumber(safeGet(resp, "disk_number"), 1),
    composer: null,
    isrc: asStringOrNull(safeGet(resp, "isrc")),
    lyrics: null,
  };
};

export const trackFromTidal = (album: AlbumMetadata, resp: Schema.Json): TrackMetadata | null => {
  if (!asBool(safeGet(resp, "allowStreaming"), false)) return null;
  const id = asId(safeGet(resp, "id"));
  if (id === null) return null;
  const { quality, bitDepth } = tidalQuality(resp);
  const version = asStringOrNull(safeGet(resp, "version"));
  const baseTitle = asString(safeGet(resp, "title")).trim();
  const artists = asJsonArray(safeGet(resp, "artists"));
  const info: TrackInfo = {
    id,
    quality,
    bitDepth,
    explicit: asBool(safeGet(resp, "explicit")),
    samplingRate: tidalSamplingRate(resp),
    work: asStringOrNull(safeGet(resp, "work")),
  };
  return {
    info,
    title: version !== null && version.length > 0 ? `${baseTitle} (${version})` : baseTitle,
    album,
    artist:
      artists.length > 0
        ? artists.map((artist) => asString(safeGet(artist, "name"))).join(", ")
        : asString(safeGet(resp, "artist", "name"), "Unknown"),
    tracknumber: asNumber(safeGet(resp, "trackNumber"), 1),
    discnumber: asNumber(safeGet(resp, "volumeNumber"), 1),
    composer: asStringOrNull(safeGet(resp, "composer", "name")),
    isrc: asStringOrNull(safeGet(resp, "isrc")),
    lyrics: null,
  };
};

export const trackFromSoundcloud = (
  album: AlbumMetadata,
  resp: Schema.Json,
): TrackMetadata | null => {
  const id = asId(safeGet(resp, "id"));
  if (id === null) return null;
  const info: TrackInfo = {
    id,
    quality: 0,
    bitDepth: null,
    explicit: false,
    samplingRate: null,
    work: null,
  };
  return {
    info,
    title: asString(safeGet(resp, "title")),
    album,
    artist: asString(safeGet(resp, "user", "username"), "Unknown"),
    tracknumber: 1,
    discnumber: 0,
    composer: null,
    isrc: asStringOrNull(safeGet(resp, "publisher_metadata", "isrc")),
    lyrics: null,
  };
};

export const trackFromResp = (input: {
  readonly album: AlbumMetadata;
  readonly source: Source;
  readonly resp: Schema.Json;
}): TrackMetadata | null => {
  const album = input.album;
  const resp = input.resp;
  switch (input.source) {
    case "qobuz":
      return trackFromQobuz(album, resp);
    case "deezer":
      return trackFromDeezer(album, resp);
    case "tidal":
      return trackFromTidal(album, resp);
    case "soundcloud":
      return trackFromSoundcloud(album, resp);
  }
};

export const albumTrackIds = (source: Source, resp: Schema.Json): ReadonlyArray<string> => {
  const tracks =
    source === "qobuz"
      ? safeGet(resp, "tracks", "items")
      : source === "deezer"
        ? safeGet(resp, "tracks", "data")
        : source === "tidal"
          ? (safeGet(resp, "tracks", "items") ?? safeGet(resp, "items"))
          : [];
  if (!Array.isArray(tracks)) return [];
  return idsFrom(tracks);
};

export const playlistFromResp = (input: {
  readonly source: Source;
  readonly id: string;
  readonly resp: Schema.Json;
}): PlaylistMetadata => {
  const source = input.source;
  const resp = input.resp;
  const rawTracks =
    source === "deezer"
      ? safeGet(resp, "tracks", "data")
      : (safeGet(resp, "tracks", "items") ?? safeGet(resp, "tracks") ?? safeGet(resp, "items"));
  const tracks = Array.isArray(rawTracks) ? rawTracks : [];
  const playable =
    source === "qobuz"
      ? tracks.filter((track) => asBool(safeGet(track, "streamable"), false))
      : tracks;
  const trackIds = idsFrom(playable);
  return {
    id: input.id,
    name: asString(safeGet(resp, "title") ?? safeGet(resp, "name"), "Unknown Playlist"),
    description: asStringOrNull(safeGet(resp, "description")),
    trackIds,
    coverUrl:
      source === "soundcloud"
        ? asString(safeGet(resp, "artwork_url")) || null
        : source === "deezer"
          ? asString(safeGet(resp, "picture_xl")) || null
          : source === "tidal"
            ? (coversFromTidal(resp)[0]?.url ?? null)
            : asString(safeGet(resp, "image", "large")) || null,
  };
};

export const searchResultsFromPages = (input: {
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly pages: ReadonlyArray<JsonInput>;
}): ReadonlyArray<SearchResultItem> => {
  const source = input.source;
  const mediaType = input.mediaType;
  const items = input.pages.flatMap((page) => {
    const direct = safeGet(page, "items") ?? safeGet(page, "results") ?? safeGet(page, "data");
    if (Array.isArray(direct)) return direct;
    const nestedKey = `${mediaType}s`;
    const nested = asJsonObject(safeGet(page, nestedKey));
    if (nested !== undefined) {
      const nestedItems = nested["items"];
      if (Array.isArray(nestedItems)) return nestedItems;
    }
    const collection = safeGet(page, "collection");
    if (Array.isArray(collection)) return collection;
    return Array.isArray(page) ? page : [];
  });
  return items.flatMap((item): ReadonlyArray<SearchResultItem> => {
    const id = asId(safeGet(item, "id"));
    if (id === null) return [];
    return [
      {
        id,
        mediaType,
        title: asString(safeGet(item, "title") ?? safeGet(item, "name"), "Unknown"),
        artist: asStringOrNull(
          safeGet(item, "artist", "name") ??
            safeGet(item, "user", "username") ??
            safeGet(item, "owner", "name"),
        ),
        imageUrl:
          source === "tidal"
            ? (coversFromTidal(item)[0]?.url ?? null)
            : source === "deezer"
              ? asString(safeGet(item, "cover_xl") ?? safeGet(item, "picture_xl")) || null
              : source === "soundcloud"
                ? asString(safeGet(item, "artwork_url")) || null
                : asString(safeGet(item, "image", "large")) || null,
      },
    ];
  });
};
