import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FetchLike } from "@sonar/api-client";
import { CsrfEnvelope } from "@sonar/api-client/schemas";
import {
  createWebHandler,
  databaseLayer,
  runMigrations,
  type AppOptions,
  type PluginHostShape,
} from "@sonar/server-effect/testing";
import {
  applyLocale,
  bootstrapSession,
  flushQueueSave,
  makeAppRouterLayer,
  notifyAuthBroadcast,
  QueryClient,
  reloadWebRuntime,
  Router,
  RouterView,
  Scene,
  SceneError,
  toastsLayer,
  Window,
} from "@sonar/web/testing";
import { Deferred, Effect, Exit, Schema, Scope } from "effect";
import { SqlClient } from "effect/sql";
import { onTestFinished } from "vitest";
import { TestClock } from "effect/testing";
import { HtmlLocator } from "effect/ui/html/testing";
import { Locator } from "effect/ui/testing";
import { makeSigilPlay, type SonarAppPlay } from "./sigil-play.ts";

await applyLocale("fr");

export const OWNER_CREDENTIALS = {
  username: "owner",
  password: "correct horse",
} as const;

const SEED_AT = "2026-01-01T00:00:00Z";

interface SeedTrack {
  readonly id: string;
  readonly albumId: string;
  readonly title: string;
  readonly trackNo: number;
  readonly durationMs: number;
  readonly format: "flac" | "m4a";
  readonly artistIds: ReadonlyArray<string>;
}

const ARTISTS = [
  { id: "00000000-0000-7000-8000-000000000101", name: "QB9", sort: "QB9" },
  { id: "00000000-0000-7000-8000-000000000102", name: "Nekfeu", sort: "Nekfeu" },
  { id: "00000000-0000-7000-8000-000000000103", name: "Étienne", sort: "Etienne" },
  { id: "00000000-0000-7000-8000-000000000104", name: "The Midnight", sort: "Midnight, The" },
] as const;

const ALBUMS = [
  {
    id: "00000000-0000-7000-8000-000000000201",
    title: "Nuit Blanche",
    sort: "Nuit Blanche",
    year: 2023,
    artistId: ARTISTS[0].id,
  },
  {
    id: "00000000-0000-7000-8000-000000000202",
    title: "Salle Commune",
    sort: "Salle Commune",
    year: 2019,
    artistId: ARTISTS[2].id,
  },
  {
    id: "00000000-0000-7000-8000-000000000203",
    title: "Late Night Drive",
    sort: "Late Night Drive",
    year: 2025,
    artistId: ARTISTS[3].id,
  },
] as const;

