import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Effect, Layer } from "effect";
import { createCipheriv } from "node:crypto";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeBlowfishCipher } from "./blowfish.ts";
import {
  createDeezerDownloadable,
  createSoundcloudHlsDownloadable,
  createTidalDownloadable,
  decryptMqaFile,
  DownloadError,
  generateBlowfishKey,
} from "./downloadable.ts";
import { HttpClient, HttpClientError, type HttpClientShape } from "./http-client.ts";

const hex = (value: string): Buffer => Buffer.from(value, "hex");

const pattern = (length: number, seed: number): Buffer => {
  const out = Buffer.alloc(length);
  for (let i = 0; i < length; i++) out[i] = (i * 31 + seed * 17) & 0xff;
  return out;
};

const encryptCbc = (key: Buffer, iv: Buffer, plain: Buffer): Buffer => {
  const cipher = makeBlowfishCipher(key);
  const out = Buffer.alloc(plain.length);
  let previousLeft = iv.readUInt32BE(0);
  let previousRight = iv.readUInt32BE(4);
  for (let offset = 0; offset < plain.length; offset += 8) {
    const block = Buffer.alloc(8);
    block.writeUInt32BE((plain.readUInt32BE(offset) ^ previousLeft) >>> 0, 0);
    block.writeUInt32BE((plain.readUInt32BE(offset + 4) ^ previousRight) >>> 0, 4);
    const encrypted = cipher.encryptBlock(block);
    encrypted.copy(out, offset);
    previousLeft = encrypted.readUInt32BE(0);
    previousRight = encrypted.readUInt32BE(4);
  }
  return out;
};

const TIDAL_MASTER_KEY = Buffer.from("UIlTTEMmmLfGowo/UC60x2H45W6MdGgTRfo/umg4754=", "base64");

const encryptAesCtr = (key: Buffer, iv: Buffer, plain: Buffer): Buffer => {
  const cipher = createCipheriv("aes-128-ctr", key, iv);
  return Buffer.concat([cipher.update(plain), cipher.final()]);
};

const tidalSecurityToken = (contentKey: Buffer, nonce: Buffer): string => {
  const iv = hex("00112233445566778899aabbccddeeff");
  const cipher = createCipheriv("aes-256-cbc", TIDAL_MASTER_KEY, iv);
  cipher.setAutoPadding(false);
  const sealed = Buffer.concat([contentKey, nonce, Buffer.alloc(8, 0x5a)]);
  const encrypted = Buffer.concat([cipher.update(sealed), cipher.final()]);
  return Buffer.concat([iv, encrypted]).toString("base64");
};

const notStubbed = (url: string): HttpClientError =>
  new HttpClientError({ url, status: 404, message: "not stubbed" });

interface HttpStubRoutes {
  readonly texts?: Record<string, string>;
  readonly bodies?: Record<string, Buffer>;
}

interface HttpStub {
  readonly calls: ReadonlyArray<string>;
  readonly layer: Layer.Layer<HttpClient>;
}

const makeHttpStub = (routes: HttpStubRoutes): HttpStub => {
  const calls: Array<string> = [];
  const shape: HttpClientShape = {
    get: (url) => {
      calls.push(url);
      const body = routes.bodies?.[url];
      return body === undefined
        ? Effect.fail(notStubbed(url))
        : Effect.succeed(new Response(new Uint8Array(body)));
    },
    getText: (url) => {
      calls.push(url);
      const text = routes.texts?.[url];
      return text === undefined ? Effect.fail(notStubbed(url)) : Effect.succeed(text);
    },
    getJsonValue: (url) => Effect.fail(notStubbed(url)),
    post: (input) => Effect.fail(notStubbed(input.url)),
    postForm: (input) => Effect.fail(notStubbed(input.url)),
    postJsonValue: (input) => Effect.fail(notStubbed(input.url)),
    head: (url) => Effect.fail(notStubbed(url)),
    downloadToFile: (input) => {
      const url = input.url;
      const path = input.path;
      const onProgress = input.onProgress;
      calls.push(url);
      const body = routes.bodies?.[url];
      if (body === undefined) {
        return Effect.fail(new HttpClientError({ url, status: 404, message: "Not Found" }));
      }
      return Effect.tryPromise({
        try: async () => {
          await writeFile(path, body);
          onProgress?.(body.byteLength);
          return body.byteLength;
        },
        catch: (error) => new HttpClientError({ url, status: 0, message: String(error) }),
      });
    },
  };
  return { calls, layer: Layer.succeed(HttpClient, HttpClient.of(shape)) };
};

