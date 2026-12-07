import type {
  AlbumInfo,
  AlbumMetadata,
  CoverEntry,
  PlaylistMetadata,
  SearchResultItem,
  Source,
  TrackInfo,
  TrackMetadata,
  MediaType,
} from "./types.ts";

const TIDAL_COVER_URL = "https://resources.tidal.com/images/{uuid}/{width}x{height}.jpg";

const isIndexable = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const unknownArray = (value: unknown): ReadonlyArray<unknown> =>
  Array.isArray(value) ? value : [];

const safeGet = (obj: unknown, ...keys: ReadonlyArray<string>): unknown => {
  let current: unknown = obj;
  for (const key of keys) {
    if (!isIndexable(current)) return undefined;
    current = current[key];
  }
  return current;
};

const asString = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : fallback;

const asId = (value: unknown): string =>
  typeof value === "number" ? String(value) : asString(value);

const asNumber = (value: unknown, fallback = 0): number =>
  typeof value === "number" ? value : fallback;

const asBool = (value: unknown, fallback = false): boolean =>
  typeof value === "boolean" ? value : fallback;

const asStringOrNull = (value: unknown): string | null =>
  typeof value === "string" ? value : null;

const asNumberOrNull = (value: unknown): number | null =>
  typeof value === "number" ? value : null;

const getQualityId = (bitDepth: number | null, samplingRate: number | null): number => {
  if (bitDepth === null || samplingRate === null) return 1;
  if (bitDepth === 16) return 2;
  if (bitDepth === 24) return samplingRate <= 96 ? 3 : 4;
  return 1;
};

const TIDAL_QUALITY: Record<string, number> = { LOW: 0, HIGH: 1, LOSSLESS: 2, HI_RES: 3 };

interface TidalQuality {
  readonly quality: number;
  readonly bitDepth: number | null;
  readonly samplingRate: number | null;
}