const TRACKS: ReadonlyArray<SeedTrack> = [
  {
    id: "00000000-0000-7000-8000-000000000301",
    albumId: ALBUMS[0].id,
    title: "Nuit Blanche",
    trackNo: 1,
    durationMs: 185_000,
    format: "flac",
    artistIds: [ARTISTS[0].id, ARTISTS[1].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000302",
    albumId: ALBUMS[0].id,
    title: "Salle Commune",
    trackNo: 2,
    durationMs: 192_000,
    format: "flac",
    artistIds: [ARTISTS[0].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000303",
    albumId: ALBUMS[0].id,
    title: "Ça va",
    trackNo: 3,
    durationMs: 170_000,
    format: "flac",
    artistIds: [ARTISTS[0].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000304",
    albumId: ALBUMS[0].id,
    title: "Nuit Blanche (Remix)",
    trackNo: 4,
    durationMs: 205_000,
    format: "flac",
    artistIds: [ARTISTS[0].id, ARTISTS[2].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000305",
    albumId: ALBUMS[1].id,
    title: "Matin",
    trackNo: 1,
    durationMs: 164_000,
    format: "m4a",
    artistIds: [ARTISTS[2].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000306",
    albumId: ALBUMS[1].id,
    title: "Train",
    trackNo: 2,
    durationMs: 178_000,
    format: "m4a",
    artistIds: [ARTISTS[2].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000307",
    albumId: ALBUMS[1].id,
    title: "Pluie",
    trackNo: 3,
    durationMs: 181_000,
    format: "m4a",
    artistIds: [ARTISTS[2].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000308",
    albumId: ALBUMS[1].id,
    title: "Matin (Live)",
    trackNo: 4,
    durationMs: 210_000,
    format: "m4a",
    artistIds: [ARTISTS[2].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000309",
    albumId: ALBUMS[2].id,
    title: "Drive",
    trackNo: 1,
    durationMs: 220_000,
    format: "flac",
    artistIds: [ARTISTS[3].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000310",
    albumId: ALBUMS[2].id,
    title: "Neon",
    trackNo: 2,
    durationMs: 198_000,
    format: "flac",
    artistIds: [ARTISTS[3].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000311",
    albumId: ALBUMS[2].id,
    title: "Neon (Remix)",
    trackNo: 3,
    durationMs: 204_000,
    format: "flac",
    artistIds: [ARTISTS[3].id],
  },
  {
    id: "00000000-0000-7000-8000-000000000312",
    albumId: ALBUMS[2].id,
    title: "Roads",
    trackNo: 4,
    durationMs: 230_000,
    format: "flac",
    artistIds: [ARTISTS[3].id],
  },
];

const seedLibrary = (filename: string) =>
  Effect.gen(function* () {
    yield* runMigrations;
    const sql = yield* SqlClient.SqlClient;
    for (const artist of ARTISTS) {
      yield* sql`INSERT INTO artists (id, name, sort_name, added_at, updated_at)
        VALUES (${artist.id}, ${artist.name}, ${artist.sort}, ${SEED_AT}, ${SEED_AT})`;
    }
    for (const album of ALBUMS) {
      yield* sql`INSERT INTO albums (id, title, sort_title, year, release_date, release_type, added_at, updated_at)
        VALUES (${album.id}, ${album.title}, ${album.sort}, ${album.year}, ${`${album.year}-05-21`}, 'album', ${SEED_AT}, ${SEED_AT})`;
      yield* sql`INSERT INTO album_artists (album_id, artist_id, position, role)
        VALUES (${album.id}, ${album.artistId}, 0, 'primary')`;
    }
    for (const track of TRACKS) {
      yield* sql`INSERT INTO tracks (id, title, album_id, track_no, disc_no, duration_ms, path, format, size_bytes, added_at, updated_at)
        VALUES (${track.id}, ${track.title}, ${track.albumId}, ${track.trackNo}, 1, ${track.durationMs},
                ${`/fixtures/${track.id}.${track.format}`}, ${track.format}, 1024, ${SEED_AT}, ${SEED_AT})`;
      for (let index = 0; index < track.artistIds.length; index += 1) {
        const artistId = track.artistIds[index];
        if (artistId === undefined) continue;
        yield* sql`INSERT INTO track_artists (track_id, artist_id, position, role)
          VALUES (${track.id}, ${artistId}, ${index}, ${index === 0 ? "primary" : "featured"})`;
      }
    }
  }).pipe(Effect.provide(databaseLayer({ filename })));

export interface MemoryStorage extends Storage {
  readonly data: Map<string, string>;
  failGet: boolean;
  failSet: boolean;
  failRemove: ((key: string) => boolean) | boolean;
}

export const makeMemoryStorage = (): MemoryStorage => {
  const data = new Map<string, string>();
  const storage: MemoryStorage = {
    data,
    failGet: false,
    failSet: false,
    failRemove: false,
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    key(index: number) {
      return Array.from(data.keys())[index] ?? null;
    },
    getItem(key: string) {
      if (storage.failGet) throw new DOMException("Denied", "SecurityError");
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (storage.failSet) throw new DOMException("Quota exceeded", "QuotaExceededError");
      data.set(key, String(value));
    },
    removeItem(key: string) {
      const denied =
        typeof storage.failRemove === "function" ? storage.failRemove(key) : storage.failRemove;
      if (denied) throw new DOMException("Denied", "SecurityError");
      data.delete(key);
    },
  };
  return storage;
};

export interface FakeAudioRecord {
  readonly src: string;
  readonly paused: boolean;
  readonly muted: boolean;
  readonly volume: number;
  readonly currentTime: number;
  readonly duration: number;
  readonly dispatch: (event: string) => void;
}

export interface FakeAudioController {
  readonly AudioClass: unknown;
  readonly instances: Array<FakeAudioRecord>;
  readonly streams: Array<string>;
  readonly mediaSession: {
    playbackState: MediaSessionPlaybackState;
    metadata: { title?: string; artist?: string; album?: string } | null;
  };
  readonly active: () => FakeAudioRecord | undefined;
  readonly emitEnded: () => void;
}

export const makeFakeAudio = (): FakeAudioController => {
  const instances: Array<FakeAudioRecord> = [];
  const streams: Array<string> = [];
  const mediaSession = {
    playbackState: "none" as MediaSessionPlaybackState,
    metadata: null as { title?: string; artist?: string; album?: string } | null,
    setActionHandler: () => undefined,
    setPositionState: () => undefined,
  };

  class FakeAudioElement implements FakeAudioRecord {
    private _src = "";
    paused = true;
    ended = false;
    muted = false;
    volume = 1;
    currentTime = 0;
    duration = 185;
    playbackRate = 1;
    preload = "metadata";
    crossOrigin: string | null = null;
    readyState = 4;
    buffered = {
      length: 1,
      start: () => 0,
      end: () => this.duration,
    };
    private readonly listeners = new Map<string, Set<() => void>>();

    constructor() {
      instances.push(this);
    }

    get src(): string {
      return this._src;
    }

    set src(value: string) {
      this._src = value;
      this.ended = false;
      if (value.includes("/api/v1/stream/")) streams.push(value);
      this.currentTime = 0;
      queueMicrotask(() => {
        if (this._src === value && value.length > 0) {
          this.dispatch("loadedmetadata");
          this.dispatch("canplay");
          this.dispatch("canplaythrough");
        }
      });
    }

    addEventListener(type: string, listener: () => void): void {
      let set = this.listeners.get(type);
      if (set === undefined) {
        set = new Set();
        this.listeners.set(type, set);
      }
      set.add(listener);
    }

    removeEventListener(type: string, listener: () => void): void {
      this.listeners.get(type)?.delete(listener);
    }

    dispatch(type: string): void {
      for (const listener of Array.from(this.listeners.get(type) ?? [])) {
        listener();
      }
    }

    load(): void {
      this.readyState = 4;
    }

    removeAttribute(name: string): void {
      if (name === "src") this._src = "";
    }

    play(): Promise<void> {
      this.paused = false;
      this.ended = false;
      this.dispatch("play");
      this.dispatch("playing");
      return Promise.resolve();
    }

    pause(): void {
      if (this.paused) return;
      this.paused = true;
      this.dispatch("pause");
    }
  }

  return {
    AudioClass: FakeAudioElement,
    instances,
    streams,
    mediaSession,
    active: () =>
      instances.find((item) => !item.paused && item.src.length > 0) ??
      [...instances].reverse().find((item) => item.src.length > 0) ??
      instances.at(-1),
    emitEnded: () => {
      const current =
        instances.find((item) => !item.paused && item.src.length > 0) ??
        instances.find((item) => item.src.length > 0);
      if (current instanceof FakeAudioElement) {
        current.ended = true;
        current.paused = true;
      }
      current?.dispatch("ended");
    },
  };
};

export interface FakeNotificationEntry {
  readonly title: string;
  readonly body: string;
  readonly tag: string;
  readonly silent: boolean;
}

export interface FakeNotificationsController {
  readonly NotificationClass: unknown;
  permission: NotificationPermission;
  onRequest: NotificationPermission;
  requests: number;
  readonly sent: Array<FakeNotificationEntry>;
}

export const makeFakeNotifications = (
  options: {
    readonly initial?: NotificationPermission;
    readonly onRequest?: NotificationPermission;
  } = {},
): FakeNotificationsController => {
  const state: {
    permission: NotificationPermission;
    onRequest: NotificationPermission;
    requests: number;
    readonly sent: Array<FakeNotificationEntry>;
  } = {
    permission: options.initial ?? "default",
    onRequest: options.onRequest ?? "granted",
    requests: 0,
    sent: [],
  };

  class FakeNotification {
    static get permission(): NotificationPermission {
      return state.permission;
    }
    static async requestPermission(): Promise<NotificationPermission> {
      state.requests += 1;
      state.permission = state.onRequest;
      return state.permission;
    }
    onclick: (() => void) | null = null;
    close(): void {}
    constructor(title: string, init?: NotificationOptions) {
      state.sent.push({
        title,
        body: init?.body ?? "",
        tag: init?.tag ?? "",
        silent: Boolean(init?.silent),
      });
    }
  }

  return {
    get permission() {
      return state.permission;
    },
    set permission(value: NotificationPermission) {
      state.permission = value;
    },
    get onRequest() {
      return state.onRequest;
    },
    set onRequest(value: NotificationPermission) {
      state.onRequest = value;
    },
    get requests() {
      return state.requests;
    },
    sent: state.sent,
    NotificationClass: FakeNotification,
  };
};

export interface RouteIntercept {
  readonly match: (url: URL, method: string) => boolean;
  readonly handle: (request: Request, proceed: () => Promise<Response>) => Promise<Response>;
  remaining: number;
}

export interface CookieJarFetch {
  readonly fetch: FetchLike;
  readonly cookies: Map<string, string>;
  readonly requests: Array<{ readonly method: string; readonly url: string }>;
  readonly intercept: (
    match: (url: URL, method: string) => boolean,
    handle: (request: Request, proceed: () => Promise<Response>) => Promise<Response>,
    options?: { readonly times?: number },
  ) => () => void;
  readonly clearIntercepts: () => void;
  readonly clearCookies: () => void;
  readonly rawRequest: (path: string, init?: RequestInit) => Promise<Response>;
}

const normalizeUrl = (input: string | URL | Request): URL => {
  const raw = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const url =
    raw.startsWith("http://") || raw.startsWith("https://")
      ? new URL(raw)
      : new URL(raw, "http://sonar.test");
  if (url.pathname.startsWith("/sonar-api/")) {
    url.pathname = url.pathname.slice("/sonar-api".length);
  }
  return url;
};

const applySetCookies = (cookies: Map<string, string>, response: Response): void => {
  const headers = response.headers.getSetCookie();
  for (const header of headers) {
    const parts = header.split(";").map((part) => part.trim());
    const pair = parts[0];
    if (pair === undefined) continue;
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const expired = parts.some((part) => /^max-age=0$/i.test(part));
    if (expired || value.length === 0) cookies.delete(name);
    else cookies.set(name, value);
  }
};

export const makeCookieJarFetch = (
  handler: (request: Request) => Promise<Response>,
): CookieJarFetch => {
  const cookies = new Map<string, string>();
  const intercepts: Array<RouteIntercept> = [];
  const requests: Array<{ readonly method: string; readonly url: string }> = [];

  const cookieHeader = (): string | undefined => {
    if (cookies.size === 0) return undefined;
    return Array.from(cookies.entries())
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  };

  const buildRequest = (input: string | URL | Request, init?: RequestInit): Request => {
    const url = normalizeUrl(input);
    const headers = new Headers(input instanceof Request ? input.headers : undefined);
    if (init?.headers !== undefined) {
      new Headers(init.headers).forEach((value, key) => {
        headers.set(key, value);
      });
    }
    const existingCookie = cookieHeader();
    if (existingCookie !== undefined && !headers.has("cookie")) {
      headers.set("cookie", existingCookie);
    }
    const method = init?.method ?? (input instanceof Request ? input.method : "GET");
    const requestInit: RequestInit = { method, headers };
    if (init?.body !== undefined && init.body !== null) requestInit.body = init.body;
    if (init?.signal !== undefined && init.signal !== null) requestInit.signal = init.signal;
    return new Request(url.href, requestInit);
  };

  const execute: FetchLike = async (input, init) => {
    const request = buildRequest(input, init);
    const url = new URL(request.url);
    requests.push({ method: request.method, url: `${url.pathname}${url.search}` });

    const callBackend = async (): Promise<Response> => {
      const response = await handler(request);
      applySetCookies(cookies, response);
      return response;
    };

    const matchedIndex = intercepts.findIndex((entry) => entry.match(url, request.method));
    if (matchedIndex === -1) return callBackend();

    const matched = intercepts[matchedIndex];
    if (matched === undefined) return callBackend();
    if (Number.isFinite(matched.remaining)) {
      matched.remaining -= 1;
      if (matched.remaining <= 0) intercepts.splice(matchedIndex, 1);
    }
    const response = await matched.handle(request, callBackend);
    applySetCookies(cookies, response);
    return response;
  };

  return {
    fetch: execute,
    cookies,
    requests,
    intercept(match, handle, options) {
      const entry: RouteIntercept = {
        match,
        handle,
        remaining: options?.times ?? Number.POSITIVE_INFINITY,
      };
      intercepts.push(entry);
      return () => {
        const index = intercepts.indexOf(entry);
        if (index >= 0) intercepts.splice(index, 1);
      };
    },
    clearIntercepts() {
      intercepts.length = 0;
    },
    clearCookies() {
      cookies.clear();
    },
    rawRequest(path, init) {
      return execute(path, init);
    },
  };
};

export interface SonarBackend {
  readonly filename: string;
  readonly handler: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly csrfFor: (credentials: {
    readonly username: string;
    readonly password: string;
  }) => Promise<{ readonly jar: CookieJarFetch; readonly csrfToken: string }>;
}

export const startSonarBackend = async (
  options: {
    readonly plugins?: PluginHostShape;
    readonly config?: AppOptions["config"];
    readonly seedOwner?: boolean;
  } = {},
): Promise<SonarBackend> => {
  const filename = join(tmpdir(), `sonar-web-e2e-${randomUUID()}.db`);
  await Effect.runPromise(seedLibrary(filename));
  const web = createWebHandler({
    filename,
    secret: "sonar-web-e2e-secret",
    ...(options.plugins === undefined ? {} : { plugins: options.plugins }),
    ...(options.config === undefined ? {} : { config: options.config }),
  });

  if (options.seedOwner !== false) {
    const setup = await web.handler(
      new Request("http://sonar.test/api/v1/auth/setup", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(OWNER_CREDENTIALS),
      }),
    );
    if (!setup.ok) {
      await web.dispose();
      throw new Error(`Owner setup failed: ${setup.status} ${await setup.text()}`);
    }
  }

  return {
    filename,
    handler: web.handler,
    async dispose() {
      await web.dispose();
      await rm(filename, { force: true });
      await rm(`${filename}-wal`, { force: true });
      await rm(`${filename}-shm`, { force: true });
    },
    async csrfFor(credentials) {
      const jar = makeCookieJarFetch(web.handler);
      const login = await jar.rawRequest("/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(credentials),
      });
      if (!login.ok) throw new Error(`Login failed: ${login.status} ${await login.text()}`);
      const payload = Schema.decodeUnknownSync(CsrfEnvelope)(await login.json());
      return { jar, csrfToken: payload.csrfToken };
    },
  };
};

export interface Gate {
  readonly wait: Promise<void>;
  readonly open: () => void;
}

export const makeGate = (): Gate => {
  const deferred = Effect.runSync(Deferred.make<void>());
  return {
    wait: Effect.runPromise(Deferred.await(deferred)),
    open: () => {
      Effect.runSync(Deferred.succeed(deferred, undefined));
    },
  };
};

const yieldTick = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 5);
  });

export type { SonarAppPlay } from "./sigil-play.ts";

export interface SonarRouterView {
  readonly location: () => { readonly url: string };
}

export interface AppSession {
  readonly play: () => SonarAppPlay;
  readonly router: () => SonarRouterView;
  readonly jar: CookieJarFetch;
  readonly storage: MemoryStorage;
  readonly audio: FakeAudioController;
  readonly notifications: FakeNotificationsController;
  readonly clipboard: { text: string };
  readonly settle: () => Promise<void>;
  readonly waitFor: <A>(
    check: () => A | Promise<A>,
    options?: { readonly timeoutMs?: number },
  ) => Promise<A>;
  readonly goto: (url: string) => Promise<void>;
  readonly signIn: (credentials?: {
    readonly username: string;
    readonly password: string;
  }) => Promise<void>;
  readonly reload: (url?: string) => Promise<void>;
  readonly broadcastAuthChange: () => Promise<void>;
  readonly dispose: () => Promise<void>;
}

export interface MemoryCacheStorage {
  readonly open: (name: string) => Promise<{
    readonly match: (key: string | URL | Request) => Promise<Response | undefined>;
    readonly put: (key: string | URL | Request, response: Response) => Promise<void>;
    readonly delete: (key: string | URL | Request) => Promise<boolean>;
    readonly keys: () => Promise<ReadonlyArray<Request>>;
  }>;
  readonly delete: (name: string) => Promise<boolean>;
}

export const makeMemoryCaches = (): MemoryCacheStorage => {
  const buckets = new Map<string, Map<string, Response>>();
  const keyOf = (input: string | URL | Request): string =>
    typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return {
    async open(name) {
      let bucket = buckets.get(name);
      if (bucket === undefined) {
        bucket = new Map();
        buckets.set(name, bucket);
      }
      const target = bucket;
      return {
        async match(input) {
          return target.get(keyOf(input))?.clone();
        },
        async put(input, response) {
          target.set(keyOf(input), response.clone());
        },
        async delete(input) {
          return target.delete(keyOf(input));
        },
        async keys() {
          return Array.from(target.keys()).map(
            (key) => new Request(new URL(key, "http://sonar.test")),
          );
        },
      };
    },
    async delete(name) {
      return buckets.delete(name);
    },
  };
};

const installGlobals = (options: {
  readonly fetch: FetchLike;
  readonly storage: MemoryStorage;
  readonly audio: FakeAudioController;
  readonly notifications: FakeNotificationsController;
  readonly clipboard: { text: string };
  readonly caches: MemoryCacheStorage;
}) => {
  const prevFetch = globalThis.fetch;
  const prevStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const prevAudio = Object.getOwnPropertyDescriptor(globalThis, "Audio");
  const prevNotification = Object.getOwnPropertyDescriptor(globalThis, "Notification");
  const prevMediaMetadata = Object.getOwnPropertyDescriptor(globalThis, "MediaMetadata");
  const prevCaches = Object.getOwnPropertyDescriptor(globalThis, "caches");
  const prevClipboard = Object.getOwnPropertyDescriptor(globalThis.navigator, "clipboard");
  const prevMediaSession = Object.getOwnPropertyDescriptor(globalThis.navigator, "mediaSession");

  globalThis.fetch = options.fetch;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: options.storage,
  });
  Object.defineProperty(globalThis, "Audio", {
    configurable: true,
    writable: true,
    value: options.audio.AudioClass,
  });
  Object.defineProperty(globalThis, "Notification", {
    configurable: true,
    writable: true,
    value: options.notifications.NotificationClass,
  });
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    writable: true,
    value: options.caches,
  });
  Object.defineProperty(globalThis, "MediaMetadata", {
    configurable: true,
    writable: true,
    value: class FakeMediaMetadata {
      readonly title: string;
      readonly artist: string;
      readonly album: string;
      constructor(init?: { title?: string; artist?: string; album?: string }) {
        this.title = init?.title ?? "";
        this.artist = init?.artist ?? "";
        this.album = init?.album ?? "";
      }
    },
  });
  Object.defineProperty(globalThis.navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: async (text: string) => {
        options.clipboard.text = text;
      },
      readText: async () => options.clipboard.text,
    },
  });
  Object.defineProperty(globalThis.navigator, "mediaSession", {
    configurable: true,
    value: options.audio.mediaSession,
  });

  const restoreDescriptor = (
    target: object,
    key: string,
    previous: PropertyDescriptor | undefined,
  ): void => {
    if (previous === undefined) {
      Object.defineProperty(target, key, { configurable: true, writable: true, value: undefined });
      return;
    }
    Object.defineProperty(target, key, previous);
  };

  return () => {
    globalThis.fetch = prevFetch;
    restoreDescriptor(globalThis, "localStorage", prevStorage);
    restoreDescriptor(globalThis, "Audio", prevAudio);
    restoreDescriptor(globalThis, "Notification", prevNotification);
    restoreDescriptor(globalThis, "MediaMetadata", prevMediaMetadata);
    restoreDescriptor(globalThis, "caches", prevCaches);
    restoreDescriptor(globalThis.navigator, "clipboard", prevClipboard);
    restoreDescriptor(globalThis.navigator, "mediaSession", prevMediaSession);
  };
};

