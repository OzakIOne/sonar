import { Schema } from "effect";

const Timestamp = Schema.String;

const ArtistRef = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  role: Schema.optional(Schema.NullOr(Schema.String)),
});

export const Track = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  albumId: Schema.String,
  albumTitle: Schema.String,
  coverId: Schema.NullOr(Schema.String),
  artists: Schema.mutable(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        name: Schema.String,
        role: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
  trackNo: Schema.NullOr(Schema.Number),
  discNo: Schema.NullOr(Schema.Number),
  durationMs: Schema.Number,
  addedAt: Schema.String,
  releaseDate: Schema.NullOr(Schema.String),
  isrc: Schema.NullOr(Schema.String),
  mbid: Schema.NullOr(Schema.String),
  path: Schema.String,
  format: Schema.Literals(["flac", "m4a", "mp3", "opus", "ogg", "wav"]),
  bitRate: Schema.NullOr(Schema.Number),
  sampleRate: Schema.NullOr(Schema.Number),
  channels: Schema.NullOr(Schema.Number),
  sizeBytes: Schema.Number,
  explicit: Schema.Boolean,
  playCount: Schema.Number,
  lastPlayedAt: Schema.NullOr(Schema.String),
  tags: Schema.mutable(
    Schema.Array(
      Schema.Struct({
        tag: Schema.Struct({
          id: Schema.String,
          facet: Schema.Literals([
            "genre",
            "mood",
            "contexte",
            "energie",
            "langue",
            "epoque",
            "version",
            "bpm",
            "custom",
          ]),
          slug: Schema.String,
          name: Schema.String,
          color: Schema.NullOr(Schema.String),
          hidden: Schema.Boolean,
          valueType: Schema.Literals(["enum", "number", "date", "text"]),
          parents: Schema.mutable(Schema.Array(Schema.String)),
          aliases: Schema.mutable(Schema.Array(Schema.String)),
          createdAt: Schema.String,
        }),
        value: Schema.NullOr(Schema.Union([Schema.String, Schema.Number])),
        source: Schema.Literals(["manual", "auto", "import"]),
        inherited: Schema.Boolean,
        via: Schema.NullOr(
          Schema.Struct({ type: Schema.Literals(["track", "album", "artist"]), id: Schema.String }),
        ),
      }),
    ),
  ),
  version: Schema.optionalKey(
    Schema.NullOr(
      Schema.Literals([
        "original",
        "remix",
        "live",
        "edit",
        "sped-up",
        "slowed",
        "instrumental",
        "acapella",
        "extended",
      ]),
    ),
  ),
});

export const Album = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  sortTitle: Schema.optionalKey(Schema.String),
  year: Schema.NullOr(Schema.Number),
  releaseDate: Schema.optionalKey(Schema.NullOr(Schema.String)),
  releaseType: Schema.optionalKey(Schema.String),
  mbid: Schema.optionalKey(Schema.NullOr(Schema.String)),
  coverId: Schema.NullOr(Schema.String),
  trackCount: Schema.optionalKey(Schema.Number),
  durationMs: Schema.optionalKey(Schema.Number),
  addedAt: Schema.optionalKey(Timestamp),
  artists: Schema.Array(ArtistRef),
});

export const Artist = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  sortName: Schema.optionalKey(Schema.String),
  mbid: Schema.optionalKey(Schema.NullOr(Schema.String)),
  imageId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  trackCount: Schema.optionalKey(Schema.Number),
  albumCount: Schema.optionalKey(Schema.Number),
  addedAt: Schema.optionalKey(Timestamp),
});

const FacetName = Schema.Literals([
  "genre",
  "mood",
  "contexte",
  "energie",
  "langue",
  "epoque",
  "version",
  "bpm",
  "custom",
]);

export const Tag = Schema.Struct({
  id: Schema.String,
  facet: FacetName,
  slug: Schema.String,
  name: Schema.String,
  color: Schema.NullOr(Schema.String),
  hidden: Schema.optionalKey(Schema.Boolean),
  valueType: Schema.optionalKey(Schema.String),
  parents: Schema.optionalKey(Schema.Array(Schema.String)),
  aliases: Schema.optionalKey(Schema.Array(Schema.String)),
  createdAt: Schema.optionalKey(Timestamp),
});

