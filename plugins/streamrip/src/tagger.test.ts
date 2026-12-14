import { describe, expect, it } from "vitest";
import { Effect } from "effect";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildTagPairs, tagFile } from "./tagger.ts";
import { sampleAlbum, sampleTrack } from "./test-helpers.ts";

const execFileAsync = promisify(execFile);

const intoMap = (pairs: ReadonlyArray<readonly [string, string]>): Map<string, string> =>
  new Map(pairs);

const readTags = async (path: string): Promise<Record<string, string>> => {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_entries",
    "format_tags",
    "-of",
    "json",
    path,
  ]);
  const parsed: { format?: { tags?: Record<string, string> } } = JSON.parse(stdout);
  const tags: Record<string, string> = {};
  for (const [key, value] of Object.entries(parsed.format?.tags ?? {})) {
    tags[key.toLowerCase()] = value;
  }
  return tags;
};

const hasAttachedPicture = async (path: string): Promise<boolean> => {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v",
    "error",
    "-show_streams",
    "-of",
    "json",
    path,
  ]);
  const parsed: { streams?: ReadonlyArray<{ disposition?: { attached_pic?: number } }> } =
    JSON.parse(stdout);
  return (parsed.streams ?? []).some((stream) => stream.disposition?.attached_pic === 1);
};

describe("buildTagPairs", () => {
  it("uses Vorbis comment keys with padded numbers for flac", () => {
    const tags = intoMap(buildTagPairs({ extension: "flac", meta: sampleTrack() }));
    expect(tags.get("TITLE")).toBe("Dreams");
    expect(tags.get("ALBUMARTIST")).toBe("Fleetwood Mac");
    expect(tags.get("TRACKNUMBER")).toBe("03");
    expect(tags.get("TRACKTOTAL")).toBe("12");
    expect(tags.get("DISCNUMBER")).toBe("01");
    expect(tags.get("ISRC")).toBe("USWB10100001");
    expect(tags.get("COPYRIGHT")).toBe("1977 Warner Records");
  });

  it("préfère la date de sortie complète au millésime", () => {
    const tags = intoMap(
      buildTagPairs({
        extension: "flac",
        meta: sampleTrack({ album: sampleAlbum({ date: "1977-02-04" }) }),
      }),
    );
    expect(tags.get("DATE")).toBe("1977-02-04");
  });

  it("substitue les symboles copyright", () => {
    const tags = intoMap(
      buildTagPairs({
        extension: "flac",
        meta: sampleTrack({
          album: sampleAlbum({ copyright: "(P) 1977 Warner Records (C) 1977" }),
        }),
      }),
    );
    expect(tags.get("COPYRIGHT")).toBe("℗ 1977 Warner Records © 1977");
  });

  it("écrit l'ISRC dans un conteneur mp4", () => {
    const tags = intoMap(buildTagPairs({ extension: "m4a", meta: sampleTrack() }));
    expect(tags.get("isrc")).toBe("USWB10100001");
  });

  it("uses combined track and disc numbers for ID3", () => {
    const tags = intoMap(buildTagPairs({ extension: "mp3", meta: sampleTrack() }));
    expect(tags.get("track")).toBe("3/12");
    expect(tags.get("disc")).toBe("1/1");
    expect(tags.get("album_artist")).toBe("Fleetwood Mac");
  });

  it("uses combined track and disc numbers for MP4", () => {
    const tags = intoMap(buildTagPairs({ extension: "m4a", meta: sampleTrack() }));
    expect(tags.get("track")).toBe("3/12");
    expect(tags.get("disc")).toBe("1/1");
  });

  it("drops excluded tags", () => {
    const tags = intoMap(
      buildTagPairs({ extension: "flac", meta: sampleTrack(), exclude: ["title", "tracknumber"] }),
    );
    expect(tags.has("TITLE")).toBe(false);
    expect(tags.has("TRACKNUMBER")).toBe(false);
    expect(tags.get("ARTIST")).toBe("Fleetwood Mac");
  });

  it("returns no pairs for unsupported containers", () => {
    expect(buildTagPairs({ extension: "wav", meta: sampleTrack() })).toHaveLength(0);
  });
});

describe("tagFile", () => {
  it("writes tags and embeds the cover into a flac file", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-tag-"));
    try {
      const audio = join(directory, "track.flac");
      const cover = join(directory, "cover.jpg");
      await execFileAsync("ffmpeg", [
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=0.2",
        "-c:a",
        "flac",
        "-y",
        audio,
      ]);
      await execFileAsync("ffmpeg", [
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=64x64:d=1",
        "-frames:v",
        "1",
        "-y",
        cover,
      ]);

      await Effect.runPromise(tagFile({ path: audio, meta: sampleTrack(), coverPath: cover }));

      const raw = (await readFile(audio)).toString("latin1");
      expect(raw).toContain("ALBUMARTIST=Fleetwood Mac");
      expect(raw).toContain("TRACKNUMBER=03");
      expect(raw).toContain("TRACKTOTAL=12");
      expect(raw).toContain("ISRC=USWB10100001");
      const tags = await readTags(audio);
      expect(tags["title"]).toBe("Dreams");
      expect(tags["artist"]).toBe("Fleetwood Mac");
      expect(tags["album"]).toBe("Rumours");
      expect(await hasAttachedPicture(audio)).toBe(true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it("keeps tags when the cover cannot be embedded", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-tag-"));
    try {
      const audio = join(directory, "track.mp3");
      const cover = join(directory, "not-an-image.jpg");
      await execFileAsync("ffmpeg", [
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=0.2",
        "-c:a",
        "libmp3lame",
        "-y",
        audio,
      ]);
      await rm(cover, { force: true });

      await Effect.runPromise(tagFile({ path: audio, meta: sampleTrack(), coverPath: cover }));

      const tags = await readTags(audio);
      expect(tags["title"]).toBe("Dreams");
      expect(tags["track"]).toBe("3/12");
      expect(await hasAttachedPicture(audio)).toBe(false);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }, 30_000);

  it("échoue sur un conteneur non mappé", async () => {
    const directory = await mkdtemp(join(tmpdir(), "streamrip-tag-"));
    try {
      const audio = join(directory, "track.wav");
      await writeFile(audio, "not audio");

      await expect(
        Effect.runPromise(tagFile({ path: audio, meta: sampleTrack() })),
      ).rejects.toThrow(/Unsupported container.*track\.wav/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