const run = <A>(
  effect: Effect.Effect<A, DownloadError, HttpClient>,
  layer: Layer.Layer<HttpClient>,
): Promise<A> => Effect.runPromise(Effect.provide(effect, layer));

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

describe("blowfish", () => {
  it("matches the published ECB vectors", () => {
    const vectors: ReadonlyArray<{ key: string; plain: string; encrypted: string }> = [
      { key: "0000000000000000", plain: "0000000000000000", encrypted: "4ef997456198dd78" },
      { key: "ffffffffffffffff", plain: "ffffffffffffffff", encrypted: "51866fd5b85ecb8a" },
      { key: "3000000000000000", plain: "1000000000000001", encrypted: "7d856f9a613063f2" },
      { key: "1111111111111111", plain: "1111111111111111", encrypted: "2466dd878b963c9d" },
      { key: "0123456789abcdef", plain: "1111111111111111", encrypted: "61f9c3802281b096" },
      { key: "fedcba9876543210", plain: "0123456789abcdef", encrypted: "0aceab0fc6a0a28d" },
      { key: "7ca110454a1a6e57", plain: "01a1d6d039776742", encrypted: "59c68245eb05282b" },
      { key: "1f08260d1ac2465e", plain: "6b056e18759f5cca", encrypted: "4a057a3b24d3977b" },
    ];
    for (const vector of vectors) {
      const cipher = makeBlowfishCipher(hex(vector.key));
      expect(cipher.encryptBlock(hex(vector.plain)).toString("hex")).toBe(vector.encrypted);
      expect(cipher.decryptBlock(hex(vector.encrypted)).toString("hex")).toBe(vector.plain);
    }
  });

  it("chains the IV when decrypting a CBC block", () => {
    const iv = hex("0001020304050607");
    const decrypted = makeBlowfishCipher(hex("0000000000000000")).decryptCbc(
      iv,
      hex("4ef997456198dd78"),
    );
    expect(decrypted.toString("hex")).toBe(iv.toString("hex"));
  });

  it("round-trips a 2048-byte payload against the test encryptor", () => {
    const key = hex("0123456789abcdef");
    const iv = hex("0001020304050607");
    const plain = pattern(2048, 3);
    const encrypted = encryptCbc(key, iv, plain);
    expect(encrypted.equals(plain)).toBe(false);
    expect(makeBlowfishCipher(key).decryptCbc(iv, encrypted).equals(plain)).toBe(true);
  });

  it("refuses a payload that is not a whole number of blocks", () => {
    expect(() =>
      makeBlowfishCipher(hex("0123456789abcdef")).decryptCbc(hex("00".repeat(8)), Buffer.alloc(12)),
    ).toThrow(/multiple of 8/);
  });

  it("decrypts the BF-CBC known-answer vector of OpenSSL and PyCryptodome", () => {
    const key = hex("6c37646b393f73683e7c77603c646f39");
    const iv = hex("0001020304050607");
    const plaintext = hex("000102030405060708090a0b0c0d0e0f1011121314151617");
    const ciphertext = hex("910df08f2b80694cd353ef02082f9fa63d3877612ddf2aa2");

    expect(makeBlowfishCipher(key).decryptCbc(iv, ciphertext).toString("hex")).toBe(
      plaintext.toString("hex"),
    );
    expect(encryptCbc(key, iv, plaintext).toString("hex")).toBe(ciphertext.toString("hex"));
  });

  it("refuses an IV that is not a single block", () => {
    expect(() =>
      makeBlowfishCipher(hex("0123456789abcdef")).decryptCbc(Buffer.alloc(16), Buffer.alloc(8)),
    ).toThrow(/IV must be 8 bytes/);
  });
});

describe("deezer blowfish key", () => {
  it("xors the md5 nibbles with the secret instead of the ascii codes", () => {
    expect(generateBlowfishKey("3135556").toString("hex")).toBe("6c37646b393f73683e7c77603c646f39");
    expect(generateBlowfishKey("12345").toString("hex")).toBe("6b3a616433327165377171643a606036");
  });
});