const domGlobalNames = [
  "window",
  "document",
  "location",
  "Node",
  "Element",
  "HTMLElement",
  "HTMLInputElement",
  "HTMLTextAreaElement",
  "HTMLSelectElement",
  "HTMLButtonElement",
  "HTMLOptionElement",
  "HTMLOptGroupElement",
  "HTMLFormElement",
  "HTMLFieldSetElement",
  "HTMLDialogElement",
  "HTMLDetailsElement",
  "HTMLAnchorElement",
  "HTMLMediaElement",
  "HTMLAudioElement",
  "HTMLVideoElement",
  "HTMLImageElement",
  "HTMLCanvasElement",
  "Text",
  "Comment",
  "DocumentFragment",
  "Document",
  "NodeList",
  "HTMLCollection",
  "SVGElement",
  "Event",
  "CustomEvent",
  "KeyboardEvent",
  "InputEvent",
  "MouseEvent",
  "PointerEvent",
  "DragEvent",
  "FocusEvent",
  "SubmitEvent",
  "ErrorEvent",
  "MutationObserver",
  "DOMRect",
  "getComputedStyle",
  "requestAnimationFrame",
  "cancelAnimationFrame",
  "ResizeObserver",
] as const;

interface InstalledDomGlobals {
  readonly restore: () => void;
}

