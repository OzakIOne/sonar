import { Predicate, type Schema } from "effect";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadContract, type ResponseExpectation, validateResponse } from "./contract.ts";
import {
  asArray,
  asRecord,
  asString,
  assert,
  decodeJson,
  jsonText,
  parseJsonText,
} from "./json.ts";
import { runSocialChecks } from "./social.ts";

const baseUrl = process.env["SONAR_BASE_URL"];
if (baseUrl === undefined) {
  console.error(
    "SONAR_BASE_URL is required. Point it at a disposable test backend, never at a deployed instance: see docs/verification.md#conformance-juge-du-contrat",
  );
  process.exit(1);
}
const reportPath = resolve(import.meta.dirname, "../report/conformance.json");

interface Result {
  readonly name: string;
  readonly ok: boolean;
  readonly detail?: string;
}

const results: Result[] = [];
let cookie = "";
let csrf = "";

const deepEqual = (left: Schema.Json, right: Schema.Json): boolean =>
  JSON.stringify(left) === JSON.stringify(right);

interface CallOptions {
  readonly method: string;
  readonly path: string;
  readonly body?: Schema.Json;
  readonly mutate?: boolean;
  readonly headers?: Readonly<Record<string, string>>;
}

interface CallResult {
  readonly status: number;
  readonly headers: Headers;
  readonly json: Schema.Json;
  readonly text: string;
}

const call = async (options: CallOptions): Promise<CallResult> => {
  const headers: Record<string, string> = {};
  if (options.headers !== undefined) Object.assign(headers, options.headers);
  if (cookie.length > 0) headers["cookie"] = cookie;
  if (options.mutate === true && csrf.length > 0) headers["x-sonar-csrf"] = csrf;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const init: RequestInit = { method: options.method, headers };
  if (options.body !== undefined) init.body = JSON.stringify(options.body);
  const response = await fetch(`${baseUrl}${options.path}`, init);
  const text = await response.text();
  const json = parseJsonText(text);
  if (options.path === "/api/v1/auth/setup" || options.path === "/api/v1/auth/login") {
    const cookies = response.headers.getSetCookie();
    const session = cookies.find((value) => value.startsWith("sonar_session="));
    if (session !== undefined) cookie = session.split(";")[0] ?? "";
    const token = asRecord(json)["csrfToken"];
    if (Predicate.isString(token)) csrf = token;
  }
  return { status: response.status, headers: response.headers, json, text };
};

interface ExpectedResponse extends ResponseExpectation {
  readonly body: Schema.Json;
}

const expectSchema = (expected: ExpectedResponse): void => {
  const validation = validateResponse(expected, expected.body);
  switch (validation.kind) {
    case "valid":
      return;
    case "missing_schema":
      throw new Error(validation.message);
    case "invalid":
      throw new Error(
        `${expected.operationId} ${expected.status} schema: ${validation.errors.join("; ")}`,
      );
    default: {
      const _exhaustive: never = validation;
      return _exhaustive;
    }
  }
};

const check = async (name: string, run: () => Promise<void>): Promise<void> => {
  try {
    await run();
    results.push({ name, ok: true });
    process.stdout.write(`ok   ${name}\n`);
  } catch (error) {
    results.push({ name, ok: false, detail: String(error) });
    process.stdout.write(`FAIL ${name}: ${String(error)}\n`);
  }
};

const setupSession = async (): Promise<void> => {
  const status = await call({ method: "GET", path: "/api/v1/auth/status" });
  assert(status.status === 200, "auth status must answer 200");
  assert(
    asRecord(status.json)["setupRequired"] === true,
    "server is not fresh: run conformance against a new database",
  );
  const setup = await call({
    method: "POST",
    path: "/api/v1/auth/setup",
    body: { username: "conformance", password: "conformance-password" },
  });
  assert(setup.status === 201, `setup answered ${setup.status}`);
};

await check("contract: served document equals the frozen file", async () => {
  const response = await call({ method: "GET", path: "/openapi.json" });
  assert(response.status === 200, `openapi answered ${response.status}`);
  assert(deepEqual(response.json, loadContract()), "served contract differs from the frozen file");
});

await check("auth: fresh server requires setup", async () => {
  await setupSession();
});

await check("auth: setup is single-use", async () => {
  const again = await call({
    method: "POST",
    path: "/api/v1/auth/setup",
    body: { username: "other", password: "another-password" },
  });
  assert(again.status === 409, `second setup answered ${again.status}`);
});

await check("auth: me without cookie is 401 problem+json", async () => {
  const saved = cookie;
  cookie = "";
  const response = await call({ method: "GET", path: "/api/v1/auth/me" });
  cookie = saved;
  assert(response.status === 401, `me answered ${response.status}`);
  assert(
    response.headers.get("content-type")?.includes("application/problem+json") === true,
    "missing problem+json",
  );
  assert(Predicate.hasProperty(response.json, "code"), "missing code");
});

await check("auth: wrong password is 401", async () => {
  const response = await call({
    method: "POST",
    path: "/api/v1/auth/login",
    body: { username: "conformance", password: "wrong" },
  });
  assert(response.status === 401, `login answered ${response.status}`);
});

await check("auth: csrf is required on mutations", async () => {
  const saved = csrf;
  csrf = "";
  const response = await call({ method: "POST", path: "/api/v1/auth/logout", mutate: true });
  csrf = saved;
  assert(response.status === 403, `logout without csrf answered ${response.status}`);
});

await check("library: scan imports the fixtures", async () => {
  const scan = await call({ method: "POST", path: "/api/v1/library/scan?wait=true", mutate: true });
  assert(scan.status === 200, `scan answered ${scan.status}`);
  const job = asRecord(scan.json);
  assert(job["state"] === "succeeded", "scan job did not succeed");
});

await check("library: stats match the fixtures", async () => {
  const response = await call({ method: "GET", path: "/api/v1/library/stats" });
  assert(response.status === 200, `stats answered ${response.status}`);
  expectSchema({ operationId: "getLibraryStats", status: 200, body: response.json });
  const stats = asRecord(response.json);
  assert(stats["tracks"] === 12, `tracks=${jsonText(stats["tracks"])}`);
  assert(stats["albums"] === 3, `albums=${jsonText(stats["albums"])}`);
  assert(stats["artists"] === 4, `artists=${jsonText(stats["artists"])}`);
});

await check("library: export carries rich metadata", async () => {
  const exported = await call({ method: "GET", path: "/api/v1/library/export" });
  assert(exported.status === 200, `export answered ${exported.status}`);
  expectSchema({ operationId: "exportLibrary", status: 200, body: exported.json });
  const body = asRecord(exported.json);
  assert(Number(body["version"]) === 1, "unexpected export version");
  assert(asArray(body["tracks"]).length === 12, "export track count mismatch");
  assert(asArray(body["facets"]).length >= 9, "export facets missing");
});

await check("library: pagination is stable", async () => {
  const response = await call({
    method: "GET",
    path: "/api/v1/tracks?limit=5&offset=5&sort=title",
  });
  assert(response.status === 200, `tracks answered ${response.status}`);
  expectSchema({ operationId: "listTracks", status: 200, body: response.json });
  const body = asRecord(response.json);
  assert(body["total"] === 12, `total=${jsonText(body["total"])}`);
  assert(Array.isArray(body["items"]) && body["items"].length === 5, "expected 5 items");
});

await check("library: invalid sort is 422", async () => {
  const response = await call({ method: "GET", path: "/api/v1/tracks?sort=bogus" });
  assert(response.status === 422, `sort answered ${response.status}`);
  const body = asRecord(response.json);
  assert(body["code"] === "invalid_sort", `code=${jsonText(body["code"])}`);
});

await check("library: limit above 200 is 422", async () => {
  const response = await call({ method: "GET", path: "/api/v1/tracks?limit=500" });
  assert(response.status === 422, `limit answered ${response.status}`);
});

await check("library: unknown track is 404 problem+json", async () => {
  const response = await call({
    method: "GET",
    path: "/api/v1/tracks/00000000-0000-7000-8000-000000000999",
  });
  assert(response.status === 404, `missing track answered ${response.status}`);
  expectSchema({
    operationId: "getTrack",
    status: 404,
    body: response.json,
    contentType: "application/problem+json",
  });
});

await check("search: accent insensitive across types", async () => {
  const response = await call({ method: "GET", path: "/api/v1/search?q=etienne" });
  assert(response.status === 200, `search answered ${response.status}`);
  expectSchema({ operationId: "search", status: 200, body: response.json });
  const body = asRecord(response.json);
  const artists = asRecord(body["artists"]);
  assert(Number(artists["total"]) >= 1, "accent-insensitive artist search failed");
});

await check("artists: overview aggregates the local library", async () => {
  const artists = await call({ method: "GET", path: "/api/v1/artists?sort=-trackCount&limit=1" });
  const artistId = asString(asRecord(asArray(asRecord(artists.json)["items"])[0])["id"]);
  assert(artistId.length > 0, "no artist in the fixtures");
  const response = await call({ method: "GET", path: `/api/v1/artists/${artistId}/overview` });
  assert(response.status === 200, `overview answered ${response.status}`);
  expectSchema({ operationId: "getArtistOverview", status: 200, body: response.json });
  const body = asRecord(response.json);
  assert(body["followed"] === false, "fresh account already follows the artist");
  const stats = asRecord(body["stats"]);
  assert(Number(stats["trackCount"]) >= 1, "overview has no track");
  assert(Number(stats["playCount"]) === 0, "fresh account has listens");
  const missing = await call({
    method: "GET",
    path: "/api/v1/artists/00000000-0000-7000-8000-000000000999/overview",
  });
  assert(missing.status === 404, `missing artist overview answered ${missing.status}`);
  expectSchema({
    operationId: "getArtistOverview",
    status: 404,
    body: missing.json,
    contentType: "application/problem+json",
  });
});