export const Playlist = Schema.Struct({
  id: Schema.String,
  ownerId: Schema.optionalKey(Schema.String),
  name: Schema.String,
  description: Schema.optionalKey(Schema.NullOr(Schema.String)),
  mode: Schema.String,
  rule: Schema.optionalKey(Schema.NullOr(Schema.String)),
  frozen: Schema.optionalKey(Schema.Boolean),
  coverId: Schema.optionalKey(Schema.NullOr(Schema.String)),
  itemCount: Schema.optionalKey(Schema.Number),
  durationMs: Schema.optionalKey(Schema.Number),
  createdAt: Schema.optionalKey(Timestamp),
  updatedAt: Schema.optionalKey(Timestamp),
  sortHint: Schema.optionalKey(Schema.String),
});

const List = <Item extends Schema.Top>(item: Item) =>
  Schema.Struct({
    items: Schema.Array(item),
    total: Schema.optionalKey(Schema.Number),
    limit: Schema.optionalKey(Schema.Number),
    offset: Schema.optionalKey(Schema.Number),
  });

export const TrackList = List(Track);
export const AlbumList = List(Album);
export const ArtistList = List(Artist);
export const TagList = List(Tag);
export const PlaylistList = List(Playlist);

export const Play = Schema.Struct({
  id: Schema.String,
  userId: Schema.optionalKey(Schema.String),
  trackId: Schema.String,
  playedAt: Timestamp,
  durationPlayedMs: Schema.optionalKey(Schema.Number),
  source: Schema.optionalKey(Schema.String),
  scrobbled: Schema.optionalKey(Schema.Boolean),
});

export const PlayList = List(Play);

export const LibraryStats = Schema.Struct({
  tracks: Schema.optionalKey(Schema.Number),
  albums: Schema.optionalKey(Schema.Number),
  artists: Schema.optionalKey(Schema.Number),
  tags: Schema.optionalKey(Schema.Number),
  playlists: Schema.optionalKey(Schema.Number),
  totalBytes: Schema.optionalKey(Schema.Number),
  totalDurationMs: Schema.optionalKey(Schema.Number),
  lastScanAt: Schema.optionalKey(Schema.NullOr(Timestamp)),
});

export const ScrobblingStatus = Schema.Struct({
  enabled: Schema.optionalKey(Schema.Boolean),
  lastfmConnected: Schema.Boolean,
  lastfmUsername: Schema.optionalKey(Schema.NullOr(Schema.String)),
  listenbrainzConnected: Schema.Boolean,
  listenbrainzUsername: Schema.optionalKey(Schema.NullOr(Schema.String)),
  pendingScrobbles: Schema.optionalKey(Schema.Number),
  lastDeliveredAt: Schema.optionalKey(Schema.NullOr(Timestamp)),
});

export const AuthStatus = Schema.Struct({
  setupRequired: Schema.Boolean,
  authenticated: Schema.Boolean,
  user: Schema.optionalKey(Schema.NullOr(Schema.Any)),
});

export const LastfmStart = Schema.Struct({ url: Schema.String });

export const ImportReport = Schema.Struct({
  id: Schema.String,
  source: Schema.String,
  status: Schema.String,
  stats: Schema.Struct({
    playlists: Schema.Number,
    tracks: Schema.Number,
    resolved: Schema.Number,
    skipped: Schema.Number,
  }),
  reportId: Schema.optionalKey(Schema.String),
  unresolved: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        title: Schema.String,
        artist: Schema.String,
        album: Schema.NullOr(Schema.String),
        reason: Schema.String,
      }),
    ),
  ),
});

export const ImportList = List(ImportReport);

export const ImportAccepted = Schema.Struct({
  importId: Schema.String,
  jobId: Schema.optionalKey(Schema.String),
});

export const PluginInfo = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  description: Schema.String,
  enabled: Schema.Boolean,
  actions: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      description: Schema.String,
    }),
  ),
});

export const PluginList = List(PluginInfo);

export const PluginActionResult = Schema.Struct({
  ok: Schema.Boolean,
  result: Schema.optionalKey(Schema.Unknown),
});

export const ListeningSummary = Schema.Struct({
  plays: Schema.Number,
  lastTitle: Schema.NullOr(Schema.String),
  updatedAt: Schema.NullOr(Schema.String),
});
