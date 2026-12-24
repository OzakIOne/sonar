import { copyFile, mkdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { join } from "node:path";
import { NodeHttpPlatform, NodeHttpServer } from "@effect/platform-node";
import { Effect, Layer, ManagedRuntime } from "effect";
import { HttpRouter } from "effect/http";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { withAppServices } from "./app.ts";
import { asRecord, asRecordArray, readJsonObject } from "./test-helpers.ts";
import {
  SECRET,
  createTestApp,
  dbTracks,
  makeAudioFile,
  runScan,
  type TestApp,
} from "./test/federation-kit.ts";

interface RunningServer {
  readonly port: number;
  readonly stop: () => Promise<void>;
}

const freePort = () =>
  new Promise<number>((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });

const startServer = async (input: {
  readonly app: TestApp;
  readonly port: number;
}): Promise<RunningServer> => {
  const { app, port } = input;
  const runtime = ManagedRuntime.make(
    HttpRouter.serve(
      withAppServices({
        filename: app.filename,
        secret: SECRET,
        config: {
          inboxDir: app.inboxDir,
          libraryDir: app.libraryDir,
          cacheDir: app.cacheDir,
        },
      }),
      { disableLogger: true },
    ).pipe(
      Layer.provide(NodeHttpServer.layer(() => createServer(), { port, host: "127.0.0.1" })),
      Layer.provide(NodeHttpPlatform.layer),
    ),
  );
  await runtime.runPromise(Effect.void);
  return { port, stop: () => runtime.dispose() };
};

class Machine {
  readonly app: TestApp;
  readonly port: number;
  private running: RunningServer | null = null;

  constructor(input: { readonly app: TestApp; readonly port: number }) {
    this.app = input.app;
    this.port = input.port;
  }

  readonly url = () => `http://127.0.0.1:${this.port}`;

  readonly start = async () => {
    this.running = await startServer({ app: this.app, port: this.port });
  };

  readonly stop = async () => {
    const running = this.running;
    this.running = null;
    if (running !== null) await running.stop();
  };

  readonly call = (
    method: string,
    path: string,
    options: {
      readonly body?: unknown;
      readonly headers?: Readonly<Record<string, string>>;
    } = {},
  ) =>
    fetch(`${this.url()}${path}`, {
      method,
      headers: {
        cookie: this.app.cookie,
        "x-sonar-csrf": this.app.csrf,
        ...(options.body === undefined ? {} : { "content-type": "application/json" }),
        ...options.headers,
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });

  readonly json = async (method: string, path: string, body?: unknown) => {
    const response = await this.call(method, path, { body });
    expect(response.ok, `${method} ${path} answered ${response.status}`).toBe(true);
    return readJsonObject(response);
  };

  readonly list = async (path: string) => asRecordArray((await this.json("GET", path))["items"]);

  readonly titles = async () =>
    (await this.list("/api/v1/tracks?limit=100")).map((track) => String(track["title"])).sort();
}

const newMachine = async () => {
  const app = await createTestApp();
  await mkdir(app.inboxDir, { recursive: true });
  const machine = new Machine({ app, port: await freePort() });
  await machine.start();
  return machine;
};

const grantOn = async (machine: Machine) => {
  const created = await machine.json("POST", "/api/v1/federation/grants", { name: "reader" });
  return { token: String(created["token"]), id: String(asRecord(created["grant"])["id"]) };
};

const syncOn = async (machine: Machine, peerId: string) =>
  machine.json("POST", `/api/v1/federation/peers/${peerId}/sync`);

const link = async (input: { readonly reader: Machine; readonly source: Machine }) => {
  const grant = await grantOn(input.source);
  const peer = await input.reader.json("POST", "/api/v1/federation/peers", {
    name: "other",
    url: input.source.url(),
    token: grant.token,
  });
  const peerId = String(peer["id"]);
  await syncOn(input.reader, peerId);
  return { ...grant, peerId };
};

const trackNamed = async (machine: Machine, title: string) => {
  const track = (await machine.list("/api/v1/tracks?limit=100")).find(
    (item) => item["title"] === title,
  );
  if (track === undefined) throw new Error(`missing track ${title}`);
  return String(track["id"]);
};

describe("two Sonar servers over HTTP", () => {
  let macbook: Machine;
  let pc: Machine;

  beforeEach(async () => {
    macbook = await newMachine();
    pc = await newMachine();
    await makeAudioFile(join(macbook.app.inboxDir, "mac.flac"), "Mac Song");
    await makeAudioFile(join(pc.app.inboxDir, "pc.flac"), "PC Song");
    await runScan(macbook.app);
    await runScan(pc.app);
  });

  afterEach(async () => {
    for (const machine of [macbook, pc]) {
      await machine.stop();
      await machine.app.dispose();
      await rm(machine.app.root, { recursive: true, force: true });
    }
  });

  test("plays the other server's music while it is on, and keeps its place while it is off", async () => {
    const { peerId, token } = await link({ reader: macbook, source: pc });
    expect(await macbook.titles()).toEqual(["Mac Song", "PC Song"]);
    expect(await pc.titles()).toEqual(["PC Song"]);

    const trackId = await trackNamed(macbook, "PC Song");
    const original = await readFile(join(pc.app.inboxDir, "pc.flac"));
    const whole = await macbook.call("GET", `/api/v1/stream/${trackId}`);
    expect(whole.status).toBe(200);
    expect(Buffer.from(await whole.arrayBuffer()).equals(original)).toBe(true);
    const range = await macbook.call("GET", `/api/v1/stream/${trackId}`, {
      headers: { range: "bytes=10-29" },
    });
    expect(range.status).toBe(206);
    expect(range.headers.get("content-range")).toBe(`bytes 10-29/${original.byteLength}`);
    expect(Buffer.from(await range.arrayBuffer()).equals(original.subarray(10, 30))).toBe(true);

    const tag = await macbook.json("POST", "/api/v1/tags", {
      facet: "genre",
      slug: "rap",
      name: "Rap",
    });
    await macbook.json("PUT", `/api/v1/tracks/${trackId}/tags`, {
      assertions: [{ tagId: tag["id"] }],
    });
    const playlist = await macbook.json("POST", "/api/v1/playlists", {
      name: "Mix",
      items: [{ trackId }, { trackId: await trackNamed(macbook, "Mac Song") }],
    });

    await pc.stop();
    const unavailable = await macbook.call("GET", `/api/v1/stream/${trackId}`);
    expect(unavailable.status).toBe(503);
    expect(await readJsonObject(unavailable)).toMatchObject({ code: "peer_unavailable" });
    await syncOn(macbook, peerId);
    expect(await syncOn(macbook, peerId)).toMatchObject({ status: "offline" });
    expect(await macbook.titles()).toEqual(["Mac Song"]);

    await pc.start();
    expect(await syncOn(macbook, peerId)).toMatchObject({ status: "online", tracks: 1 });
    expect(await trackNamed(macbook, "PC Song")).toBe(trackId);
    const tags = await macbook.list(`/api/v1/tracks/${trackId}/tags`);
    expect(tags.map((item) => asRecord(item["tag"])["id"])).toContain(tag["id"]);
    const items = await macbook.list(`/api/v1/playlists/${String(playlist["id"])}/items`);
    expect(items[0]?.["trackId"]).toBe(trackId);

    const overview = JSON.stringify(await macbook.json("GET", "/api/v1/federation"));
    expect(overview).not.toContain(token);
    expect((await readFile(macbook.app.filename)).includes(token)).toBe(false);
  });

  test("hides albums and artists of a server that is off", async () => {
    await rm(join(macbook.app.inboxDir, "mac.flac"));
    await runScan(macbook.app);
    await rm(join(pc.app.inboxDir, "pc.flac"));
    await makeAudioFile(join(pc.app.inboxDir, "solo.flac"), "Solo Song", {
      artist: "Remote Only",
      album: "Remote Album",
    });
    await runScan(pc.app);
    const { peerId } = await link({ reader: macbook, source: pc });
    const albumTitles = async () =>
      (await macbook.list("/api/v1/albums?limit=100")).map((album) => album["title"]);
    const artistNames = async () =>
      (await macbook.list("/api/v1/artists?limit=100")).map((artist) => artist["name"]);
    expect(await albumTitles()).toContain("Remote Album");
    expect(await artistNames()).toContain("Remote Only");

    await pc.stop();
    await syncOn(macbook, peerId);
    await syncOn(macbook, peerId);
    expect(await albumTitles()).not.toContain("Remote Album");
    expect(await artistNames()).not.toContain("Remote Only");
    expect(await albumTitles()).toContain("Local Album");
  });

  test("links both ways without sending a server its own music", async () => {
    const forward = await link({ reader: macbook, source: pc });
    const backward = await link({ reader: pc, source: macbook });
    expect(await syncOn(macbook, forward.peerId)).toMatchObject({ tracks: 1 });
    expect(await syncOn(pc, backward.peerId)).toMatchObject({ tracks: 1 });
    expect(await macbook.titles()).toEqual(["Mac Song", "PC Song"]);
    expect(await pc.titles()).toEqual(["Mac Song", "PC Song"]);
  });

  test("shows a file held by both once, and falls back to the peer when the local file goes", async () => {
    const localCopy = join(macbook.app.inboxDir, "shared.flac");
    await copyFile(join(pc.app.inboxDir, "pc.flac"), localCopy);
    await runScan(macbook.app);
    const { peerId } = await link({ reader: macbook, source: pc });
    expect(await macbook.titles()).toEqual(["Mac Song", "PC Song"]);
    expect(await syncOn(macbook, peerId)).toMatchObject({ tracks: 1, duplicates: 1 });
    const albums = await macbook.list("/api/v1/albums?limit=100");
    expect(albums.map((album) => album["trackCount"])).toEqual([2]);

    const localId = await trackNamed(macbook, "PC Song");
    await rm(localCopy);
    await runScan(macbook.app);
    expect(await macbook.titles()).toEqual(["Mac Song", "PC Song"]);
    const remoteId = await trackNamed(macbook, "PC Song");
    expect(remoteId).not.toBe(localId);
    const played = await macbook.call("GET", `/api/v1/stream/${remoteId}`);
    expect(played.status).toBe(200);
    await played.arrayBuffer();
  });

  test("keeps imported tracks through a local scan and a change on the other server", async () => {
    const { peerId } = await link({ reader: macbook, source: pc });
    const before = await dbTracks(macbook.app.filename);
    await runScan(macbook.app);
    expect(await dbTracks(macbook.app.filename)).toEqual(before);

    await makeAudioFile(join(pc.app.inboxDir, "new.flac"), "New Song");
    await runScan(pc.app);
    const trackId = await trackNamed(macbook, "PC Song");
    expect(await syncOn(macbook, peerId)).toMatchObject({ tracks: 2 });
    expect(await macbook.titles()).toEqual(["Mac Song", "New Song", "PC Song"]);
    expect(await trackNamed(macbook, "PC Song")).toBe(trackId);
  });

  test("limits a federation token to reading, until it is revoked", async () => {
    const { token, id, peerId } = await link({ reader: macbook, source: pc });
    const withToken = (method: string, path: string) =>
      fetch(`${pc.url()}${path}`, { method, headers: { authorization: `Bearer ${token}` } });
    expect((await withToken("GET", "/api/v1/federation/catalog")).status).toBe(200);
    for (const path of [
      "/api/v1/tracks",
      "/api/v1/auth/me",
      "/api/v1/users",
      "/api/v1/federation",
      "/api/v1/playlists",
    ]) {
      expect((await withToken("GET", path)).status, path).toBe(401);
    }
    expect((await withToken("POST", "/api/v1/federation/grants")).status).toBe(401);
    expect((await pc.call("GET", "/api/v1/federation/catalog")).status).toBe(401);

    expect((await pc.call("DELETE", `/api/v1/federation/grants/${id}`)).status).toBe(204);
    expect((await withToken("GET", "/api/v1/federation/catalog")).status).toBe(401);
    expect(await syncOn(macbook, peerId)).toMatchObject({ status: "unauthorized" });
    expect(await macbook.titles()).toEqual(["Mac Song"]);
  });
});