await check("artists: follow, list, unfollow and releases without any source", async () => {
  const artists = await call({ method: "GET", path: "/api/v1/artists?limit=1" });
  const artistId = asString(asRecord(asArray(asRecord(artists.json)["items"])[0])["id"]);
  const noCsrf = await call({ method: "PUT", path: `/api/v1/artists/${artistId}/follow` });
  assert(noCsrf.status === 403, `follow without csrf answered ${noCsrf.status}`);
  const followed = await call({
    method: "PUT",
    path: `/api/v1/artists/${artistId}/follow`,
    mutate: true,
  });
  assert(followed.status === 200, `follow answered ${followed.status}`);
  expectSchema({ operationId: "followArtist", status: 200, body: followed.json });
  assert(asRecord(followed.json)["lidarr"] === "not_configured", "test backend has Lidarr");
  const list = await call({ method: "GET", path: "/api/v1/artist-follows" });
  assert(list.status === 200, `follow list answered ${list.status}`);
  expectSchema({ operationId: "listArtistFollows", status: 200, body: list.json });
  assert(asRecord(list.json)["total"] === 1, "followed artist is not listed");
  const releases = await call({ method: "GET", path: "/api/v1/artist-follows/releases" });
  assert(releases.status === 503, `releases answered ${releases.status}`);
  expectSchema({
    operationId: "listFollowedReleases",
    status: 503,
    body: releases.json,
    contentType: "application/problem+json",
  });
  assert(asRecord(releases.json)["code"] === "provider_unavailable", "unexpected releases code");
  const removed = await call({
    method: "DELETE",
    path: `/api/v1/artists/${artistId}/follow`,
    mutate: true,
  });
  assert(removed.status === 204, `unfollow answered ${removed.status}`);
  const after = await call({ method: "GET", path: "/api/v1/artist-follows" });
  assert(asRecord(after.json)["total"] === 0, "unfollowed artist is still listed");
});

let trackId = "";

await check("stream: range, HEAD, 304 and 416", async () => {
  const list = await call({ method: "GET", path: "/api/v1/tracks?limit=1" });
  const items = asArray(asRecord(list.json)["items"]);
  assert(items.length === 1, "no track to stream");
  const first = asRecord(items[0]);
  trackId = jsonText(first["id"]);
  expectSchema({ operationId: "getTrack", status: 200, body: first });

  const full = await call({ method: "GET", path: `/api/v1/stream/${trackId}` });
  assert(full.status === 200, `stream answered ${full.status}`);
  const etag = full.headers.get("etag");
  assert(etag !== null, "missing etag");

  const partial = await call({ method: "GET", path: `/api/v1/stream/${trackId}` });
  assert(partial.status === 200, "second stream failed");

  const ranged = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    headers: { cookie, range: "bytes=0-99" },
  });
  assert(ranged.status === 206, `range answered ${ranged.status}`);
  assert(
    ranged.headers.get("content-range")?.startsWith("bytes 0-99/") === true,
    "bad content-range",
  );
  assert((await ranged.arrayBuffer()).byteLength === 100, "range length mismatch");

  const invalid = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    headers: { cookie, range: "bytes=999999999-" },
  });
  assert(invalid.status === 416, `invalid range answered ${invalid.status}`);

  const cached = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    headers: { cookie, "if-none-match": etag ?? "" },
  });
  assert(cached.status === 304, `if-none-match answered ${cached.status}`);

  const head = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, {
    method: "HEAD",
    headers: { cookie },
  });
  assert(head.status === 200, `HEAD answered ${head.status}`);
  assert(head.headers.get("content-length") !== null, "HEAD missing content-length");
});

await check("stream: transcode produces audio/mp4", async () => {
  const response = await fetch(`${baseUrl}/api/v1/stream/${trackId}?format=aac&maxBitrate=128`, {
    headers: { cookie },
  });
  assert(response.status === 200, `transcode answered ${response.status}`);
  assert(
    response.headers.get("content-type")?.includes("audio/mp4") === true,
    "wrong transcode type",
  );
  assert((await response.arrayBuffer()).byteLength > 0, "empty transcode");
});

await check("cover: album art is served", async () => {
  const albums = await call({ method: "GET", path: "/api/v1/albums?q=nuit" });
  const body = asRecord(albums.json);
  const items = asArray(body["items"]);
  assert(items.length >= 1, "no album found");
  const coverId = asRecord(items[0])["coverId"];
  assert(Predicate.isString(coverId), "album has no coverId");
  const cover = await fetch(`${baseUrl}/api/v1/cover/album/${coverId}`, { headers: { cookie } });
  assert(cover.status === 200, `cover answered ${cover.status}`);
  assert(cover.headers.get("content-type")?.includes("image/") === true, "cover is not an image");
});

let albumId = "";
let secondTrackId = "";

await check("tags: create, alias and parent substitution", async () => {
  const tracks = await call({ method: "GET", path: "/api/v1/tracks?limit=2" });
  const trackItems = asArray(asRecord(tracks.json)["items"]);
  albumId = asString(asRecord(trackItems[0])["albumId"]);
  secondTrackId = asString(asRecord(trackItems[1])["id"]);

  const rap = await call({
    method: "POST",
    path: "/api/v1/tags",
    mutate: true,
    body: { facet: "genre", slug: "rap", name: "Rap" },
  });
  assert(rap.status === 201, `create rap answered ${rap.status}`);
  expectSchema({ operationId: "createTag", status: 201, body: rap.json });
  const rapId = jsonText(asRecord(rap.json)["id"]);

  const rapFr = await call({
    method: "POST",
    path: "/api/v1/tags",
    mutate: true,
    body: {
      facet: "genre",
      slug: "rap-fr",
      name: "Rap FR",
      parents: [rapId],
      aliases: ["rapfrancais"],
    },
  });
  assert(rapFr.status === 201, `create rap-fr answered ${rapFr.status}`);
  const rapFrId = jsonText(asRecord(rapFr.json)["id"]);

  const byAlias = await call({ method: "GET", path: "/api/v1/tags?q=rapfrancais" });
  assert(Number(asRecord(byAlias.json)["total"]) === 1, "alias lookup failed");

  const cycle = await call({
    method: "PUT",
    path: `/api/v1/tags/${rapId}/parents`,
    mutate: true,
    body: { parents: [rapFrId] },
  });
  assert(cycle.status === 409, `cycle answered ${cycle.status}`);
  assert(asRecord(cycle.json)["code"] === "parent_cycle", "wrong cycle code");
});

await check("tags: precedence between track and album assertions", async () => {
  const rap = await call({ method: "GET", path: "/api/v1/tags?facet=genre&q=rap" });
  const rapItems = asArray(asRecord(rap.json)["items"]);
  const rapId = asString(
    asRecord(rapItems.find((item) => asRecord(item)["slug"] === "rap") ?? {})["id"],
  );
  const rapFrId = asString(
    asRecord(rapItems.find((item) => asRecord(item)["slug"] === "rap-fr") ?? {})["id"],
  );

  const energyLow = await call({
    method: "POST",
    path: "/api/v1/tags",
    mutate: true,
    body: { facet: "energie", slug: "energie-3", name: "3" },
  });
  const energyHigh = await call({
    method: "POST",
    path: "/api/v1/tags",
    mutate: true,
    body: { facet: "energie", slug: "energie-5", name: "5" },
  });
  const lowId = jsonText(asRecord(energyLow.json)["id"]);
  const highId = jsonText(asRecord(energyHigh.json)["id"]);

  const albumTags = await call({
    method: "PUT",
    path: `/api/v1/albums/${albumId}/tags`,
    mutate: true,
    body: {
      assertions: [
        { tagId: rapId, value: null },
        { tagId: highId, value: 5 },
      ],
    },
  });
  assert(albumTags.status === 200, `album tags answered ${albumTags.status}`);
  expectSchema({ operationId: "replaceAlbumTags", status: 200, body: albumTags.json });

  const trackTags = await call({
    method: "PUT",
    path: `/api/v1/tracks/${trackId}/tags`,
    mutate: true,
    body: {
      assertions: [
        { tagId: rapFrId, value: null },
        { tagId: lowId, value: 3 },
      ],
    },
  });
  assert(trackTags.status === 200, `track tags answered ${trackTags.status}`);
  expectSchema({ operationId: "replaceTrackTags", status: 200, body: trackTags.json });

  const effective = await call({ method: "GET", path: `/api/v1/tracks/${trackId}/tags` });
  const effectiveBody = asRecord(effective.json);
  expectSchema({ operationId: "getTrackTags", status: 200, body: effectiveBody });
  const views = asArray(effectiveBody["items"]).map(asRecord);
  const energies = views.filter((view) => asRecord(view["tag"])["facet"] === "energie");
  assert(energies.length === 1, `expected one effective energie, got ${energies.length}`);
  assert(energies[0]?.["value"] === 3, "track precedence failed");
  const genres = views
    .filter((view) => asRecord(view["tag"])["facet"] === "genre")
    .map((view) => asRecord(view["tag"])["slug"]);
  assert(genres.includes("rap-fr") && genres.includes("rap"), "multi-valued inheritance failed");

  const users = await call({ method: "GET", path: "/api/v1/users" });
  assert(users.status === 200, `users answered ${users.status}`);
  expectSchema({ operationId: "listUsers", status: 200, body: users.json });
  assert(Number(asRecord(users.json)["total"]) === 1, "expected the single owner account");

  const tagTracks = await call({ method: "GET", path: `/api/v1/tags/${rapFrId}/tracks` });
  assert(tagTracks.status === 200, `tag tracks answered ${tagTracks.status}`);
  expectSchema({ operationId: "listTagTracks", status: 200, body: tagTracks.json });
  assert(Number(asRecord(tagTracks.json)["total"]) >= 1, "tag tracks returned nothing");

  const tagGraph = await call({ method: "GET", path: "/api/v1/tags/graph" });
  assert(tagGraph.status === 200, `tag graph answered ${tagGraph.status}`);
  expectSchema({ operationId: "getTagGraph", status: 200, body: tagGraph.json });
  const graphBody = asRecord(tagGraph.json);
  const parentEdges = asArray(graphBody["parentEdges"]).map(asRecord);
  assert(
    parentEdges.some(
      (edge) => jsonText(edge["childId"]) === rapFrId && jsonText(edge["parentId"]) === rapId,
    ),
    "tag graph missing parent edge",
  );
  const badGraph = await call({ method: "GET", path: "/api/v1/tags/graph?minCooccurrence=0" });
  assert(badGraph.status === 422, `invalid tag graph minCooccurrence answered ${badGraph.status}`);
});

