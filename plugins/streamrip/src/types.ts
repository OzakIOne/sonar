import { Schema } from "effect";

export const Source = Schema.Literals(["qobuz", "tidal", "deezer", "soundcloud"]);
export type Source = typeof Source.Type;

export const MediaType = Schema.Literals(["track", "album", "playlist", "artist", "label"]);
export type MediaType = typeof MediaType.Type;

export const maxQuality = 4;

export const Quality = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: maxQuality }));
export type Quality = typeof Quality.Type;

export const Codec = Schema.Literals(["flac", "alac", "opus", "mp3", "vorbis", "aac"]);
export type Codec = typeof Codec.Type;

export const CoverSize = Schema.Literals(["thumbnail", "small", "large", "original"]);
export type CoverSize = typeof CoverSize.Type;

export const defaultSearchLimit = 100;

export const QobuzCredentials = Schema.Struct({
  useAuthToken: Schema.Boolean,
  emailOrUserId: Schema.String,
  passwordOrToken: Schema.String,
  appId: Schema.String,
  secrets: Schema.Array(Schema.String),
  quality: Schema.optional(Quality),
  downloadBooklets: Schema.optional(Schema.Boolean),
});

export const TidalCredentials = Schema.Struct({
  userId: Schema.String,
  countryCode: Schema.String,
  accessToken: Schema.String,
  refreshToken: Schema.String,
  tokenExpiry: Schema.String,
  quality: Schema.optional(Quality),
  downloadVideos: Schema.optional(Schema.Boolean),
});

export const DeezerCredentials = Schema.Struct({
  arl: Schema.String,
  quality: Schema.optional(Quality),
  useDeezloader: Schema.Boolean,
});

export const SoundcloudCredentials = Schema.Struct({
  clientId: Schema.String,
  appVersion: Schema.String,
  quality: Schema.optional(Quality),
});

export const defaultQobuzCredentials: typeof QobuzCredentials.Type = {
  useAuthToken: false,
  emailOrUserId: "",
  passwordOrToken: "",
  appId: "",
  secrets: [],
  quality: 3,
  downloadBooklets: true,
};

export const defaultTidalCredentials: typeof TidalCredentials.Type = {
  userId: "",
  countryCode: "US",
  accessToken: "",
  refreshToken: "",
  tokenExpiry: "0",
  quality: 3,
};

export const defaultDeezerCredentials: typeof DeezerCredentials.Type = {
  arl: "",
  useDeezloader: false,
  quality: 2,
};

export const defaultSoundcloudCredentials: typeof SoundcloudCredentials.Type = {
  clientId: "",
  appVersion: "",
  quality: 0,
};

export const StreamripConfig = Schema.Struct({
  downloadsFolder: Schema.String,
  sourceSubdirectories: Schema.Boolean,
  discSubdirectories: Schema.Boolean,
  concurrency: Schema.Boolean,
  maxConnections: Schema.Int,
  requestsPerMinute: Schema.Int,
  verifySsl: Schema.Boolean,
  lowerQualityIfNotAvailable: Schema.Boolean,
  qobuz: Schema.optional(QobuzCredentials),
  tidal: Schema.optional(TidalCredentials),
  deezer: Schema.optional(DeezerCredentials),
  soundcloud: Schema.optional(SoundcloudCredentials),
  defaultQuality: Quality,
  conversion: Schema.Struct({
    enabled: Schema.Boolean,
    codec: Codec,
    samplingRate: Schema.Int,
    bitDepth: Schema.Literals([16, 24]),
  }),
  artwork: Schema.Struct({
    embed: Schema.Boolean,
    embedSize: CoverSize,
    embedMaxWidth: Schema.Int,
    saveArtwork: Schema.Boolean,
    savedMaxWidth: Schema.Int,
  }),
  metadata: Schema.Struct({
    setPlaylistToAlbum: Schema.Boolean,
    renumberPlaylistTracks: Schema.Boolean,
    exclude: Schema.Array(Schema.String),
  }),
  filters: Schema.Struct({
    extras: Schema.Boolean,
    repeats: Schema.Boolean,
    nonAlbums: Schema.Boolean,
    features: Schema.Boolean,
    nonStudioAlbums: Schema.Boolean,
    nonRemaster: Schema.Boolean,
  }),
  filepaths: Schema.Struct({
    addSinglesToFolder: Schema.Boolean,
    folderFormat: Schema.String,
    trackFormat: Schema.String,
    restrictCharacters: Schema.Boolean,
    truncateTo: Schema.Int,
  }),
  database: Schema.Struct({
    downloadsEnabled: Schema.Boolean,
    failedDownloadsEnabled: Schema.Boolean,
    path: Schema.String,
  }),
  lastfm: Schema.Struct({
    source: Schema.Union([Source, Schema.Literal("")]),
    fallbackSource: Schema.Union([Source, Schema.Literal("")]),
  }),
});