describe("deezer download", () => {
  let workDir = "";

  beforeEach(async () => {
    workDir = await mkdtemp(join(tmpdir(), "streamrip-downloadable-"));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  it("decrypts the first 2048 bytes of every 6144-byte chunk", async () => {
    const key = hex("6c37646b393f73683e7c77603c646f39");
    const iv = hex("0001020304050607");
    const encrypted: Array<Buffer> = [];
    const expected: Array<Buffer> = [];
    for (let group = 0; group < 4; group++) {
      const head = pattern(2048, group + 1);
      const tail = pattern(4096, group + 11);
      encrypted.push(encryptCbc(key, iv, head), tail);
      expected.push(head, tail);
    }
    const shortChunk = pattern(100, 7);
    encrypted.push(shortChunk);
    expected.push(shortChunk);

    const url = "https://cdns-preview-1.dzcdn.net/media/0/1/3135556/1-0.flac";
    const stub = makeHttpStub({ bodies: { [url]: Buffer.concat(encrypted) } });
    const downloadable = createDeezerDownloadable(url, {
      quality: 2,
      qualityToSize: [1000, 2000, 3000],
      id: "3135556",
    });
    const path = join(workDir, "track.flac");

    await run(downloadable.download(path), stub.layer);

    expect((await readFile(path)).equals(Buffer.concat(expected))).toBe(true);
    expect(stub.calls).toEqual([url]);
  });
});

describe("tidal mqa decryption", () => {
  it("decrypts AES-128-CTR with the 16-byte IV that an 8-byte PyCryptodome nonce implies", () => {
    const contentKey = hex("000102030405060708090a0b0c0d0e0f");
    const nonce = hex("a1b2c3d4e5f60718");
    const plaintext = pattern(1024, 5);
    const ciphertext = encryptAesCtr(
      contentKey,
      Buffer.concat([nonce, Buffer.alloc(8)]),
      plaintext,
    );

    expect(ciphertext.equals(plaintext)).toBe(false);
    expect(
      decryptMqaFile(ciphertext, tidalSecurityToken(contentKey, nonce)).equals(plaintext),
    ).toBe(true);
  });
});

const MANIFEST_URL = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1.m3u8?token=abc";
const MASTER_URL = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/master.m3u8?token=abc";
const SEGMENT_ONE = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1_1.flac";
const SEGMENT_TWO = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1_2.flac";
const manifest = [
  "#EXTM3U",
  "#EXT-X-VERSION:3",
  "#EXT-X-TARGETDURATION:10",
  "#EXTINF:10.0,",
  SEGMENT_ONE,
  "#EXTINF:10.0,",
  SEGMENT_TWO,
  "#EXT-X-ENDLIST",
].join("\n");

describe("tidal download", () => {
  let workDir = "";

  beforeEach(async () => {
    workDir = await mkdtemp(join(tmpdir(), "streamrip-downloadable-"));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  const segmentOne = Buffer.from("audio-one");
  const segmentTwo = Buffer.from("audio-two");

  it("downloads the manifest then every segment, and writes only audio", async () => {
    const stub = makeHttpStub({
      texts: { [MANIFEST_URL]: manifest },
      bodies: { [SEGMENT_ONE]: segmentOne, [SEGMENT_TWO]: segmentTwo },
    });
    const downloadable = createTidalDownloadable({ m3u8OrUrl: MANIFEST_URL, extension: "flac" });
    const path = join(workDir, "track.flac");

    await run(downloadable.download(path), stub.layer);

    const written = await readFile(path);
    expect(written.equals(Buffer.concat([segmentOne, segmentTwo]))).toBe(true);
    expect(written.toString("utf-8").includes("#EXTM3U")).toBe(false);
    expect(stub.calls).toEqual([MANIFEST_URL, SEGMENT_ONE, SEGMENT_TWO]);
    expect(downloadable.url).toBe(MANIFEST_URL);
    expect(await exists(`${path}.part`)).toBe(false);
  });

  it("accepts manifest content passed inline", async () => {
    const stub = makeHttpStub({
      bodies: { [SEGMENT_ONE]: segmentOne, [SEGMENT_TWO]: segmentTwo },
    });
    const path = join(workDir, "inline.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: manifest, extension: "flac" }).download(path),
      stub.layer,
    );

    expect((await readFile(path)).equals(Buffer.concat([segmentOne, segmentTwo]))).toBe(true);
    expect(stub.calls).toEqual([SEGMENT_ONE, SEGMENT_TWO]);
  });

  it("downloads a direct media URL as a single segment", async () => {
    const url = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1.flac";
    const stub = makeHttpStub({ bodies: { [url]: segmentOne } });
    const path = join(workDir, "single.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: url, extension: "flac" }).download(path),
      stub.layer,
    );

    expect((await readFile(path)).equals(segmentOne)).toBe(true);
    expect(stub.calls).toEqual([url]);
    expect(await exists(`${path}.part`)).toBe(false);
  });

  it("fails on a missing segment and leaves no file behind", async () => {
    const stub = makeHttpStub({
      texts: { [MANIFEST_URL]: manifest },
      bodies: { [SEGMENT_ONE]: segmentOne },
    });
    const path = join(workDir, "broken.flac");

    const failure = await run(
      createTidalDownloadable({ m3u8OrUrl: MANIFEST_URL, extension: "flac" }).download(path),
      stub.layer,
    ).then(
      () => null,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(DownloadError);
    expect(failure instanceof DownloadError ? failure.message : "").toContain(SEGMENT_TWO);
    expect(await exists(path)).toBe(false);
    expect(await exists(`${path}.part`)).toBe(false);
  });

  it("fails when the manifest has no segments", async () => {
    const stub = makeHttpStub({ texts: { [MANIFEST_URL]: "#EXTM3U\n#EXT-X-ENDLIST" } });
    const failure = await run(
      createTidalDownloadable({ m3u8OrUrl: MANIFEST_URL, extension: "flac" }).download(
        join(workDir, "empty.flac"),
      ),
      stub.layer,
    ).then(
      () => null,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(DownloadError);
    expect(stub.calls).toEqual([MANIFEST_URL]);
  });

  it("resolves a master playlist down to its segments instead of writing a manifest", async () => {
    const variantUrl = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1_1.m3u8?token=abc";
    const masterManifest = [
      "#EXTM3U",
      '#EXT-X-STREAM-INF:BANDWIDTH=1000000,CODECS="flac"',
      variantUrl,
      "#EXT-X-ENDLIST",
    ].join("\n");
    const stub = makeHttpStub({
      texts: { [MASTER_URL]: masterManifest, [variantUrl]: manifest },
      bodies: { [SEGMENT_ONE]: segmentOne, [SEGMENT_TWO]: segmentTwo },
    });
    const path = join(workDir, "master.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: MASTER_URL, extension: "flac" }).download(path),
      stub.layer,
    );

    const written = await readFile(path);
    expect(written.equals(Buffer.concat([segmentOne, segmentTwo]))).toBe(true);
    expect(written.toString("utf-8").includes("#EXTM3U")).toBe(false);
    expect(stub.calls).toEqual([MASTER_URL, variantUrl, SEGMENT_ONE, SEGMENT_TWO]);
  });

  it("downloads only the highest-bandwidth variant it can play, never two renditions", async () => {
    const lowVariant = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_low.m3u8?token=abc";
    const highVariant = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_high.m3u8?token=abc";
    const lowSegment = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_low_1.flac";
    const masterPlaylist = [
      "#EXTM3U",
      '#EXT-X-STREAM-INF:BANDWIDTH=640000,CODECS="flac"',
      lowVariant,
      '#EXT-X-STREAM-INF:BANDWIDTH=2304000,CODECS="flac"',
      highVariant,
      "#EXT-X-ENDLIST",
    ].join("\n");
    const lowManifest = ["#EXTM3U", "#EXTINF:10.0,", lowSegment, "#EXT-X-ENDLIST"].join("\n");
    const stub = makeHttpStub({
      texts: { [MASTER_URL]: masterPlaylist, [lowVariant]: lowManifest, [highVariant]: manifest },
      bodies: {
        [lowSegment]: Buffer.from("low rendition"),
        [SEGMENT_ONE]: segmentOne,
        [SEGMENT_TWO]: segmentTwo,
      },
    });
    const path = join(workDir, "variant.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: MASTER_URL, extension: "flac" }).download(path),
      stub.layer,
    );

    expect((await readFile(path)).equals(Buffer.concat([segmentOne, segmentTwo]))).toBe(true);
    expect(stub.calls).toEqual([MASTER_URL, highVariant, SEGMENT_ONE, SEGMENT_TWO]);
  });

  it("keeps the first variant when no declared codec can be played", async () => {
    const firstVariant = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1_1.m3u8?token=abc";
    const secondVariant = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1_2.m3u8?token=abc";
    const videoMaster = [
      "#EXTM3U",
      '#EXT-X-STREAM-INF:BANDWIDTH=900000,CODECS="hvc1.2.4.L120.B0"',
      firstVariant,
      '#EXT-X-STREAM-INF:BANDWIDTH=2400000,CODECS="hvc1.2.4.L120.B0"',
      secondVariant,
      "#EXT-X-ENDLIST",
    ].join("\n");
    const stub = makeHttpStub({
      texts: {
        [MASTER_URL]: videoMaster,
        [firstVariant]: manifest,
        [secondVariant]: manifest,
      },
      bodies: { [SEGMENT_ONE]: segmentOne, [SEGMENT_TWO]: segmentTwo },
    });
    const path = join(workDir, "fallback.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: MASTER_URL, extension: "flac" }).download(path),
      stub.layer,
    );

    expect(stub.calls).toEqual([MASTER_URL, firstVariant, SEGMENT_ONE, SEGMENT_TWO]);
  });

  it("resolves relative segment entries against the manifest URL", async () => {
    const relativeManifest = [
      "#EXTM3U",
      "#EXTINF:10.0,",
      "seg-1.flac",
      "#EXTINF:10.0,",
      "sub/seg-2.flac",
      "#EXT-X-ENDLIST",
    ].join("\n");
    const first = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/seg-1.flac";
    const second = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/sub/seg-2.flac";
    const stub = makeHttpStub({
      texts: { [MANIFEST_URL]: relativeManifest },
      bodies: { [first]: segmentOne, [second]: segmentTwo },
    });
    const path = join(workDir, "relative.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: MANIFEST_URL, extension: "flac" }).download(path),
      stub.layer,
    );

    expect((await readFile(path)).equals(Buffer.concat([segmentOne, segmentTwo]))).toBe(true);
    expect(stub.calls).toEqual([MANIFEST_URL, first, second]);
  });

  it("prefixes the init segment declared by EXT-X-MAP", async () => {
    const initUrl = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/init.mp4";
    const fmp4Manifest = [
      "#EXTM3U",
      "#EXT-X-VERSION:7",
      '#EXT-X-MAP:URI="init.mp4"',
      "#EXTINF:10.0,",
      SEGMENT_ONE,
      "#EXT-X-ENDLIST",
    ].join("\n");
    const init = Buffer.from("ftyp-init");
    const stub = makeHttpStub({
      texts: { [MANIFEST_URL]: fmp4Manifest },
      bodies: { [initUrl]: init, [SEGMENT_ONE]: segmentOne },
    });
    const path = join(workDir, "fmp4.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: MANIFEST_URL, extension: "flac" }).download(path),
      stub.layer,
    );

    expect((await readFile(path)).equals(Buffer.concat([init, segmentOne]))).toBe(true);
    expect(stub.calls).toEqual([MANIFEST_URL, initUrl, SEGMENT_ONE]);
  });

  it("treats a media file whose path contains /playlist/ as a single segment", async () => {
    const url = "https://sp-pr-fa.audio.tidal.com/playlist/1/1_1.flac";
    const stub = makeHttpStub({ bodies: { [url]: segmentOne } });
    const path = join(workDir, "playlisted.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: url, extension: "flac" }).download(path),
      stub.layer,
    );

    expect((await readFile(path)).equals(segmentOne)).toBe(true);
    expect(stub.calls).toEqual([url]);
  });

  it("recognises a manifest by its .m3u suffix", async () => {
    const url = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1.m3u?token=abc";
    const stub = makeHttpStub({
      texts: { [url]: manifest },
      bodies: { [SEGMENT_ONE]: segmentOne, [SEGMENT_TWO]: segmentTwo },
    });
    const path = join(workDir, "m3u.flac");

    await run(
      createTidalDownloadable({ m3u8OrUrl: url, extension: "flac" }).download(path),
      stub.layer,
    );

    expect((await readFile(path)).equals(Buffer.concat([segmentOne, segmentTwo]))).toBe(true);
    expect(stub.calls).toEqual([url, SEGMENT_ONE, SEGMENT_TWO]);
  });

  it("writes the decrypted audio of a CTR-encrypted rendition", async () => {
    const contentKey = hex("101112131415161718191a1b1c1d1e1f");
    const nonce = hex("0102030405060708");
    const plaintext = pattern(4096, 9);
    const ciphertext = encryptAesCtr(
      contentKey,
      Buffer.concat([nonce, Buffer.alloc(8)]),
      plaintext,
    );
    const stub = makeHttpStub({
      texts: { [MANIFEST_URL]: manifest },
      bodies: {
        [SEGMENT_ONE]: ciphertext.subarray(0, 2000),
        [SEGMENT_TWO]: ciphertext.subarray(2000),
      },
    });
    const path = join(workDir, "encrypted.flac");

    await run(
      createTidalDownloadable({
        m3u8OrUrl: MANIFEST_URL,
        extension: "flac",
        encryptionKey: tidalSecurityToken(contentKey, nonce),
        trackId: "1234",
      }).download(path),
      stub.layer,
    );

    expect((await readFile(path)).equals(plaintext)).toBe(true);
  });

  it("reports a failed directory creation as a DownloadError rather than a defect", async () => {
    const blocker = join(workDir, "blocker");
    await writeFile(blocker, "not a directory");
    const url = "https://sp-pr-fa.audio.tidal.com/mediatracks/1/1_1.flac";
    const stub = makeHttpStub({ bodies: { [url]: segmentOne } });

    const failure = await Effect.runPromise(
      Effect.provide(
        createTidalDownloadable({ m3u8OrUrl: url, extension: "flac" })
          .download(join(blocker, "track.flac"))
          .pipe(Effect.catchTag("DownloadError", (error) => Effect.succeed(error))),
        stub.layer,
      ),
    ).then(
      (value) => value,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(DownloadError);
  });
});

const SOUNDCLOUD_MANIFEST =
  "https://cf-hls-media.sndcdn.com/playlist/abc123/128k/playlist.m3u8?token=xyz";
const SOUNDCLOUD_SEGMENT = "https://cf-hls-media.sndcdn.com/media/abc123/0/segment-0.ts";

describe("soundcloud hls download", () => {
  let workDir = "";

  beforeEach(async () => {
    workDir = await mkdtemp(join(tmpdir(), "streamrip-downloadable-"));
  });

  afterEach(async () => {
    await rm(workDir, { recursive: true, force: true });
  });

  it("fetches the manifest, then writes the segments and never the manifest text", async () => {
    const segment = Buffer.from("segment audio bytes");
    const playlist = [
      "#EXTM3U",
      "#EXT-X-VERSION:6",
      "#EXT-X-TARGETDURATION:10",
      "#EXTINF:10.0,",
      SOUNDCLOUD_SEGMENT,
      "#EXT-X-ENDLIST",
    ].join("\n");
    const stub = makeHttpStub({
      texts: { [SOUNDCLOUD_MANIFEST]: playlist },
      bodies: { [SOUNDCLOUD_SEGMENT]: segment },
    });
    const path = join(workDir, "track.mp3");

    await run(createSoundcloudHlsDownloadable(SOUNDCLOUD_MANIFEST).download(path), stub.layer);

    const written = await readFile(path);
    expect(written.equals(segment)).toBe(true);
    expect(written.toString("utf-8").includes("#EXTM3U")).toBe(false);
    expect(stub.calls).toEqual([SOUNDCLOUD_MANIFEST, SOUNDCLOUD_SEGMENT]);
  });

  it("fails when the playlist carries no segment", async () => {
    const stub = makeHttpStub({ texts: { [SOUNDCLOUD_MANIFEST]: "#EXTM3U\n#EXT-X-ENDLIST" } });

    const failure = await run(
      createSoundcloudHlsDownloadable(SOUNDCLOUD_MANIFEST).download(join(workDir, "empty.mp3")),
      stub.layer,
    ).then(
      () => null,
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(DownloadError);
    expect(stub.calls).toEqual([SOUNDCLOUD_MANIFEST]);
  });
});
