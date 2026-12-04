import { Schema } from "effect";

const TOP_TRACKS = 5;
const TOP_ARTISTS = 5;
export const MIN_RECAP_YEAR = 2000;
const YEAR_PATTERN = /^\d{4}$/;

const RecapTrack = Schema.Struct({
  trackId: Schema.String,
  title: Schema.String,
  artists: Schema.String,
  plays: Schema.Number,
});

const RecapArtist = Schema.Struct({
  name: Schema.String,
  plays: Schema.Number,
});

export const Recap = Schema.Struct({
  year: Schema.Number,
  minutes: Schema.Number,
  plays: Schema.Number,
  distinctTracks: Schema.Number,
  topTracks: Schema.Array(RecapTrack),
  topArtists: Schema.Array(RecapArtist),
  topGenre: Schema.NullOr(Schema.String),
  peakMonth: Schema.NullOr(Schema.Number),
});

export type Recap = typeof Recap.Type;

export interface RecapPlay {
  readonly trackId: string;
  readonly playedAt: string;
  readonly durationPlayedMs: number;
}

export interface RecapTrackSource {
  readonly id: string;
  readonly title: string;
  readonly artists: ReadonlyArray<{ readonly name: string }>;
  readonly tags: ReadonlyArray<{
    readonly tag: { readonly facet: string; readonly name: string; readonly hidden: boolean };
  }>;
}

const collator = new Intl.Collator("fr");

const increment = (options: {
  readonly counts: Map<string, number>;
  readonly key: string;
  readonly by: number;
}): void => {
  options.counts.set(options.key, (options.counts.get(options.key) ?? 0) + options.by);
};

const byCountThenName = (
  left: readonly [string, number],
  right: readonly [string, number],
): number => right[1] - left[1] || collator.compare(left[0], right[0]);

export const recapYearOf = (options: {
  readonly requested: string | undefined;
  readonly now: Date;
}): number => {
  const current = options.now.getFullYear();
  if (options.requested === undefined || !YEAR_PATTERN.test(options.requested)) return current;
  const requested = Number(options.requested);
  return requested >= MIN_RECAP_YEAR && requested <= current ? requested : current;
};

export const recapRange = (year: number): { readonly from: string; readonly to: string } => ({
  from: new Date(year, 0, 1).toISOString(),
  to: new Date(new Date(year + 1, 0, 1).getTime() - 1).toISOString(),
});

export const buildRecap = (options: {
  readonly year: number;
  readonly plays: ReadonlyArray<RecapPlay>;
  readonly tracks: ReadonlyMap<string, RecapTrackSource>;
}): Recap => {
  const playsByTrack = new Map<string, number>();
  const msByTrack = new Map<string, number>();
  const playsByArtist = new Map<string, number>();
  const playsByGenre = new Map<string, number>();
  const playsByMonth = Array.from({ length: 12 }, () => 0);
  let totalMs = 0;

  for (const play of options.plays) {
    totalMs += play.durationPlayedMs;
    const playedAt = new Date(play.playedAt);
    if (!Number.isNaN(playedAt.getTime())) {
      playsByMonth[playedAt.getMonth()] = (playsByMonth[playedAt.getMonth()] ?? 0) + 1;
    }
    increment({ counts: playsByTrack, key: play.trackId, by: 1 });
    increment({ counts: msByTrack, key: play.trackId, by: play.durationPlayedMs });
    const track = options.tracks.get(play.trackId);
    if (track === undefined) continue;
    for (const artist of new Set(track.artists.map((credit) => credit.name))) {
      increment({ counts: playsByArtist, key: artist, by: 1 });
    }
    const genres = track.tags
      .map((assertion) => assertion.tag)
      .filter((tag) => tag.facet === "genre" && !tag.hidden)
      .map((tag) => tag.name);
    for (const genre of new Set(genres)) increment({ counts: playsByGenre, key: genre, by: 1 });
  }

  const topTracks = [...playsByTrack.entries()]
    .flatMap(([trackId, plays]) => {
      const track = options.tracks.get(trackId);
      if (track === undefined) return [];
      return [
        {
          trackId,
          title: track.title,
          artists: track.artists.map((artist) => artist.name).join(", "),
          plays,
          ms: msByTrack.get(trackId) ?? 0,
        },
      ];
    })
    .sort(
      (left, right) =>
        right.plays - left.plays || right.ms - left.ms || collator.compare(left.title, right.title),
    )
    .slice(0, TOP_TRACKS)
    .map((entry) => ({
      trackId: entry.trackId,
      title: entry.title,
      artists: entry.artists,
      plays: entry.plays,
    }));

  const topArtists = [...playsByArtist.entries()]
    .sort(byCountThenName)
    .slice(0, TOP_ARTISTS)
    .map(([name, plays]) => ({ name, plays }));

  const topGenre = [...playsByGenre.entries()].sort(byCountThenName)[0]?.[0] ?? null;
  const peakPlays = Math.max(...playsByMonth);

  return {
    year: options.year,
    minutes: Math.floor(totalMs / 60_000),
    plays: options.plays.length,
    distinctTracks: playsByTrack.size,
    topTracks,
    topArtists,
    topGenre,
    peakMonth: peakPlays > 0 ? playsByMonth.indexOf(peakPlays) : null,
  };
};