await check("query: DSL applies precedence and parents", async () => {
  const high = await call({
    method: "POST",
    path: "/api/v1/query",
    mutate: true,
    body: { query: "energie>=4" },
  });
  assert(high.status === 200, `query answered ${high.status}`);
  expectSchema({ operationId: "runQuery", status: 200, body: high.json });
  const highItems = asArray(asRecord(high.json)["items"]).map(asRecord);
  assert(
    !highItems.some((item) => jsonText(item["id"]) === trackId),
    "track precedence ignored by query",
  );

  const rap = await call({
    method: "POST",
    path: "/api/v1/query",
    mutate: true,
    body: { query: "genre:rap" },
  });
  assert(Number(asRecord(rap.json)["total"]) >= 1, "parent substitution failed in query");

  const invalid = await call({
    method: "POST",
    path: "/api/v1/query",
    mutate: true,
    body: { query: "bogus:1" },
  });
  assert(invalid.status === 422, `invalid query answered ${invalid.status}`);
  assert(asRecord(invalid.json)["code"] === "invalid_query", "wrong query error code");
});

await check("annotations: rating and favorite of a track feed the DSL", async () => {
  const path = `/api/v1/annotations/track/${trackId}`;
  const annotate = async (body: { readonly rating: number | null }, status: number) => {
    const response = await call({ method: "PATCH", path, mutate: true, body });
    assert(response.status === status, `annotation answered ${response.status}`);
    expectSchema({
      operationId: "changeAnnotation",
      status,
      body: response.json,
      contentType: status === 200 ? "application/json" : "application/problem+json",
    });
    return asRecord(response.json);
  };
  const rated = async () => {
    const response = await call({
      method: "POST",
      path: "/api/v1/query",
      mutate: true,
      body: { query: "rating>=4" },
    });
    assert(response.status === 200, `rating query answered ${response.status}`);
    return asArray(asRecord(response.json)["items"]).some(
      (item) => asRecord(item)["id"] === trackId,
    );
  };

  const saved = await annotate({ rating: 4 }, 200);
  assert(saved["rating"] === 4 && saved["favorite"] === false, "wrong annotation after a rating");
  assert(await rated(), "a rated track is missing from rating>=4");
  await annotate({ rating: 6 }, 422);
  await annotate({ rating: null }, 200);
  assert(!(await rated()), "a cleared rating still matches");

  const read = await call({ method: "GET", path });
  assert(read.status === 200, `annotation answered ${read.status}`);
  expectSchema({
    operationId: "getAnnotation",
    status: 200,
    body: read.json,
    contentType: "application/json",
  });
  assert(asRecord(read.json)["rating"] === null, "a cleared rating is still read");
});

await check("favorites: authenticated mutations and the DSL share state", async () => {
  const trackPath = `/api/v1/tracks/${trackId}`;
  const favoritePath = `${trackPath}/favorite`;
  for (const operation of [
    { method: "PUT", operationId: "addTrackFavorite" },
    { method: "DELETE", operationId: "removeTrackFavorite" },
  ]) {
    const { method, operationId } = operation;
    const savedCookie = cookie;
    cookie = "";
    try {
      const anonymous = await call({ method, path: favoritePath, mutate: true });
      assert(anonymous.status === 401, `${method} without session answered ${anonymous.status}`);
      expectSchema({
        operationId,
        status: 401,
        body: anonymous.json,
        contentType: "application/problem+json",
      });
    } finally {
      cookie = savedCookie;
    }
    const noCsrf = await call({ method, path: favoritePath });
    assert(noCsrf.status === 403, `${method} without CSRF answered ${noCsrf.status}`);
    expectSchema({
      operationId,
      status: 403,
      body: noCsrf.json,
      contentType: "application/problem+json",
    });
    const missing = await call({
      method,
      path: "/api/v1/tracks/00000000-0000-7000-8000-000000000000/favorite",
      mutate: true,
    });
    assert(missing.status === 404, `${method} for missing track answered ${missing.status}`);
    expectSchema({
      operationId,
      status: 404,
      body: missing.json,
      contentType: "application/problem+json",
    });
    assert(asRecord(missing.json)["code"] === "track_not_found", "wrong missing track code");
  }

  const assertTrack = async (favorite: boolean) => {
    const response = await call({ method: "GET", path: trackPath });
    assert(response.status === 200, `track answered ${response.status}`);
    expectSchema({ operationId: "getTrack", status: 200, body: response.json });
    const directives = response.headers
      .get("cache-control")
      ?.split(",")
      .map((value) => value.trim());
    assert(directives?.includes("private") === true, "track response cache is not private");
    assert(directives.includes("no-store"), "track response can be stored in a cache");
    assert(asRecord(response.json)["favorite"] === favorite, `track favorite must be ${favorite}`);
  };
  await assertTrack(false);
  for (const favorite of [true, false]) {
    const method = favorite ? "PUT" : "DELETE";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const mutation = await call({ method, path: favoritePath, mutate: true });
      assert(mutation.status === 204, `${method} favorite answered ${mutation.status}`);
      assert(mutation.text === "", `${method} favorite returned a body`);
    }
    await assertTrack(favorite);
    for (const negated of [false, true]) {
      const result = await call({
        method: "POST",
        path: "/api/v1/query",
        mutate: true,
        body: { query: negated ? "-special:favorite" : "special:favorite" },
      });
      assert(result.status === 200, `favorite query answered ${result.status}`);
      expectSchema({ operationId: "runQuery", status: 200, body: result.json });
      const items = asArray(asRecord(result.json)["items"]).map(asRecord);
      const match = items.find((item) => item["id"] === trackId);
      if (favorite === negated) {
        assert(match === undefined, "favorite query included a non-matching track");
      } else {
        assert(match?.["favorite"] === favorite, "favorite query omitted or misreported the track");
      }
    }
  }
});

await check("query: downloaded is rejected at its predicate position", async () => {
  const response = await call({
    method: "POST",
    path: "/api/v1/query",
    mutate: true,
    body: { query: "genre:rap special:downloaded" },
  });
  assert(response.status === 422, `downloaded query answered ${response.status}`);
  expectSchema({
    operationId: "runQuery",
    status: 422,
    body: response.json,
    contentType: "application/problem+json",
  });
  const problem = asRecord(response.json);
  assert(problem["code"] === "invalid_query", "wrong downloaded query error code");
  assert(problem["position"] === 10, "wrong downloaded query position");
});

await check("views: invalid DSL is rejected without persisting changes", async () => {
  const viewsPath = "/api/v1/views";
  const rejected = await call({
    method: "POST",
    path: viewsPath,
    mutate: true,
    body: { name: "Invalid view", query: "special:downloaded" },
  });
  assert(rejected.status === 422, `invalid view creation answered ${rejected.status}`);
  expectSchema({
    operationId: "createView",
    status: 422,
    body: rejected.json,
    contentType: "application/problem+json",
  });
  const problem = asRecord(rejected.json);
  assert(problem["code"] === "invalid_query" && problem["position"] === 0, "wrong view error");

  const created = await call({
    method: "POST",
    path: viewsPath,
    mutate: true,
    body: { name: "Conformance favorite view", query: "special:favorite" },
  });
  assert(created.status === 201, `valid view creation answered ${created.status}`);
  expectSchema({ operationId: "createView", status: 201, body: created.json });
  const id = asString(asRecord(created.json)["id"]);
  for (const query of ["-special:downloaded", "special:favorite OR", "limit:12junk"]) {
    const failedPatch = await call({
      method: "PATCH",
      path: `${viewsPath}/${id}`,
      mutate: true,
      body: { name: "Invalid replacement", query },
    });
    assert(failedPatch.status === 422, `invalid view update answered ${failedPatch.status}`);
    expectSchema({
      operationId: "updateView",
      status: 422,
      body: failedPatch.json,
      contentType: "application/problem+json",
    });
    const problem = asRecord(failedPatch.json);
    assert(problem["code"] === "invalid_query", "wrong view update error code");
    assert(Predicate.isNumber(problem["position"]), "missing view error position");
  }
  const list = await call({ method: "GET", path: viewsPath });
  assert(list.status === 200, `view list answered ${list.status}`);
  expectSchema({ operationId: "listViews", status: 200, body: list.json });
  const items = asArray(asRecord(list.json)["items"]).map(asRecord);
  assert(!items.some((item) => item["name"] === "Invalid view"), "invalid view was persisted");
  const current = items.find((item) => item["id"] === id);
  assert(current?.["name"] === "Conformance favorite view", "invalid update changed the name");
  assert(current["query"] === "special:favorite", "invalid update changed the query");
  const removed = await call({ method: "DELETE", path: `${viewsPath}/${id}`, mutate: true });
  assert(removed.status === 204, `view deletion answered ${removed.status}`);
});

