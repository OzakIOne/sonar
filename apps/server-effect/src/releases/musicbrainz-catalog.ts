import { Effect, Schema } from "effect";
import { outboundUserAgent, type ServerConfigShape } from "../auth/server-config.ts";
import { comparableName } from "../library/comparable-name.ts";
import type {
  MusicbrainzIdentity,
  MusicbrainzRelease,
} from "../repositories/musicbrainz-releases.ts";
import type { MusicBrainzThrottle } from "../search/musicbrainz-limiter.ts";
import { fetchJson } from "../search/provider.ts";

const PAGE_SIZE = 100;
const MAX_PAGES = 10;
const EVIDENCE_TITLES = 10;

const ReleaseGroups = Schema.Struct({
  count: Schema.Number,
  "release-groups": Schema.Array(
    Schema.Struct({
      id: Schema.String,
      title: Schema.String,
      "primary-type": Schema.optional(Schema.NullOr(Schema.String)),
      "first-release-date": Schema.optional(Schema.String),
      "artist-credit": Schema.optional(
        Schema.Array(
          Schema.Struct({
            name: Schema.optional(Schema.String),
            artist: Schema.Struct({ id: Schema.String, name: Schema.String }),
          }),
        ),
      ),
    }),
  ),
});

const Artists = Schema.Struct({
  artists: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
});

export interface MusicbrainzCatalog {
  readonly config: ServerConfigShape;
  readonly throttle: MusicBrainzThrottle["throttle"];
}

const search = <S extends Schema.Top>(input: {
  readonly catalog: MusicbrainzCatalog;
  readonly entity: "artist" | "release-group";
  readonly query: string;
  readonly offset: number;
  readonly schema: S;
}) =>
  input.catalog.throttle(
    fetchJson({
      label: "MusicBrainz",
      url: `${input.catalog.config.musicbrainzApiUrl}/${input.entity}?${new URLSearchParams({
        query: input.query,
        limit: String(PAGE_SIZE),
        offset: String(input.offset),
        fmt: "json",
      }).toString()}`,
      headers: { "user-agent": outboundUserAgent(input.catalog.config) },
      schema: input.schema,
      throttleRetry: { times: 2, delayMs: 2000 },
    }),
  );

const phrase = (text: string): string => `"${text.replace(/["\\]/g, "\\$&")}"`;

const withoutEdition = (title: string): string => title.replace(/\s*[([][^)\]]*[)\]]\s*$/u, "");

const comparableTitle = (title: string): string =>
  comparableName(withoutEdition(title)) || comparableName(title);

const identified = (mbid: string): MusicbrainzIdentity => ({ state: "identified", mbid });
const ambiguous: MusicbrainzIdentity = { state: "ambiguous", mbid: null };
const notFound: MusicbrainzIdentity = { state: "not_found", mbid: null };

/** One candidate wins only when it explains every owned album that any other one explains. */
const bestExplained = (candidates: ReadonlyMap<string, ReadonlySet<string>>) =>
  [...candidates].find(([mbid, titles]) =>
    [...candidates].every(
      ([other, otherTitles]) =>
        other === mbid ||
        (titles.size > otherTitles.size && [...otherTitles].every((title) => titles.has(title))),
    ),
  )?.[0];

const identifyByAlbums = Effect.fn("MusicbrainzCatalog.identifyByAlbums")(function* (input: {
  readonly catalog: MusicbrainzCatalog;
  readonly name: string;
  readonly albumTitles: ReadonlyArray<string>;
}) {
  const owned = new Map(
    input.albumTitles
      .filter((title) => comparableName(title).length > 0)
      .map((title) => [comparableTitle(title), withoutEdition(title) || title]),
  );
  if (owned.size === 0) return notFound;
  const searched = [...owned.values()].slice(0, EVIDENCE_TITLES);
  const page = yield* search({
    catalog: input.catalog,
    entity: "release-group",
    query: `artist:${phrase(input.name)} AND releasegroup:(${searched.map(phrase).join(" OR ")})`,
    offset: 0,
    schema: ReleaseGroups,
  });
  const wantedName = comparableName(input.name);
  const candidates = new Map<string, Set<string>>();
  for (const group of page["release-groups"]) {
    const title = comparableTitle(group.title);
    if (!owned.has(title)) continue;
    for (const credit of group["artist-credit"] ?? []) {
      const names = [credit.name ?? credit.artist.name, credit.artist.name].map(comparableName);
      if (!names.includes(wantedName)) continue;
      const titles = candidates.get(credit.artist.id) ?? new Set<string>();
      candidates.set(credit.artist.id, titles.add(title));
    }
  }
  if (candidates.size === 0) return notFound;
  const best = bestExplained(candidates);
  return best === undefined ? ambiguous : identified(best);
});

const identifyByName = Effect.fn("MusicbrainzCatalog.identifyByName")(function* (input: {
  readonly catalog: MusicbrainzCatalog;
  readonly name: string;
}) {
  const page = yield* search({
    catalog: input.catalog,
    entity: "artist",
    query: `artist:${phrase(input.name)}`,
    offset: 0,
    schema: Artists,
  });
  const wantedName = comparableName(input.name);
  const [first, second] = page.artists.filter(
    (artist) => comparableName(artist.name) === wantedName,
  );
  if (first === undefined) return notFound;
  return second === undefined ? identified(first.id) : ambiguous;
});

export const identifyArtist = Effect.fn("MusicbrainzCatalog.identify")(function* (input: {
  readonly catalog: MusicbrainzCatalog;
  readonly name: string;
  readonly albumTitles: ReadonlyArray<string>;
}) {
  if (comparableName(input.name).length === 0) return notFound;
  const byAlbums = yield* identifyByAlbums(input);
  if (byAlbums.state !== "not_found") return byAlbums;
  return yield* identifyByName(input);
});

export const listReleases = Effect.fn("MusicbrainzCatalog.releases")(function* (input: {
  readonly catalog: MusicbrainzCatalog;
  readonly artistMbids: ReadonlyArray<string>;
  readonly from: string;
  readonly to: string;
}) {
  const wanted = new Set(input.artistMbids);
  const query = [
    `arid:(${input.artistMbids.join(" OR ")})`,
    `firstreleasedate:[${input.from.slice(0, 4)} TO ${input.to}]`,
    "status:official",
    "NOT primarytype:(broadcast OR other)",
  ].join(" AND ");
  const releases: Array<MusicbrainzRelease> = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const offset = page * PAGE_SIZE;
    const found = yield* search({
      catalog: input.catalog,
      entity: "release-group",
      query,
      offset,
      schema: ReleaseGroups,
    });
    for (const group of found["release-groups"]) {
      const releaseDate = group["first-release-date"] ?? "";
      if (releaseDate.length === 0) continue;
      for (const credit of group["artist-credit"] ?? []) {
        if (!wanted.has(credit.artist.id)) continue;
        releases.push({
          artistMbid: credit.artist.id,
          releaseGroupId: group.id,
          title: group.title,
          releaseType: group["primary-type"]?.toLowerCase() ?? "other",
          releaseDate,
        });
      }
    }
    if (offset + PAGE_SIZE >= found.count) return releases;
  }
  yield* Effect.logWarning("releases.truncated", { artistMbids: input.artistMbids });
  return releases;
});