let activeDomGlobals: InstalledDomGlobals | null = null;
let domRefCount = 0;

const installDomGlobals = (): InstalledDomGlobals => {
  if (activeDomGlobals !== null) return activeDomGlobals;
  const window = new Window({ url: "http://localhost:3000/" });
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const name of domGlobalNames) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    const value =
      name === "window"
        ? window
        : name === "document"
          ? window.document
          : name === "location"
            ? window.location
            : Reflect.get(window, name);
    if (value !== undefined) {
      Object.defineProperty(globalThis, name, {
        configurable: true,
        writable: true,
        value,
      });
    }
  }
  const installed: InstalledDomGlobals = {
    restore: () => {
      for (const [name, descriptor] of previous) {
        if (descriptor === undefined) Reflect.deleteProperty(globalThis, name);
        else Object.defineProperty(globalThis, name, descriptor);
      }
    },
  };
  activeDomGlobals = installed;
  return installed;
};

const acquireDomGlobals = (): void => {
  domRefCount += 1;
  installDomGlobals();
};

const releaseDomGlobals = (): void => {
  domRefCount = Math.max(0, domRefCount - 1);
  if (domRefCount === 0 && activeDomGlobals !== null) {
    activeDomGlobals.restore();
    activeDomGlobals = null;
  }
};