await check("playlists: manual, auto, hybrid, conflict and freeze", async () => {
  const manual = await call({
    method: "POST",
    path: "/api/v1/playlists",
    mutate: true,
    body: { name: "Conformance manuelle", items: [{ trackId }, { trackId: secondTrackId }] },
  });
  assert(manual.status === 201, `manual playlist answered ${manual.status}`);
  expectSchema({ operationId: "createPlaylist", status: 201, body: manual.json });
  assert(Number(asRecord(manual.json)["itemCount"]) === 2, "manual item count");

  const auto = await call({
    method: "POST",
    path: "/api/v1/playlists",
    mutate: true,
    body: { name: "Conformance auto", mode: "auto", rule: "genre:rap-fr" },
  });
  assert(auto.status === 201, `auto playlist answered ${auto.status}`);
  const autoId = jsonText(asRecord(auto.json)["id"]);
  const resolvedAuto = await call({
    method: "POST",
    path: `/api/v1/playlists/${autoId}/resolve`,
    mutate: true,
  });
  assert(resolvedAuto.status === 200, `resolve answered ${resolvedAuto.status}`);
  expectSchema({ operationId: "resolvePlaylist", status: 200, body: resolvedAuto.json });
  assert(Number(asRecord(resolvedAuto.json)["itemCount"]) === 1, "auto rule resolution");

  const hybrid = await call({
    method: "POST",
    path: "/api/v1/playlists",
    mutate: true,
    body: { name: "Conformance hybride", mode: "hybrid", rule: "genre:rap" },
  });
  const hybridId = jsonText(asRecord(hybrid.json)["id"]);
  const pinned = await call({
    method: "POST",
    path: `/api/v1/playlists/${hybridId}/items`,
    mutate: true,
    body: { trackId: secondTrackId, origin: "pin" },
  });
  assert(pinned.status === 201, `pin answered ${pinned.status}`);
  const conflict = await call({
    method: "POST",
    path: `/api/v1/playlists/${hybridId}/items`,
    mutate: true,
    body: { trackId: secondTrackId, origin: "exclusion" },
  });
  assert(conflict.status === 409, `conflict answered ${conflict.status}`);
  assert(asRecord(conflict.json)["code"] === "conflicting_item", "wrong conflict code");

  const frozen = await call({
    method: "POST",
    path: `/api/v1/playlists/${hybridId}/freeze`,
    mutate: true,
  });
  assert(frozen.status === 200, `freeze answered ${frozen.status}`);
  expectSchema({ operationId: "freezePlaylist", status: 200, body: frozen.json });
  assert(asRecord(frozen.json)["mode"] === "manual", "freeze did not switch mode");
  assert(asRecord(frozen.json)["rule"] === null, "freeze did not clear rule");

  const invalidRule = await call({
    method: "POST",
    path: "/api/v1/playlists",
    mutate: true,
    body: { name: "Conformance cassée", mode: "auto", rule: "bogus:1" },
  });
  assert(invalidRule.status === 422, `invalid rule answered ${invalidRule.status}`);
  assert(asRecord(invalidRule.json)["code"] === "invalid_query", "wrong rule error code");

  const autoPath = `/api/v1/playlists/${autoId}`;
  const invalidPatch = await call({
    method: "PATCH",
    path: autoPath,
    mutate: true,
    body: { name: "Invalid rule replacement", rule: "genre:rap-fr OR" },
  });
  assert(invalidPatch.status === 422, `invalid playlist update answered ${invalidPatch.status}`);
  expectSchema({
    operationId: "updatePlaylist",
    status: 422,
    body: invalidPatch.json,
    contentType: "application/problem+json",
  });
  const problem = asRecord(invalidPatch.json);
  assert(problem["code"] === "invalid_query", "wrong playlist update error code");
  assert(Predicate.isNumber(problem["position"]), "missing playlist error position");

  const stalePatch = await call({
    method: "PATCH",
    path: autoPath,
    mutate: true,
    headers: { "if-unmodified-since": "Sat, 01 Jan 2000 00:00:00 GMT" },
    body: { name: "Stale replacement", rule: "genre:rap" },
  });
  assert(stalePatch.status === 409, `stale playlist update answered ${stalePatch.status}`);
  expectSchema({
    operationId: "updatePlaylist",
    status: 409,
    body: stalePatch.json,
    contentType: "application/problem+json",
  });
  assert(asRecord(stalePatch.json)["code"] === "stale_write", "wrong stale playlist error code");

  const current = await call({ method: "GET", path: autoPath });
  assert(current.status === 200, `playlist readback answered ${current.status}`);
  expectSchema({ operationId: "getPlaylist", status: 200, body: current.json });
  assert(asRecord(current.json)["name"] === "Conformance auto", "rejected patch changed the name");
  assert(asRecord(current.json)["rule"] === "genre:rap-fr", "rejected patch changed the rule");

  const listed = await call({ method: "GET", path: "/api/v1/playlists" });
  expectSchema({ operationId: "listPlaylists", status: 200, body: listed.json });
  assert(Number(asRecord(listed.json)["total"]) === 3, "playlist list total");
});

await check("playlists: a fractional position moves only the selected manual item", async () => {
  const tracks = await call({ method: "GET", path: "/api/v1/tracks?limit=3" });
  const ids = asArray(asRecord(tracks.json)["items"]).map((item) => asString(asRecord(item)["id"]));
  const [first, second, moved] = ids;
  assert(first !== undefined && second !== undefined && moved !== undefined, "need three tracks");
  const created = await call({
    method: "POST",
    path: "/api/v1/playlists",
    mutate: true,
    body: {
      name: "Conformance ordre manuel",
      items: ids.map((trackId, position) => ({ trackId, position })),
    },
  });
  assert(created.status === 201, `playlist answered ${created.status}`);
  const id = encodeURIComponent(asString(asRecord(created.json)["id"]));
  const endpoint = `/api/v1/playlists/${id}`;
  const before = await call({ method: "GET", path: `${endpoint}/items` });
  assert(before.status === 200, `playlist items answered ${before.status}`);
  const original = asArray(asRecord(before.json)["items"]).map(asRecord);
  const updated = await call({
    method: "PATCH",
    path: `${endpoint}/items/${encodeURIComponent(moved)}`,
    mutate: true,
    body: { position: 0.5 },
  });
  assert(updated.status === 200, `item patch answered ${updated.status}`);
  expectSchema({ operationId: "updatePlaylistItem", status: 200, body: updated.json });
  const changed = asRecord(updated.json);
  assert(changed["trackId"] === moved && changed["position"] === 0.5, "fractional write lost");

  const items = await call({ method: "GET", path: `${endpoint}/items` });
  assert(items.status === 200, `item readback answered ${items.status}`);
  expectSchema({ operationId: "listPlaylistItems", status: 200, body: items.json });
  const resolved = await call({ method: "POST", path: `${endpoint}/resolve`, mutate: true });
  assert(resolved.status === 200, `playlist resolve answered ${resolved.status}`);
  expectSchema({ operationId: "resolvePlaylist", status: 200, body: resolved.json });
  for (const result of [items, resolved]) {
    const ordered = asArray(asRecord(result.json)["items"]).map(asRecord);
    assert(
      JSON.stringify(ordered.map((item) => item["trackId"])) ===
        JSON.stringify([first, moved, second]),
      "wrong readback order",
    );
    for (const item of ordered) {
      const previous = original.find((entry) => entry["trackId"] === item["trackId"]);
      assert(previous !== undefined, "unexpected track after move");
      for (const key of ["origin", "addedAt", "addedBy"]) {
        assert(item[key] === previous[key], `move changed ${key}`);
      }
      assert(
        item["position"] === (item["trackId"] === moved ? 0.5 : previous["position"]),
        "wrong saved position",
      );
    }
  }
  const removed = await call({ method: "DELETE", path: endpoint, mutate: true });
  assert(removed.status === 204, `playlist deletion answered ${removed.status}`);
});

const waitForAcquisition = async (requestId: string): Promise<Schema.JsonObject> => {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await call({
      method: "GET",
      path: `/api/v1/acquisition/requests/${requestId}`,
    });
    const body = asRecord(response.json);
    const status = body["status"];
    if (status === "done" || status === "failed" || status === "canceled") return body;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("acquisition did not reach a terminal state");
};

await check("playlists: exclusion is accepted and removed from resolution", async () => {
  const created = await call({
    method: "POST",
    path: "/api/v1/playlists",
    mutate: true,
    body: { name: "Exclusion conformance", mode: "auto", rule: "sort:title", sortHint: "manual" },
  });
  assert(created.status === 201, `playlist answered ${created.status}`);
  const playlistId = asString(asRecord(created.json)["id"]);

  const excluded = await call({
    method: "POST",
    path: `/api/v1/playlists/${playlistId}/items`,
    mutate: true,
    body: { trackId, origin: "exclusion" },
  });
  assert(excluded.status === 201, `exclusion answered ${excluded.status}`);
  assert(asRecord(excluded.json)["origin"] === "exclusion", "wrong origin");

  const resolved = await call({
    method: "POST",
    path: `/api/v1/playlists/${playlistId}/resolve`,
    mutate: true,
  });
  assert(resolved.status === 200, `resolve answered ${resolved.status}`);
  const ids = asArray(asRecord(resolved.json)["items"]).map((item) =>
    asString(asRecord(item)["trackId"]),
  );
  assert(!ids.includes(trackId), "excluded track is still resolved");
});

