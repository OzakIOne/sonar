import { readFile } from "node:fs/promises";
import { Effect, Option, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { isPeerTrackPath } from "./paths.ts";

export interface LyricLineDto {
  readonly timeMs: number | null;
  readonly text: string;
}

export interface TrackLyricsDto {
  readonly trackId: string;
  readonly source: "local" | "lrclib" | "none";
  readonly synced: boolean;
  readonly lines: ReadonlyArray<LyricLineDto>;
  readonly plain: string | null;
  readonly attribution: string | null;
}

const LRCLIB_TIMEOUT_MS = 4_000;
const TIMESTAMP_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
const METADATA_RE = /^\[(ar|ti|al|au|by|length|offset|re|ve):.*\]$/i;

const LrclibResponseSchema = Schema.Struct({
  syncedLyrics: Schema.optionalKey(Schema.NullOr(Schema.String)),
  plainLyrics: Schema.optionalKey(Schema.NullOr(Schema.String)),
});

const decodeLrclib = Schema.decodeUnknownOption(Schema.fromJsonString(LrclibResponseSchema));

const parseCentisToMs = (raw: string | undefined): number => {
  if (raw === undefined) return 0;
  if (raw.length === 1) return Number(raw) * 100;
  if (raw.length === 2) return Number(raw) * 10;
  return Number(raw.slice(0, 3));
};

export const parseLrc = (content: string): ReadonlyArray<LyricLineDto> => {
  const timed: Array<{ readonly timeMs: number; readonly text: string }> = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed.length === 0 || METADATA_RE.test(trimmed)) continue;
    const timestamps: Array<number> = [];
    TIMESTAMP_RE.lastIndex = 0;
    let match = TIMESTAMP_RE.exec(trimmed);
    while (match !== null) {
      const minutes = Number(match[1]);
      const seconds = Number(match[2]);
      const millis = parseCentisToMs(match[3]);
      if (Number.isFinite(minutes) && Number.isFinite(seconds) && Number.isFinite(millis)) {
        timestamps.push(minutes * 60_000 + seconds * 1_000 + millis);
      }
      match = TIMESTAMP_RE.exec(trimmed);
    }
    if (timestamps.length === 0) continue;
    const text = trimmed.replace(TIMESTAMP_RE, "").trim();
    for (const timeMs of timestamps) {
      timed.push({ timeMs, text });
    }
  }
  return timed.toSorted((left, right) => left.timeMs - right.timeMs);
};

const plainLinesOf = (plain: string): ReadonlyArray<LyricLineDto> =>
  plain
    .split(/\r?\n/)
    .map((line) => ({ timeMs: null, text: line.trimEnd() }))
    .filter((line) => line.text.length > 0);

const lrcPathFor = (audioPath: string): string => {
  const dot = audioPath.lastIndexOf(".");
  const slash = audioPath.lastIndexOf("/");
  if (dot <= slash) return `${audioPath}.lrc`;
  return `${audioPath.slice(0, dot)}.lrc`;
};

const readLocalLrc = async (paths: ReadonlyArray<string>): Promise<string | null> => {
  for (const candidate of new Set(paths)) {
    try {
      const content = await readFile(lrcPathFor(candidate), "utf8");
      if (content.trim().length > 0) return content;
    } catch {
      continue;
    }
  }
  return null;
};

const fetchLrclib = async (input: {
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly durationMs: number;
  readonly offline: boolean;
}): Promise<{ readonly synced: string | null; readonly plain: string | null } | null> => {
  if (input.offline) return null;
  const params = new URLSearchParams({
    track_name: input.title,
    artist_name: input.artist,
  });
  if (input.album.length > 0) params.set("album_name", input.album);
  if (input.durationMs > 0) params.set("duration", String(Math.round(input.durationMs / 1000)));
  try {
    const response = await fetch(`https://lrclib.net/api/get?${params.toString()}`, {
      headers: { "user-agent": "sonar/1.0 (https://github.com/OzakIOne/sonar)" },
      signal: AbortSignal.timeout(LRCLIB_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const decoded = decodeLrclib(await response.text());
    if (Option.isNone(decoded)) return null;
    return {
      synced: decoded.value.syncedLyrics ?? null,
      plain: decoded.value.plainLyrics ?? null,
    };
  } catch {
    return null;
  }
};

export const getTrackLyrics = (input: { readonly trackId: string; readonly offline: boolean }) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      id: string;
      title: string;
      path: string;
      source_path: string | null;
      duration_ms: number;
      album_title: string;
      artist_name: string;
    }>`
      SELECT
        t.id,
        t.title,
        t.path,
        t.source_path,
        t.duration_ms,
        COALESCE(al.title, '') AS album_title,
        COALESCE((
          SELECT a.name FROM track_artists ta
          JOIN artists a ON a.id = ta.artist_id
          WHERE ta.track_id = t.id
          ORDER BY ta.position ASC
          LIMIT 1
        ), '') AS artist_name
      FROM tracks t
      LEFT JOIN albums al ON al.id = t.album_id
      WHERE t.id = ${input.trackId}`;

    const track = rows[0];
    if (track === undefined) return null;

    const candidates = [
      track.path,
      ...(track.source_path === null ? [] : [track.source_path]),
    ].filter((path) => !isPeerTrackPath(path));
    const localContent = yield* Effect.promise(() => readLocalLrc(candidates));
    if (localContent !== null) {
      const parsed = parseLrc(localContent);
      const synced = parsed.length > 0;
      const plain = synced ? parsed.map((line) => line.text).join("\n") : localContent.trim();
      const result: TrackLyricsDto = {
        trackId: track.id,
        source: "local",
        synced,
        lines: synced ? parsed : plainLinesOf(plain),
        plain,
        attribution: "Fichier .lrc local",
      };
      return result;
    }

    const remote = yield* Effect.promise(() =>
      fetchLrclib({
        title: track.title,
        artist: track.artist_name,
        album: track.album_title,
        durationMs: track.duration_ms,
        offline: input.offline,
      }),
    );
    if (remote !== null) {
      const parsed = remote.synced !== null ? parseLrc(remote.synced) : [];
      if (parsed.length > 0) {
        const result: TrackLyricsDto = {
          trackId: track.id,
          source: "lrclib",
          synced: true,
          lines: parsed,
          plain: remote.plain ?? parsed.map((line) => line.text).join("\n"),
          attribution: "LRCLIB (lrclib.net)",
        };
        return result;
      }
      if (remote.plain !== null && remote.plain.trim().length > 0) {
        const plain = remote.plain.trim();
        const result: TrackLyricsDto = {
          trackId: track.id,
          source: "lrclib",
          synced: false,
          lines: plainLinesOf(plain),
          plain,
          attribution: "LRCLIB (lrclib.net)",
        };
        return result;
      }
    }

    const empty: TrackLyricsDto = {
      trackId: track.id,
      source: "none",
      synced: false,
      lines: [],
      plain: null,
      attribution: null,
    };
    return empty;
  }).pipe(Effect.withSpan("library.getTrackLyrics"));