export const mountSonarApp = async (
  backend: SonarBackend,
  options: {
    readonly url?: string;
    readonly jar?: CookieJarFetch;
    readonly storage?: MemoryStorage;
    readonly notifications?: FakeNotificationsController;
  } = {},
): Promise<AppSession> => {
  const jar = options.jar ?? makeCookieJarFetch(backend.handler);
  const storage = options.storage ?? makeMemoryStorage();
  const audio = makeFakeAudio();
  const notifications = options.notifications ?? makeFakeNotifications();
  const clipboard = { text: "" };
  const caches = makeMemoryCaches();
  const restoreGlobals = installGlobals({
    fetch: jar.fetch,
    storage,
    audio,
    notifications,
    clipboard,
    caches,
  });

  let currentScope: Scope.Closeable | null = null;
  let currentPlay: SonarAppPlay | null = null;
  let currentRouter: SonarRouterView | null = null;
  let currentSettle: Effect.Effect<void, SceneError> = Effect.void;
  let currentNavigate: ((href: string) => Effect.Effect<void, SceneError>) | null = null;

  const mountAt = async (url: string): Promise<void> => {
    acquireDomGlobals();
    await reloadWebRuntime();
    void bootstrapSession();

    const scope = Effect.runSync(Scope.make());
    const built = await Effect.runPromise(
      Effect.gen(function* () {
        yield* TestClock.setTime(Date.now());
        const scene = yield* Scene.make(RouterView(), {
          url,
          layers: [QueryClient.layer, toastsLayer, makeAppRouterLayer()],
        });
        const router = yield* scene.run(Router.use((value) => Effect.succeed(value)));
        const routerView: SonarRouterView = {
          location: () => {
            const location = router.location();
            return { url: `${location.pathname}${location.search}${location.hash}` };
          },
        };
        const play = makeSigilPlay(scene);
        return {
          play,
          router: routerView,
          settle: play.expectIgnored(),
          navigate: (href: string) => scene.navigate(href).pipe(Effect.asVoid),
        };
      }).pipe(Scope.provide(scope), Effect.provide(TestClock.layer())),
    );

    currentScope = scope;
    currentPlay = built.play;
    currentRouter = built.router;
    currentSettle = built.settle;
    currentNavigate = built.navigate;
  };

  const unmount = async (): Promise<void> => {
    if (currentScope !== null) {
      await Effect.runPromise(Scope.close(currentScope, Exit.void));
      currentScope = null;
    }
    currentPlay = null;
    currentRouter = null;
    currentSettle = Effect.void;
    currentNavigate = null;
  };

  await mountAt(options.url ?? "/login");

  const settle = async (): Promise<void> => {
    await Effect.runPromise(currentSettle);
    await yieldTick();
    await Effect.runPromise(currentSettle);
  };

  const waitFor = async <A>(
    check: () => A | Promise<A>,
    waitOptions: { readonly timeoutMs?: number } = {},
  ): Promise<A> => {
    const deadline = Date.now() + (waitOptions.timeoutMs ?? 3_000);
    let lastError: unknown;
    while (Date.now() < deadline) {
      await Effect.runPromise(currentSettle);
      try {
        return await check();
      } catch (error) {
        lastError = error;
        await yieldTick();
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  };

  const getPlay = () => {
    if (currentPlay === null) throw new Error("App not mounted");
    return currentPlay;
  };

  const getRouter = () => {
    if (currentRouter === null) throw new Error("App not mounted");
    return currentRouter;
  };

  const goto = async (url: string): Promise<void> => {
    if (currentNavigate === null) throw new Error("App not mounted");
    await Effect.runPromise(currentNavigate(url));
    await settle();
  };

  const signIn = async (
    credentials: { readonly username: string; readonly password: string } = OWNER_CREDENTIALS,
  ): Promise<void> => {
    await waitFor(() =>
      Effect.runPromise(getPlay().expect(HtmlLocator.label("Identifiant")).toExist()),
    );
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* getPlay().type(HtmlLocator.label("Identifiant"), credentials.username);
        yield* getPlay().type(HtmlLocator.label("Mot de passe"), credentials.password);
        yield* getPlay().click(HtmlLocator.role("button", { name: "Se connecter" }));
      }),
    );
    await waitFor(() =>
      Effect.runPromise(
        getPlay()
          .expect(HtmlLocator.role("heading", { name: "Accueil" }))
          .toExist(),
      ),
    );
  };

  const reload = async (url?: string): Promise<void> => {
    const target = url ?? getRouter().location().url;
    flushQueueSave();
    await unmount();
    await mountAt(target);
  };

  const broadcastAuthChange = async (): Promise<void> => {
    await notifyAuthBroadcast();
    await settle();
  };

  let disposed = false;
  const dispose = async (): Promise<void> => {
    if (disposed) return;
    disposed = true;
    try {
      flushQueueSave();
      await unmount();
      await reloadWebRuntime();
    } finally {
      restoreGlobals();
      releaseDomGlobals();
    }
  };
  onTestFinished(dispose);

  return {
    play: getPlay,
    router: getRouter,
    jar,
    storage,
    audio,
    notifications,
    clipboard,
    settle,
    waitFor,
    goto,
    signIn,
    reload,
    broadcastAuthChange,
    dispose,
  };
};

export const nth = (locator: Locator.Locator, index: number): Locator.Locator =>
  Locator.make(`${locator.description}[${index}]`, (root) => {
    const match = locator.all(root)[index];
    return match === undefined ? [] : [match];
  });

export { HtmlLocator, Locator };