await check("playlist folders: lifecycle, move and delete back to the root", async () => {
  const created = await call({
    method: "POST",
    path: "/api/v1/playlist-folders",
    mutate: true,
    body: { name: "  Conformance folder  " },
  });
  assert(created.status === 201, `folder creation answered ${created.status}`);
  expectSchema({ operationId: "createPlaylistFolder", status: 201, body: created.json });
  const folder = asRecord(created.json);
  assert(folder["name"] === "Conformance folder", "folder name was not trimmed");
  const folderId = asString(folder["id"]);
  const folderPath = `/api/v1/playlist-folders/${folderId}`;

  const first = await call({
    method: "POST",
    path: "/api/v1/playlist-folders",
    mutate: true,
    body: { name: "First folder", position: Number(folder["position"]) - 1 },
  });
  expectSchema({ operationId: "createPlaylistFolder", status: 201, body: first.json });
  const listed = await call({ method: "GET", path: "/api/v1/playlist-folders" });
  assert(listed.status === 200, `folder list answered ${listed.status}`);
  expectSchema({ operationId: "listPlaylistFolders", status: 200, body: listed.json });
  const names = asArray(asRecord(listed.json)["items"]).map((item) =>
    asString(asRecord(item)["name"]),
  );
  assert(deepEqual(names, ["First folder", "Conformance folder"]), `folder order ${names.join()}`);

  const renamed = await call({
    method: "PATCH",
    path: folderPath,
    mutate: true,
    body: { name: "Renamed" },
  });
  assert(renamed.status === 200, `folder rename answered ${renamed.status}`);
  expectSchema({ operationId: "updatePlaylistFolder", status: 200, body: renamed.json });
  const blank = await call({
    method: "PATCH",
    path: folderPath,
    mutate: true,
    body: { name: "   " },
  });
  assert(blank.status === 422, `blank folder name answered ${blank.status}`);
  expectSchema({
    operationId: "updatePlaylistFolder",
    status: 422,
    body: blank.json,
    contentType: "application/problem+json",
  });

  const manual = await call({
    method: "POST",
    path: "/api/v1/playlists",
    mutate: true,
    body: { name: "Folder manual", folderId, items: [{ trackId }] },
  });
  assert(manual.status === 201, `filed playlist answered ${manual.status}`);
  expectSchema({ operationId: "createPlaylist", status: 201, body: manual.json });
  assert(asRecord(manual.json)["folderId"] === folderId, "playlist was not filed");
  const auto = await call({
    method: "POST",
    path: "/api/v1/playlists",
    mutate: true,
    body: { name: "Folder auto", mode: "auto", rule: "sort:title" },
  });
  const autoPath = `/api/v1/playlists/${asString(asRecord(auto.json)["id"])}`;
  const moved = await call({ method: "PATCH", path: autoPath, mutate: true, body: { folderId } });
  assert(moved.status === 200, `playlist move answered ${moved.status}`);
  expectSchema({ operationId: "updatePlaylist", status: 200, body: moved.json });
  const unknown = await call({
    method: "PATCH",
    path: autoPath,
    mutate: true,
    body: { folderId: "01900000-0000-7000-8000-000000000000" },
  });
  assert(unknown.status === 404, `unknown folder answered ${unknown.status}`);
  expectSchema({
    operationId: "updatePlaylist",
    status: 404,
    body: unknown.json,
    contentType: "application/problem+json",
  });
  assert(asRecord(unknown.json)["code"] === "playlist_folder_not_found", "wrong folder code");

  const counted = await call({ method: "GET", path: folderPath });
  expectSchema({ operationId: "getPlaylistFolder", status: 200, body: counted.json });
  assert(asRecord(counted.json)["playlistCount"] === 2, "folder playlist count");

  const removed = await call({ method: "DELETE", path: folderPath, mutate: true });
  assert(removed.status === 204, `folder deletion answered ${removed.status}`);
  const gone = await call({ method: "GET", path: folderPath });
  assert(gone.status === 404, `deleted folder answered ${gone.status}`);
  expectSchema({
    operationId: "getPlaylistFolder",
    status: 404,
    body: gone.json,
    contentType: "application/problem+json",
  });
  const manualPath = `/api/v1/playlists/${asString(asRecord(manual.json)["id"])}`;
  for (const path of [manualPath, autoPath]) {
    const playlist = await call({ method: "GET", path });
    assert(playlist.status === 200, `playlist ${path} did not survive its folder`);
    expectSchema({ operationId: "getPlaylist", status: 200, body: playlist.json });
    assert(asRecord(playlist.json)["folderId"] === null, "playlist was not moved to the root");
  }
  const items = await call({ method: "GET", path: `${manualPath}/items` });
  const itemIds = asArray(asRecord(items.json)["items"]).map((item) =>
    asString(asRecord(item)["trackId"]),
  );
  assert(deepEqual(itemIds, [trackId]), "playlist content changed with its folder");

  for (const path of [
    manualPath,
    autoPath,
    `/api/v1/playlist-folders/${asString(asRecord(first.json)["id"])}`,
  ]) {
    const cleanup = await call({ method: "DELETE", path, mutate: true });
    assert(cleanup.status === 204, `cleanup of ${path} answered ${cleanup.status}`);
  }
});

await check("query and sorting reject hostile input with 422", async () => {
  const numeric = await call({
    method: "POST",
    path: "/api/v1/query",
    mutate: true,
    body: { query: "bpm>abc" },
  });
  assert(numeric.status === 422, `numeric query answered ${numeric.status}`);
  assert(asRecord(numeric.json)["code"] === "invalid_query", "wrong numeric error code");

  const prototypeSort = await call({ method: "GET", path: "/api/v1/tracks?sort=toString" });
  assert(prototypeSort.status === 422, `prototype sort answered ${prototypeSort.status}`);
  assert(asRecord(prototypeSort.json)["code"] === "invalid_sort", "wrong sort error code");

  const punctuation = await call({ method: "GET", path: "/api/v1/tracks?q=%21%21%21" });
  assert(punctuation.status === 200, `punctuation query answered ${punctuation.status}`);
  assert(Number(asRecord(punctuation.json)["total"]) === 0, "punctuation query returned rows");
});

await check("acquisition: local discovery and explicit request", async () => {
  const discover = await call({ method: "GET", path: "/api/v1/discover/search?q=conformance" });
  assert(discover.status === 200, `discover answered ${discover.status}`);
  expectSchema({ operationId: "discoverSearch", status: 200, body: discover.json });
  const items = asArray(asRecord(discover.json)["items"]).map(asRecord);
  assert(items.length >= 2, `expected two provider results, got ${items.length}`);

  const unavailable = await call({
    method: "GET",
    path: "/api/v1/discover/search?q=conformance&providers=qobuz",
  });
  assert(unavailable.status === 503, `qobuz discovery answered ${unavailable.status}`);

  const created = await call({
    method: "POST",
    path: "/api/v1/acquisition/requests",
    mutate: true,
    body: { provider: "local", providerId: "conformance-acq-1" },
  });
  assert(created.status === 202, `acquisition answered ${created.status}`);
  expectSchema({ operationId: "createAcquisitionRequest", status: 202, body: created.json });
  const requestId = asString(asRecord(created.json)["requestId"]);
  assert(requestId.length > 0, "missing request id");

  const finished = await waitForAcquisition(requestId);
  assert(finished["status"] === "done", `acquisition ended as ${jsonText(finished["status"])}`);
  const acquiredTrack = asString(finished["trackId"]);
  assert(acquiredTrack.length > 0, "acquisition did not produce a track");

  const duplicate = await call({
    method: "POST",
    path: "/api/v1/acquisition/requests",
    mutate: true,
    body: { provider: "local", providerId: "conformance-acq-1" },
  });
  assert(duplicate.status === 200, `duplicate answered ${duplicate.status}`);
  assert(asRecord(duplicate.json)["errorCode"] === "duplicate", "wrong duplicate code");
  assert(
    asString(asRecord(duplicate.json)["trackId"]) === acquiredTrack,
    "duplicate track mismatch",
  );
});

await check("acquisition: idempotency and ephemeral cache", async () => {
  const idempotent = { "Idempotency-Key": "conformance-idem" };
  const first = await call({
    method: "POST",
    path: "/api/v1/acquisition/requests",
    mutate: true,
    headers: idempotent,
    body: { provider: "local", providerId: "conformance-acq-2" },
  });
  assert(first.status === 202, `first idempotent answered ${first.status}`);
  const requestId = asString(asRecord(first.json)["requestId"]);
  await waitForAcquisition(requestId);

  const before = await call({ method: "GET", path: "/api/v1/acquisition/requests" });
  const beforeTotal = Number(asRecord(before.json)["total"]);
  const replay = await call({
    method: "POST",
    path: "/api/v1/acquisition/requests",
    mutate: true,
    headers: idempotent,
    body: { provider: "local", providerId: "conformance-acq-2" },
  });
  assert(replay.status === 202, `idempotent replay answered ${replay.status}`);
  assert(
    jsonText(asRecord(replay.json)["requestId"]) === requestId,
    "idempotent replay changed request",
  );
  const afterList = await call({ method: "GET", path: "/api/v1/acquisition/requests" });
  assert(
    Number(asRecord(afterList.json)["total"]) === beforeTotal,
    "idempotent replay created a second request",
  );

  const conflict = await call({
    method: "POST",
    path: "/api/v1/acquisition/requests",
    mutate: true,
    headers: { "Idempotency-Key": "conformance-idem" },
    body: { provider: "local", providerId: "conformance-acq-1" },
  });
  assert(conflict.status === 409, `idempotency conflict answered ${conflict.status}`);
  assert(
    asRecord(conflict.json)["code"] === "idempotency_conflict",
    "wrong idempotency conflict code",
  );

  const remote = await fetch(`${baseUrl}/api/v1/stream/remote/local/conformance-acq-1`, {
    headers: { cookie },
  });
  assert(remote.status === 200, `remote stream answered ${remote.status}`);
  assert((await remote.arrayBuffer()).byteLength > 0, "remote stream was empty");

  const cache = await call({ method: "GET", path: "/api/v1/cache" });
  assert(cache.status === 200, `cache answered ${cache.status}`);
  expectSchema({ operationId: "listCache", status: 200, body: cache.json });
  assert(asArray(asRecord(cache.json)["items"]).length >= 1, "cache is empty after remote stream");

  const cleared = await call({ method: "DELETE", path: "/api/v1/cache", mutate: true });
  assert(cleared.status === 200, `cache purge answered ${cleared.status}`);
  const after = await call({ method: "GET", path: "/api/v1/cache" });
  assert(asArray(asRecord(after.json)["items"]).length === 0, "cache not cleared");
});