const tidalQuality = (resp: unknown): TidalQuality => {
  const quality = TIDAL_QUALITY[asString(safeGet(resp, "audioQuality"))] ?? 0;
  if (quality < 2) return { quality, bitDepth: null, samplingRate: null };
  return { quality, bitDepth: quality === 3 ? 24 : 16, samplingRate: 44.1 };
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

const isBooklet = (value: unknown): value is Record<string, unknown> =>
  isIndexable(value) && value["type"] === "booklet" && typeof value["url"] === "string";

const parseQobuzBooklets = (resp: unknown): ReadonlyArray<{ url: string; name: string }> =>
  unknownArray(safeGet(resp, "goodies"))
    .filter(isBooklet)
    .map((goody) => ({
      url: asString(goody["url"]),
      name: asString(goody["name"] ?? goody["title"], "booklet.pdf"),
    }));

export const coversFromQobuz = (resp: unknown): ReadonlyArray<CoverEntry> => {
  const img = safeGet(resp, "image");
  if (!isIndexable(img)) return [];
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

export const coversFromDeezer = (resp: unknown): ReadonlyArray<CoverEntry> => [
  { size: "original", url: asString(safeGet(resp, "cover_xl")) || null, path: null },
  { size: "large", url: asString(safeGet(resp, "cover_big")) || null, path: null },
  { size: "small", url: asString(safeGet(resp, "cover_medium")) || null, path: null },
  { size: "thumbnail", url: asString(safeGet(resp, "cover_small")) || null, path: null },
];

export const coversFromTidal = (resp: unknown): ReadonlyArray<CoverEntry> => {
  const uuid = asString(safeGet(resp, "cover"));
  if (!uuid) return [];
  const cleanUuid = uuid.replaceAll("-", "/");
  return ([160, 320, 640, 1280] as const).map((dim, i) => ({
    size: (["thumbnail", "small", "large", "original"] as const)[i]!,
    url: TIDAL_COVER_URL.replace("{uuid}", cleanUuid)
      .replaceAll("{width}", String(dim))
      .replaceAll("{height}", String(dim)),
    path: null,
  }));
};

export const coversFromSoundcloud = (resp: unknown): ReadonlyArray<CoverEntry> => {
  const artworkUrl =
    asString(safeGet(resp, "artwork_url")) || asString(safeGet(resp, "user", "avatar_url"));
  const url = artworkUrl ? artworkUrl.replace("large", "t500x500") : null;
  return url ? [{ size: "large", url, path: null }] : [];
};

export const albumFromQobuz = (resp: unknown): AlbumMetadata => {
  const tracks = unknownArray(safeGet(resp, "tracks", "items"));
  const disctotal =
    tracks.length > 0 ? Math.max(...tracks.map((t) => asNumber(safeGet(t, "media_number"), 1))) : 1;
  const date =
    asStringOrNull(safeGet(resp, "release_date_original")) ??
    asStringOrNull(safeGet(resp, "release_date"));
  const bitDepth = asNumberOrNull(safeGet(resp, "maximum_bit_depth"));
  const samplingRate = asNumberOrNull(safeGet(resp, "maximum_sampling_rate"));
  const artists = unknownArray(safeGet(resp, "artists"));
  const albumartist =
    artists.length > 0
      ? artists.map((a) => asString(safeGet(a, "name"))).join(", ")
      : asString(safeGet(resp, "artist", "name"));

  const info: AlbumInfo = {
    id: asId(safeGet(resp, "qobuz_id") ?? safeGet(resp, "id")),
    quality: getQualityId(bitDepth, samplingRate),
    container: samplingRate !== null && bitDepth !== null ? "FLAC" : "MP3",
    label: asStringOrNull(
      typeof safeGet(resp, "label") === "object" && safeGet(resp, "label") !== null
        ? safeGet(resp, "label", "name")
        : safeGet(resp, "label"),
    ),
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
};

export const albumFromDeezer = (resp: unknown): AlbumMetadata => {
  const info: AlbumInfo = {
    id: asString(safeGet(resp, "id")),
    quality: 2,
    container: "FLAC",
    label: asStringOrNull(safeGet(resp, "label")),
    explicit: asBool(safeGet(resp, "parental_warning")) || asBool(safeGet(resp, "explicit_lyrics")),
    samplingRate: 44.1,
    bitDepth: 16,
  };
  return {
    info,
    album: asString(safeGet(resp, "title"), "Unknown Album"),
    albumartist: asString(safeGet(resp, "artist", "name"), "Unknown Artist"),
    year: asString(safeGet(resp, "release_date")).slice(0, 4) || "Unknown",
    genre: unknownArray(safeGet(resp, "genres", "data"))
      .map((genre) => asString(safeGet(genre, "name")))
      .filter((genre) => genre.length > 0),
    covers: coversFromDeezer(resp),
    tracktotal: asNumber(safeGet(resp, "track_total")) || asNumber(safeGet(resp, "nb_tracks"), 1),
    disctotal: Math.max(
      ...unknownArray(safeGet(resp, "tracks", "data")).map((t) =>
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
};

export const albumFromTidal = (resp: unknown): AlbumMetadata | null => {
  if (!asBool(safeGet(resp, "allowStreaming"), false)) return null;
  const { quality, bitDepth, samplingRate } = tidalQuality(resp);
  const artists = unknownArray(safeGet(resp, "artists"));
  const info: AlbumInfo = {
    id: asString(safeGet(resp, "id")),
    quality,
    container: "MP4",
    label: null,
    explicit: asBool(safeGet(resp, "explicit")),
    samplingRate,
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
};

export const albumFromSoundcloud = (resp: unknown): AlbumMetadata => {
  const info: AlbumInfo = {
    id: asString(safeGet(resp, "id")),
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
};

const albumFromTidalTrack = (resp: unknown): AlbumMetadata => {
  const albumResp = safeGet(resp, "album");
  const { quality, bitDepth, samplingRate } = tidalQuality(resp);
  const artists = unknownArray(safeGet(resp, "artists"));
  const date = asStringOrNull(safeGet(resp, "streamStartDate"));
  const info: AlbumInfo = {
    id: asString(safeGet(resp, "id")),
    quality,
    container: "MP4",
    label: null,
    explicit: asBool(safeGet(resp, "explicit")),
    samplingRate,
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
};

export const albumFromTrackResp = (resp: unknown, source: Source): AlbumMetadata => {
  if (source === "qobuz") {
    const albumResp = safeGet(resp, "album");
    return albumResp !== undefined && typeof albumResp === "object"
      ? albumFromQobuz(albumResp)
      : albumFromQobuz(resp);
  }
  if (source === "deezer") {
    const albumResp = safeGet(resp, "album");
    return albumResp !== undefined && typeof albumResp === "object"
      ? albumFromDeezer(albumResp)
      : albumFromDeezer(resp);
  }
  if (source === "tidal") {
    return albumFromTidalTrack(resp);
  }
  return albumFromSoundcloud(resp);
};

export const trackFromQobuz = (album: AlbumMetadata, resp: unknown): TrackMetadata | null => {
  const streamable = asBool(safeGet(resp, "streamable"), false);
  if (!streamable) return null;
  let title = asString(safeGet(resp, "title")).trim();
  const version = asStringOrNull(safeGet(resp, "version"));
  const work = asStringOrNull(safeGet(resp, "work"));
  if (version !== null && !title.includes(version)) title = `${title} (${version})`;
  if (work !== null && !title.includes(work)) title = `${work}: ${title}`;

  const info: TrackInfo = {
    id: asString(safeGet(resp, "id")),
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

export const trackFromDeezer = (album: AlbumMetadata, resp: unknown): TrackMetadata | null => {
  const info: TrackInfo = {
    id: asString(safeGet(resp, "id")),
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

export const trackFromTidal = (album: AlbumMetadata, resp: unknown): TrackMetadata | null => {
  if (!asBool(safeGet(resp, "allowStreaming"), false)) return null;
  const { quality, bitDepth, samplingRate } = tidalQuality(resp);
  const version = asStringOrNull(safeGet(resp, "version"));
  const baseTitle = asString(safeGet(resp, "title")).trim();
  const artists = unknownArray(safeGet(resp, "artists"));
  const info: TrackInfo = {
    id: asString(safeGet(resp, "id")),
    quality,
    bitDepth,
    explicit: asBool(safeGet(resp, "explicit")),
    samplingRate,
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

export const trackFromSoundcloud = (album: AlbumMetadata, resp: unknown): TrackMetadata | null => {
  const info: TrackInfo = {
    id: asString(safeGet(resp, "id")),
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

export const trackFromResp = (
  album: AlbumMetadata,
  source: Source,
  resp: unknown,
): TrackMetadata | null => {
  switch (source) {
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

export const albumTrackIds = (source: Source, resp: unknown): ReadonlyArray<string> => {
  const tracks =
    source === "qobuz"
      ? safeGet(resp, "tracks", "items")
      : source === "deezer"
        ? safeGet(resp, "tracks", "data")
        : source === "tidal"
          ? (safeGet(resp, "tracks", "items") ?? safeGet(resp, "items"))
          : [];
  if (!Array.isArray(tracks)) return [];
  return tracks.map((t) => asString(safeGet(t, "id"))).filter((id) => id.length > 0);
};

export const playlistFromResp = (source: Source, id: string, resp: unknown): PlaylistMetadata => {
  const rawTracks =
    source === "deezer"
      ? safeGet(resp, "tracks", "data")
      : (safeGet(resp, "tracks", "items") ?? safeGet(resp, "tracks") ?? safeGet(resp, "items"));
  const tracks = Array.isArray(rawTracks) ? rawTracks : [];
  const playable =
    source === "qobuz"
      ? tracks.filter((track) => asBool(safeGet(track, "streamable"), false))
      : tracks;
  const trackIds = playable
    .map((track) => asString(safeGet(track, "id")))
    .filter((trackId) => trackId.length > 0);
  return {
    id,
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

export const searchResultsFromPages = (
  source: Source,
  mediaType: MediaType,
  pages: ReadonlyArray<unknown>,
): ReadonlyArray<SearchResultItem> => {
  const items = pages.flatMap((page) => {
    const direct = safeGet(page, "items") ?? safeGet(page, "results") ?? safeGet(page, "data");
    if (Array.isArray(direct)) return direct;
    const nestedKey = `${mediaType}s`;
    const nested = safeGet(page, nestedKey);
    if (isIndexable(nested)) {
      const nestedItems = nested["items"];
      if (Array.isArray(nestedItems)) return nestedItems;
    }
    const collection = safeGet(page, "collection");
    if (Array.isArray(collection)) return collection;
    return Array.isArray(page) ? page : [];
  });
  return items.map((item) => ({
    id: asString(safeGet(item, "id")),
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
  }));
};
