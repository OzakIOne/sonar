import type { AlbumInfo, AlbumMetadata, TrackInfo, TrackMetadata } from "./types.ts";

type AlbumOverrides = Partial<Omit<AlbumMetadata, "info">> & {
  readonly info?: Partial<AlbumInfo>;
};

type TrackOverrides = Partial<Omit<TrackMetadata, "info" | "album">> & {
  readonly info?: Partial<TrackInfo>;
  readonly album?: AlbumOverrides;
};

const ALBUM_INFO: AlbumInfo = {
  id: "album-1",
  quality: 2,
  container: "FLAC",
  label: "Blue Note",
  explicit: false,
  samplingRate: 44100,
  bitDepth: 16,
};

const TRACK_INFO: TrackInfo = {
  id: "track-1",
  quality: 2,
  bitDepth: 16,
  explicit: false,
  samplingRate: 44100,
  work: null,
};

export const sampleAlbum = (overrides: AlbumOverrides = {}): AlbumMetadata => {
  const { info, ...surface } = overrides;
  return {
    album: "Rumours",
    albumartist: "Fleetwood Mac",
    year: "1977",
    genre: ["Rock"],
    covers: [],
    tracktotal: 12,
    disctotal: 1,
    albumcomposer: null,
    copyright: "1977 Warner Records",
    date: "1977-02-04",
    description: null,
    booklets: [],
    ...surface,
    info: { ...ALBUM_INFO, ...info },
  };
};

export const sampleTrack = (overrides: TrackOverrides = {}): TrackMetadata => {
  const { info, album, ...surface } = overrides;
  return {
    title: "Dreams",
    artist: "Fleetwood Mac",
    tracknumber: 3,
    discnumber: 1,
    composer: "Stevie Nicks",
    isrc: "USWB10100001",
    lyrics: null,
    ...surface,
    info: { ...TRACK_INFO, ...info },
    album: sampleAlbum(album ?? {}),
  };
};