await check("weekly mix: private response and empty history", async () => {
  const anonymous = await fetch(`${baseUrl}/api/v1/mixes/weekly`);
  assert(anonymous.status === 401, `anonymous weekly mix answered ${anonymous.status}`);
  expectSchema({
    operationId: "getWeeklyMix",
    status: 401,
    body: decodeJson(await anonymous.json()),
    contentType: "application/problem+json",
  });

  const result = await call({ method: "GET", path: "/api/v1/mixes/weekly" });
  assert(result.status === 200, `weekly mix answered ${result.status}`);
  expectSchema({ operationId: "getWeeklyMix", status: 200, body: result.json });
  const directives = result.headers
    .get("cache-control")
    ?.split(",")
    .map((part) => part.trim());
  assert(directives?.includes("private") === true, "weekly mix is not private");
  assert(directives?.includes("no-store") === true, "weekly mix is cacheable");
  const mix = asRecord(result.json);
  assert(mix["state"] === "empty", "fresh history returned a mix");
  assert(mix["reason"] === "insufficient_signal", "unexpected empty reason for fresh history");
  const start = new Date(asString(mix["weekStart"]));
  assert(
    start.getUTCDay() === 1 && start.getUTCHours() === 0,
    "weekly mix did not start on Monday UTC",
  );
  assert(
    start.getUTCMinutes() === 0 && start.getUTCSeconds() === 0,
    "week start is not midnight UTC",
  );
});

await check("recommendations: private response and no signal", async () => {
  const anonymous = await fetch(`${baseUrl}/api/v1/recommendations`);
  assert(anonymous.status === 401, `anonymous recommendations answered ${anonymous.status}`);
  expectSchema({
    operationId: "getRecommendations",
    status: 401,
    body: decodeJson(await anonymous.json()),
    contentType: "application/problem+json",
  });

  const invalid = await call({ method: "GET", path: "/api/v1/recommendations?limit=51" });
  assert(invalid.status === 422, `out of range limit answered ${invalid.status}`);
  assert(asRecord(invalid.json)["code"] === "invalid_limit", "wrong limit code");

  const result = await call({ method: "GET", path: "/api/v1/recommendations" });
  assert(result.status === 200, `recommendations answered ${result.status}`);
  expectSchema({ operationId: "getRecommendations", status: 200, body: result.json });
  const directives = result.headers
    .get("cache-control")
    ?.split(",")
    .map((part) => part.trim());
  assert(directives?.includes("private") === true, "recommendations are not private");
  assert(directives?.includes("no-store") === true, "recommendations are cacheable");
  const body = asRecord(result.json);
  assert(
    body["state"] !== "ready" || asArray(body["items"]).length >= 1,
    "a ready selection carried no track",
  );
});

await check("scrobble: threshold, settings and pending outbox", async () => {
  const below = await call({
    method: "POST",
    path: "/api/v1/scrobbles",
    mutate: true,
    body: {
      trackId,
      playedAt: "2026-01-01T00:00:00Z",
      durationPlayedMs: 1,
      source: "pwa",
    },
  });
  assert(below.status === 422, `below threshold answered ${below.status}`);
  assert(asRecord(below.json)["code"] === "below_threshold", "wrong threshold code");

  const settings = await call({
    method: "PATCH",
    path: "/api/v1/settings/scrobbling",
    mutate: true,
    body: { enabled: true, listenbrainzToken: "conformance-listenbrainz-token" },
  });
  assert(settings.status === 200, `settings answered ${settings.status}`);
  expectSchema({ operationId: "updateScrobblingSettings", status: 200, body: settings.json });
  assert(
    !JSON.stringify(settings.json).includes("conformance-listenbrainz-token"),
    "settings echoed the token",
  );

  const reached = await call({
    method: "POST",
    path: "/api/v1/scrobbles",
    mutate: true,
    body: {
      trackId,
      playedAt: "2026-01-01T00:00:01Z",
      durationPlayedMs: 100_000,
      source: "pwa",
    },
  });
  assert(reached.status === 201, `scrobble answered ${reached.status}`);
  expectSchema({ operationId: "createScrobble", status: 201, body: reached.json });

  const status = await call({ method: "GET", path: "/api/v1/settings/scrobbling" });
  expectSchema({ operationId: "getScrobblingSettings", status: 200, body: status.json });
  assert(
    Number(asRecord(status.json)["pendingScrobbles"]) >= 1,
    "offline delivery should leave the scrobble pending",
  );

  const lastfmStart = await call({
    method: "POST",
    path: "/api/v1/lastfm/auth/start",
    mutate: true,
  });
  assert(lastfmStart.status === 503, `lastfm start answered ${lastfmStart.status}`);
  assert(asRecord(lastfmStart.json)["code"] === "lastfm_not_configured", "wrong lastfm error code");
});

await check("import: YouTube Music export resolves and reports", async () => {
  const playlistsBefore = await call({ method: "GET", path: "/api/v1/playlists" });
  const beforeTotal = Number(asRecord(playlistsBefore.json)["total"]);

  const exportPath = resolve(import.meta.dirname, "../fixtures/import/ytmusic-export.json");
  const started = await call({
    method: "POST",
    path: "/api/v1/imports/ytmusic",
    mutate: true,
    body: { takeoutPath: exportPath },
  });
  assert(started.status === 202, `import answered ${started.status}`);
  expectSchema({ operationId: "importYtmusic", status: 202, body: started.json });
  const importId = asString(asRecord(started.json)["importId"]);

  let report: Schema.JsonObject = {};
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const response = await call({ method: "GET", path: `/api/v1/imports/${importId}` });
    report = asRecord(response.json);
    const status = report["status"];
    if (status === "succeeded" || status === "failed") break;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 100));
  }
  expectSchema({ operationId: "getImport", status: 200, body: report });
  assert(report["status"] === "succeeded", `import ended as ${jsonText(report["status"])}`);
  const stats = asRecord(report["stats"]);
  assert(Number(stats["resolved"]) >= 2, `resolved=${jsonText(stats["resolved"])}`);
  assert(Number(stats["skipped"]) >= 1, `skipped=${jsonText(stats["skipped"])}`);
  const unresolved = asArray(report["unresolved"]).map(asRecord);
  assert(unresolved.length >= 1, "unresolved list is empty");
  assert(asString(asRecord(unresolved[0])["reason"]).length > 0, "missing unresolved reason");

  const playlistsAfter = await call({ method: "GET", path: "/api/v1/playlists" });
  assert(
    Number(asRecord(playlistsAfter.json)["total"]) === beforeTotal + 1,
    "import did not create exactly one playlist",
  );
});

await check("plugins: list is exposed", async () => {
  const plugins = await call({ method: "GET", path: "/api/v1/plugins" });
  assert(plugins.status === 200, `plugins answered ${plugins.status}`);
  expectSchema({ operationId: "listPlugins", status: 200, body: plugins.json });
  assert(Array.isArray(asRecord(plugins.json)["items"]), "plugins items missing");
});

await check("jobs: scan job is queryable", async () => {
  const list = await call({ method: "GET", path: "/api/v1/jobs" });
  assert(list.status === 200, `jobs answered ${list.status}`);
  expectSchema({ operationId: "listJobs", status: 200, body: list.json });
  const body = asRecord(list.json);
  assert(Number(body["total"]) >= 1, "no job recorded");
  const items = asArray(body["items"]);
  const jobId = asRecord(items[0])["id"];
  const one = await call({ method: "GET", path: `/api/v1/jobs/${jsonText(jobId)}` });
  assert(one.status === 200, `job answered ${one.status}`);
  const missing = await call({
    method: "GET",
    path: "/api/v1/jobs/00000000-0000-7000-8000-000000000999",
  });
  assert(missing.status === 404, `unknown job answered ${missing.status}`);
});

interface SavedSession {
  readonly cookie: string;
  readonly csrf: string;
}

const withSession = async (session: SavedSession, run: () => Promise<void>): Promise<void> => {
  const saved = { cookie, csrf };
  cookie = session.cookie;
  csrf = session.csrf;
  try {
    await run();
  } finally {
    cookie = saved.cookie;
    csrf = saved.csrf;
  }
};

const signIn = async (username: string, password: string): Promise<SavedSession> => {
  let session: SavedSession = { cookie: "", csrf: "" };
  await withSession({ cookie: "", csrf: "" }, async () => {
    const login = await call({
      method: "POST",
      path: "/api/v1/auth/login",
      body: { username, password },
    });
    assert(login.status === 200, `login of ${username} answered ${login.status}`);
    session = { cookie, csrf };
  });
  return session;
};

const subsonicEnvelope = async (query: string): Promise<Schema.JsonObject> => {
  const response = await fetch(`${baseUrl}/rest/${query}`);
  assert(response.status === 200, `/rest/${query} answered ${response.status}`);
  return asRecord(asRecord(decodeJson(await response.json()))["subsonic-response"]);
};

const memberCredentials = { username: "conformance-member", password: "member-password" };
let memberId = "";

await check("family: the owner creates a member, a duplicate is 409", async () => {
  const created = await call({
    method: "POST",
    path: "/api/v1/users",
    mutate: true,
    body: { ...memberCredentials, displayName: "Membre" },
  });
  assert(created.status === 201, `member creation answered ${created.status}`);
  expectSchema({ operationId: "createUser", status: 201, body: created.json });
  const body = asRecord(created.json);
  assert(body["role"] === "member", "created account is not a member");
  memberId = asString(body["id"]);

  const duplicate = await call({
    method: "POST",
    path: "/api/v1/users",
    mutate: true,
    body: { username: "CONFORMANCE-MEMBER", password: "other-password" },
  });
  assert(duplicate.status === 409, `duplicate answered ${duplicate.status}`);
  expectSchema({
    operationId: "createUser",
    status: 409,
    body: duplicate.json,
    contentType: "application/problem+json",
  });
  assert(asRecord(duplicate.json)["code"] === "username_taken", "wrong duplicate code");

  const invalid = await call({
    method: "POST",
    path: "/api/v1/users",
    mutate: true,
    body: { username: "", password: "x" },
  });
  assert(invalid.status === 422, `invalid member answered ${invalid.status}`);
  expectSchema({
    operationId: "createUser",
    status: 422,
    body: invalid.json,
    contentType: "application/problem+json",
  });

  const users = await call({ method: "GET", path: "/api/v1/users" });
  expectSchema({ operationId: "listUsers", status: 200, body: users.json });
  assert(Number(asRecord(users.json)["total"]) === 2, "member missing from the account list");
});