export type StreamripConfig = typeof StreamripConfig.Type;

export const defaultConfig = (downloadsFolder: string): StreamripConfig => ({
  downloadsFolder,
  sourceSubdirectories: false,
  discSubdirectories: true,
  concurrency: true,
  maxConnections: 6,
  requestsPerMinute: 60,
  verifySsl: true,
  lowerQualityIfNotAvailable: true,
  qobuz: { ...defaultQobuzCredentials },
  tidal: { ...defaultTidalCredentials },
  deezer: { ...defaultDeezerCredentials },
  soundcloud: { ...defaultSoundcloudCredentials },
  defaultQuality: 2,
  conversion: {
    enabled: false,
    codec: "alac",
    samplingRate: 48000,
    bitDepth: 24,
  },
  artwork: {
    embed: true,
    embedSize: "large",
    embedMaxWidth: -1,
    saveArtwork: true,
    savedMaxWidth: -1,
  },
  metadata: {
    setPlaylistToAlbum: true,
    renumberPlaylistTracks: true,
    exclude: [],
  },
  filters: {
    extras: false,
    repeats: false,
    nonAlbums: false,
    features: false,
    nonStudioAlbums: false,
    nonRemaster: false,
  },
  filepaths: {
    addSinglesToFolder: false,
    folderFormat:
      "{albumartist} - {title} ({year}) [{container}] [{bit_depth}B-{sampling_rate}kHz]",
    trackFormat: "{tracknumber:02}. {artist} - {title}{explicit}",
    restrictCharacters: false,
    truncateTo: 120,
  },
  database: {
    downloadsEnabled: true,
    failedDownloadsEnabled: true,
    path: "",
  },
  lastfm: {
    source: "",
    fallbackSource: "",
  },
});

export interface TrackInfo {
  readonly id: string;
  readonly quality: number;
  readonly bitDepth: number | null;
  readonly explicit: boolean;
  readonly samplingRate: number | null;
  readonly work: string | null;
}

export interface AlbumInfo {
  readonly id: string;
  readonly quality: number;
  readonly container: string;
  readonly label: string | null;
  readonly explicit: boolean;
  readonly samplingRate: number | null;
  readonly bitDepth: number | null;
}

export interface CoverEntry {
  readonly size: CoverSize;
  readonly url: string | null;
  readonly path: string | null;
}

export interface AlbumMetadata {
  readonly info: AlbumInfo;
  readonly album: string;
  readonly albumartist: string;
  readonly year: string;
  readonly genre: ReadonlyArray<string>;
  readonly covers: ReadonlyArray<CoverEntry>;
  readonly tracktotal: number;
  readonly disctotal: number;
  readonly albumcomposer: string | null;
  readonly copyright: string | null;
  readonly date: string | null;
  readonly description: string | null;
  readonly booklets: ReadonlyArray<{ url: string; name: string }>;
}

export interface TrackMetadata {
  readonly info: TrackInfo;
  readonly title: string;
  readonly album: AlbumMetadata;
  readonly artist: string;
  readonly tracknumber: number;
  readonly discnumber: number;
  readonly composer: string | null;
  readonly isrc: string | null;
  readonly lyrics: string | null;
}

export interface PlaylistMetadata {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly trackIds: ReadonlyArray<string>;
  readonly coverUrl: string | null;
}

export interface SearchResultItem {
  readonly id: string;
  readonly mediaType: MediaType;
  readonly title: string;
  readonly artist: string | null;
  readonly imageUrl: string | null;
  readonly source?: Source;
}

export type DownloadStatus =
  | "pending"
  | "downloading"
  | "converting"
  | "tagging"
  | "done"
  | "failed"
  | "skipped";

export interface DownloadResult {
  readonly url: string;
  readonly source: Source;
  readonly mediaType: MediaType;
  readonly id: string;
  readonly status: DownloadStatus;
  readonly files: ReadonlyArray<string>;
  readonly error: string | null;
}