await check("family: a member is refused admin reads and keeps its own data", async () => {
  const jobs = await call({ method: "GET", path: "/api/v1/jobs?limit=1" });
  const jobId = asString(asRecord(asArray(asRecord(jobs.json)["items"])[0])["id"]);
  const requests = await call({ method: "GET", path: "/api/v1/acquisition/requests?limit=1" });
  const requestId = asString(asRecord(asArray(asRecord(requests.json)["items"])[0])["id"]);
  const imports = await call({ method: "GET", path: "/api/v1/imports?limit=1" });
  const importId = asString(asRecord(asArray(asRecord(imports.json)["items"])[0])["id"]);
  assert(jobId.length > 0 && requestId.length > 0 && importId.length > 0, "no admin data seeded");
  const adminReads = [
    { path: "/api/v1/library/export", operationId: "exportLibrary" },
    { path: "/api/v1/jobs", operationId: "listJobs" },
    { path: `/api/v1/jobs/${jobId}`, operationId: "getJob" },
    { path: "/api/v1/imports", operationId: "listImports" },
    { path: `/api/v1/imports/${importId}`, operationId: "getImport" },
    { path: "/api/v1/acquisition/requests", operationId: "listAcquisitionRequests" },
    { path: `/api/v1/acquisition/requests/${requestId}`, operationId: "getAcquisitionRequest" },
    { path: "/api/v1/users", operationId: "listUsers" },
    { path: "/api/v1/cache", operationId: "listCache" },
  ];
  const member = await signIn(memberCredentials.username, memberCredentials.password);
  await withSession(member, async () => {
    for (const read of adminReads) {
      const refused = await call({ method: "GET", path: read.path });
      assert(refused.status === 403, `${read.path} answered ${refused.status} to a member`);
      expectSchema({
        operationId: read.operationId,
        status: 403,
        body: refused.json,
        contentType: "application/problem+json",
      });
      for (const secret of [jobId, requestId, importId]) {
        assert(!refused.text.includes(secret), `${read.path} leaked data in its refusal`);
      }
    }
    const tracks = await call({ method: "GET", path: "/api/v1/tracks?limit=1" });
    assert(tracks.status === 200, `member tracks answered ${tracks.status}`);
    expectSchema({ operationId: "listTracks", status: 200, body: tracks.json });
    const stream = await fetch(`${baseUrl}/api/v1/stream/${trackId}`, { headers: { cookie } });
    assert(stream.status === 200, `member stream answered ${stream.status}`);
    await stream.arrayBuffer();
    const favorite = await call({
      method: "PUT",
      path: `/api/v1/tracks/${trackId}/favorite`,
      mutate: true,
    });
    assert(favorite.status === 204, `member favorite answered ${favorite.status}`);
    const playlists = await call({ method: "GET", path: "/api/v1/playlists" });
    assert(Number(asRecord(playlists.json)["total"]) === 0, "member sees owner playlists");
    const views = await call({ method: "GET", path: "/api/v1/views" });
    assert(Number(asRecord(views.json)["total"]) === 0, "member sees owner views");
    const stats = await call({ method: "GET", path: "/api/v1/library/stats" });
    expectSchema({ operationId: "getLibraryStats", status: 200, body: stats.json });
    assert(asRecord(stats.json)["playlists"] === 0, "member stats count owner playlists");
    const plays = await call({ method: "GET", path: "/api/v1/scrobbles" });
    assert(Number(asRecord(plays.json)["total"]) === 0, "member sees owner plays");
  });
  const ownerTrack = await call({ method: "GET", path: `/api/v1/tracks/${trackId}` });
  assert(asRecord(ownerTrack.json)["favorite"] === false, "member favorite leaked to the owner");
  await withSession({ cookie: "", csrf: "" }, async () => {
    const anonymous = await call({ method: "GET", path: "/api/v1/jobs" });
    assert(anonymous.status === 401, `anonymous jobs answered ${anonymous.status}`);
  });
});

await check("family: a member cannot read or use the owner's playlist folders", async () => {
  const ownerFolder = await call({
    method: "POST",
    path: "/api/v1/playlist-folders",
    mutate: true,
    body: { name: "Owner only" },
  });
  assert(ownerFolder.status === 201, `owner folder answered ${ownerFolder.status}`);
  const folderPath = `/api/v1/playlist-folders/${asString(asRecord(ownerFolder.json)["id"])}`;
  const member = await signIn(memberCredentials.username, memberCredentials.password);
  await withSession(member, async () => {
    const listed = await call({ method: "GET", path: "/api/v1/playlist-folders" });
    expectSchema({ operationId: "listPlaylistFolders", status: 200, body: listed.json });
    assert(Number(asRecord(listed.json)["total"]) === 0, "member sees owner folders");
    const read = await call({ method: "GET", path: folderPath });
    assert(read.status === 404, `owner folder answered ${read.status} to a member`);
    expectSchema({
      operationId: "getPlaylistFolder",
      status: 404,
      body: read.json,
      contentType: "application/problem+json",
    });
    const playlist = await call({
      method: "POST",
      path: "/api/v1/playlists",
      mutate: true,
      body: { name: "Member playlist", folderId: asString(asRecord(ownerFolder.json)["id"]) },
    });
    assert(playlist.status === 404, `filing into owner folder answered ${playlist.status}`);
    expectSchema({
      operationId: "createPlaylist",
      status: 404,
      body: playlist.json,
      contentType: "application/problem+json",
    });
  });
  const removed = await call({ method: "DELETE", path: folderPath, mutate: true });
  assert(removed.status === 204, `owner folder cleanup answered ${removed.status}`);
});

await check("family: a password reset revokes the member session", async () => {
  const member = await signIn(memberCredentials.username, memberCredentials.password);
  let subsonicPassword = "";
  await withSession(member, async () => {
    const rotated = await call({ method: "PUT", path: "/api/v1/settings/subsonic", mutate: true });
    assert(rotated.status === 200, `member subsonic password answered ${rotated.status}`);
    subsonicPassword = asString(asRecord(rotated.json)["password"]);
  });
  const before = await subsonicEnvelope(`ping.view?f=json&apiKey=${subsonicPassword}`);
  assert(before["status"] === "ok", "member subsonic password does not authenticate");
  const reset = await call({
    method: "PATCH",
    path: `/api/v1/users/${memberId}`,
    mutate: true,
    body: { password: "member-password-2" },
  });
  assert(reset.status === 200, `password reset answered ${reset.status}`);
  expectSchema({ operationId: "updateUser", status: 200, body: reset.json });
  await withSession(member, async () => {
    const me = await call({ method: "GET", path: "/api/v1/auth/me" });
    assert(me.status === 401, `revoked member session answered ${me.status}`);
  });
  const after = await subsonicEnvelope(`ping.view?f=json&apiKey=${subsonicPassword}`);
  assert(asRecord(after["error"])["code"] === 44, "reset kept the member subsonic password");
  await signIn(memberCredentials.username, "member-password-2");
});

await check("family: deleting a member revokes it and the owner is protected", async () => {
  const member = await signIn(memberCredentials.username, "member-password-2");
  const me = await call({ method: "GET", path: "/api/v1/auth/me" });
  const ownerId = asString(asRecord(asRecord(me.json)["user"])["id"]);
  const ownerTarget = await call({
    method: "DELETE",
    path: `/api/v1/users/${ownerId}`,
    mutate: true,
  });
  assert(ownerTarget.status === 409, `owner deletion answered ${ownerTarget.status}`);
  expectSchema({
    operationId: "deleteUser",
    status: 409,
    body: ownerTarget.json,
    contentType: "application/problem+json",
  });
  assert(asRecord(ownerTarget.json)["code"] === "owner_protected", "wrong owner code");

  const deleted = await call({ method: "DELETE", path: `/api/v1/users/${memberId}`, mutate: true });
  assert(deleted.status === 204, `member deletion answered ${deleted.status}`);
  await withSession(member, async () => {
    const revoked = await call({ method: "GET", path: "/api/v1/auth/me" });
    assert(revoked.status === 401, `deleted member session answered ${revoked.status}`);
  });
  const missing = await call({ method: "DELETE", path: `/api/v1/users/${memberId}`, mutate: true });
  assert(missing.status === 404, `second deletion answered ${missing.status}`);
  expectSchema({
    operationId: "deleteUser",
    status: 404,
    body: missing.json,
    contentType: "application/problem+json",
  });
  const users = await call({ method: "GET", path: "/api/v1/users" });
  assert(Number(asRecord(users.json)["total"]) === 1, "deleted member is still listed");
});

await runSocialChecks({
  baseUrl,
  owner: { username: "conformance", password: "conformance-password" },
  check,
});

await check("api tokens: create, read, scope, full access and revoke", async () => {
  const created = await call({
    method: "POST",
    path: "/api/v1/settings/api-tokens",
    body: { name: "Conformance", scope: "read", expiresInDays: 1 },
    mutate: true,
  });
  assert(created.status === 201, `token creation answered ${created.status}`);
  expectSchema({ operationId: "createApiToken", status: 201, body: created.json });
  const token = asString(asRecord(created.json)["token"]);
  const tokenId = asString(asRecord(asRecord(created.json)["apiToken"])["id"]);

  const listed = await call({ method: "GET", path: "/api/v1/settings/api-tokens" });
  expectSchema({ operationId: "listApiTokens", status: 200, body: listed.json });
  assert(!listed.text.includes(token), "the token list echoed a token");

  const withToken = (path: string, init: RequestInit = {}) =>
    fetch(`${baseUrl}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    });
  const read = await withToken("/api/v1/tracks?limit=1");
  assert(read.status === 200, `read with a token answered ${read.status}`);
  expectSchema({ operationId: "listTracks", status: 200, body: parseJsonText(await read.text()) });

  const write = await withToken("/api/v1/playlists", {
    method: "POST",
    body: JSON.stringify({ name: "Refused", mode: "manual" }),
  });
  assert(write.status === 403, `write with a read token answered ${write.status}`);
  assert(
    asRecord(parseJsonText(await write.text()))["code"] === "insufficient_scope",
    "write with a read token is not insufficient_scope",
  );
  const users = await withToken("/api/v1/users");
  assert(users.status === 403, `a full route answered ${users.status} to a read token`);

  const createdFull = await call({
    method: "POST",
    path: "/api/v1/settings/api-tokens",
    body: {
      name: "Conformance full",
      scope: "full",
      expiresInDays: 1,
      currentPassword: "conformance-password",
    },
    mutate: true,
  });
  assert(createdFull.status === 201, `full token creation answered ${createdFull.status}`);
  const full = { authorization: `Bearer ${asString(asRecord(createdFull.json)["token"])}` };
  const me = await fetch(`${baseUrl}/api/v1/auth/me`, { headers: full });
  const meBody = parseJsonText(await me.text());
  expectSchema({ operationId: "getMe", status: 200, body: meBody });
  assert(asRecord(meBody)["csrfToken"] === null, "a token received a CSRF token");
  const allUsers = await fetch(`${baseUrl}/api/v1/users`, { headers: full });
  assert(allUsers.status === 200, `a full route answered ${allUsers.status} to a full token`);
  const fullId = asString(asRecord(asRecord(createdFull.json)["apiToken"])["id"]);
  const selfRevoked = await fetch(`${baseUrl}/api/v1/settings/api-tokens/${fullId}`, {
    method: "DELETE",
    headers: full,
  });
  assert(selfRevoked.status === 204, `a token revoking itself answered ${selfRevoked.status}`);

  const revoked = await call({
    method: "DELETE",
    path: `/api/v1/settings/api-tokens/${tokenId}`,
    mutate: true,
  });
  assert(revoked.status === 204, `token revocation answered ${revoked.status}`);
  const refused = await withToken("/api/v1/tracks?limit=1");
  assert(refused.status === 401, `a revoked token answered ${refused.status}`);
});

await check("api docs: readable contract page", async () => {
  const page = await fetch(`${baseUrl}/api/docs`);
  assert(page.status === 200, `api docs answered ${page.status}`);
  assert((await page.text()).includes("/api/v1/tracks"), "api docs do not list the tracks");
});

await check("subsonic: password, authentication modes, browse and stream", async () => {
  const empty = await call({ method: "GET", path: "/api/v1/settings/subsonic" });
  assert(empty.status === 200, `subsonic settings answered ${empty.status}`);
  expectSchema({ operationId: "getSubsonicSettings", status: 200, body: empty.json });
  assert(asRecord(empty.json)["configured"] === false, "fresh account already configured");

  const rotated = await call({ method: "PUT", path: "/api/v1/settings/subsonic", mutate: true });
  assert(rotated.status === 200, `subsonic rotate answered ${rotated.status}`);
  expectSchema({ operationId: "rotateSubsonicPassword", status: 200, body: rotated.json });
  const password = asString(asRecord(rotated.json)["password"]);
  const username = asString(asRecord(rotated.json)["username"]);
  const status = await call({ method: "GET", path: "/api/v1/settings/subsonic" });
  expectSchema({ operationId: "getSubsonicSettings", status: 200, body: status.json });
  assert(!status.text.includes(password), "subsonic settings echoed the password");

  const salt = "conformance";
  const token = createHash("md5").update(`${password}${salt}`).digest("hex");
  const tokenAuth = `u=${encodeURIComponent(username)}&t=${token}&s=${salt}`;
  for (const auth of [
    tokenAuth,
    `u=${encodeURIComponent(username)}&p=${password}`,
    `apiKey=${password}`,
  ]) {
    const ping = await subsonicEnvelope(`ping.view?f=json&${auth}`);
    assert(ping["status"] === "ok", `ping failed with ${auth.split("=")[0] ?? ""}`);
    assert(ping["openSubsonic"] === true, "ping is not flagged openSubsonic");
    assert(
      ping["version"] === "1.16.1",
      `unexpected subsonic version ${jsonText(ping["version"])}`,
    );
  }
  const wrong = await subsonicEnvelope(
    `ping.view?f=json&u=${encodeURIComponent(username)}&p=wrong`,
  );
  assert(asRecord(wrong["error"])["code"] === 40, "wrong password is not error 40");

  const xml = await fetch(`${baseUrl}/rest/ping?${tokenAuth}`);
  const xmlBody = await xml.text();
  assert(
    xmlBody.includes(
      '<subsonic-response xmlns="http://subsonic.org/restapi" status="ok" version="1.16.1"',
    ),
    "ping XML envelope is wrong",
  );

  const artists = await subsonicEnvelope(`getArtists.view?f=json&${tokenAuth}`);
  const indexes = asArray(asRecord(artists["artists"])["index"]).map(asRecord);
  const artistCount = indexes.reduce((sum, index) => sum + asArray(index["artist"]).length, 0);
  assert(artistCount >= 1, "getArtists returned no artist");

  const tokenInfo = await subsonicEnvelope(`tokenInfo.view?f=json&apiKey=${password}`);
  assert(
    asRecord(tokenInfo["tokenInfo"])["username"] === username,
    "tokenInfo returned wrong username",
  );

  const extensions = await subsonicEnvelope("getOpenSubsonicExtensions.view?f=json");
  const extNames = asArray(extensions["openSubsonicExtensions"]).map((item) =>
    asString(asRecord(item)["name"]),
  );
  assert(
    extNames.includes("indexBasedQueue") && extNames.includes("topSongsByArtistId"),
    `missing OpenSubsonic extensions: ${extNames.join(",")}`,
  );

  const rated = await subsonicEnvelope(`setRating.view?f=json&id=${trackId}&rating=4&${tokenAuth}`);
  assert(rated["status"] === "ok", "setRating failed");
  const ratedSong = await subsonicEnvelope(`getSong.view?f=json&id=${trackId}&${tokenAuth}`);
  assert(asRecord(ratedSong["song"])["userRating"] === 4, "getSong did not return userRating");
  await subsonicEnvelope(`setRating.view?f=json&id=${trackId}&rating=0&${tokenAuth}`);

  const queued = await subsonicEnvelope(
    `savePlayQueueByIndex.view?f=json&id=${trackId}&currentIndex=0&position=1500&${tokenAuth}`,
  );
  assert(queued["status"] === "ok", "savePlayQueueByIndex failed");
  const queue = await subsonicEnvelope(`getPlayQueueByIndex.view?f=json&${tokenAuth}`);
  assert(
    asRecord(queue["playQueueByIndex"])["currentIndex"] === 0,
    "getPlayQueueByIndex currentIndex mismatch",
  );
  await subsonicEnvelope(`savePlayQueue.view?f=json&${tokenAuth}`);

  const bookmarked = await subsonicEnvelope(
    `createBookmark.view?f=json&id=${trackId}&position=5000&comment=test&${tokenAuth}`,
  );
  assert(bookmarked["status"] === "ok", "createBookmark failed");
  const bookmarks = await subsonicEnvelope(`getBookmarks.view?f=json&${tokenAuth}`);
  assert(asArray(asRecord(bookmarks["bookmarks"])["bookmark"]).length === 1, "bookmark missing");
  await subsonicEnvelope(`deleteBookmark.view?f=json&id=${trackId}&${tokenAuth}`);

  const scanStatus = await subsonicEnvelope(`getScanStatus.view?f=json&${tokenAuth}`);
  assert(
    asRecord(scanStatus["scanStatus"])["folderCount"] === 1,
    "getScanStatus folderCount mismatch",
  );

  const radioCreate = await subsonicEnvelope(
    `createInternetRadioStation.view?f=json&name=FIP&streamUrl=${encodeURIComponent("https://stream.radiofrance.fr/fip/fip.m3u8")}&${tokenAuth}`,
  );
  assert(radioCreate["status"] === "ok", "createInternetRadioStation failed");
  const radios = await subsonicEnvelope(`getInternetRadioStations.view?f=json&${tokenAuth}`);
  const radioList = asArray(asRecord(radios["internetRadioStations"])["internetRadioStation"]).map(
    asRecord,
  );
  assert(radioList.length >= 1, "getInternetRadioStations empty");
  const radioId = asString(radioList[0]?.["id"]);
  await subsonicEnvelope(`deleteInternetRadioStation.view?f=json&id=${radioId}&${tokenAuth}`);

  const range = await fetch(`${baseUrl}/rest/stream.view?id=${trackId}&${tokenAuth}`, {
    headers: { range: "bytes=0-99" },
  });
  assert(range.status === 206, `subsonic stream range answered ${range.status}`);
  assert((await range.arrayBuffer()).byteLength === 100, "subsonic stream range length is wrong");

  const revoked = await call({ method: "DELETE", path: "/api/v1/settings/subsonic", mutate: true });
  assert(revoked.status === 204, `subsonic revoke answered ${revoked.status}`);
  const after = await subsonicEnvelope(`ping.view?f=json&apiKey=${password}`);
  assert(asRecord(after["error"])["code"] === 44, "revoked API key is not error 44");
});

await check("auth: logout revokes the session", async () => {
  const logout = await call({ method: "POST", path: "/api/v1/auth/logout", mutate: true });
  assert(logout.status === 204, `logout answered ${logout.status}`);
  const me = await call({ method: "GET", path: "/api/v1/auth/me" });
  assert(me.status === 401, `me after logout answered ${me.status}`);
});

const failed = results.filter((result) => !result.ok);
await mkdir(resolve(import.meta.dirname, "../report"), { recursive: true });
await writeFile(
  reportPath,
  `${JSON.stringify({ baseUrl, ranAt: new Date().toISOString(), total: results.length, failed: failed.length, results }, null, 2)}\n`,
);
process.stdout.write(`\n${results.length - failed.length}/${results.length} checks passed\n`);
process.stdout.write(`report: ${reportPath}\n`);
if (failed.length > 0) process.exitCode = 1;
