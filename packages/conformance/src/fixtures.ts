import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

interface TrackFixture {
  readonly album: string;
  readonly albumArtist: string;
  readonly artist: string;
  readonly title: string;
  readonly track: number;
  readonly year: number;
  readonly genre: string;
  readonly extension: "flac" | "m4a";
  readonly cover: boolean;
}

const tracks: ReadonlyArray<TrackFixture> = [
  {
    album: "Nuit Blanche",
    albumArtist: "QB9",
    artist: "QB9 & Nekfeu",
    title: "Nuit Blanche",
    track: 1,
    year: 2023,
    genre: "Rap FR",
    extension: "flac",
    cover: true,
  },
  {
    album: "Nuit Blanche",
    albumArtist: "QB9",
    artist: "QB9",
    title: "Salle Commune",
    track: 2,
    year: 2023,
    genre: "Rap FR",
    extension: "flac",
    cover: false,
  },
  {
    album: "Nuit Blanche",
    albumArtist: "QB9",
    artist: "QB9",
    title: "Ça va",
    track: 3,
    year: 2023,
    genre: "Rap FR",
    extension: "flac",
    cover: false,
  },
  {
    album: "Nuit Blanche",
    albumArtist: "QB9",
    artist: "QB9 & Étienne",
    title: "Nuit Blanche (Remix)",
    track: 4,
    year: 2023,
    genre: "Rap FR",
    extension: "flac",
    cover: false,
  },
  {
    album: "Salle Commune",
    albumArtist: "Étienne",
    artist: "Étienne",
    title: "Matin",
    track: 1,
    year: 2019,
    genre: "Chanson",
    extension: "m4a",
    cover: false,
  },
  {
    album: "Salle Commune",
    albumArtist: "Étienne",
    artist: "Étienne",
    title: "Train",
    track: 2,
    year: 2019,
    genre: "Chanson",
    extension: "m4a",
    cover: false,
  },
  {
    album: "Salle Commune",
    albumArtist: "Étienne",
    artist: "Étienne",
    title: "Pluie",
    track: 3,
    year: 2019,
    genre: "Chanson",
    extension: "m4a",
    cover: false,
  },
  {
    album: "Salle Commune",
    albumArtist: "Étienne",
    artist: "Étienne",
    title: "Matin (Live)",
    track: 4,
    year: 2019,
    genre: "Chanson",
    extension: "m4a",
    cover: false,
  },
  {
    album: "Late Night Drive",
    albumArtist: "The Midnight",
    artist: "The Midnight",
    title: "Drive",
    track: 1,
    year: 2025,
    genre: "Synthwave",
    extension: "flac",
    cover: false,
  },
  {
    album: "Late Night Drive",
    albumArtist: "The Midnight",
    artist: "The Midnight",
    title: "Neon",
    track: 2,
    year: 2025,
    genre: "Synthwave",
    extension: "flac",
    cover: false,
  },
  {
    album: "Late Night Drive",
    albumArtist: "The Midnight",
    artist: "The Midnight",
    title: "Neon (Remix)",
    track: 3,
    year: 2025,
    genre: "Synthwave",
    extension: "flac",
    cover: false,
  },
  {
    album: "Late Night Drive",
    albumArtist: "The Midnight",
    artist: "The Midnight",
    title: "Roads",
    track: 4,
    year: 2025,
    genre: "Synthwave",
    extension: "flac",
    cover: false,
  },
];

const run = (args: ReadonlyArray<string>): Promise<void> =>
  new Promise((resolvePromise, reject) => {
    execFile(process.env["SONAR_FFMPEG"] ?? "ffmpeg", [...args], (error) => {
      if (error) reject(error);
      else resolvePromise();
    });
  });

const root = resolve(import.meta.dirname, "../fixtures/library");

await Promise.all(
  tracks.map(async (fixture) => {
    const directory = join(root, fixture.albumArtist, `${fixture.year} - ${fixture.album}`);
    await mkdir(directory, { recursive: true });
    const target = join(
      directory,
      `${String(fixture.track).padStart(2, "0")} ${fixture.title}.${fixture.extension}`,
    );
    const metadata = [
      "-metadata",
      `title=${fixture.title}`,
      "-metadata",
      `artist=${fixture.artist}`,
      "-metadata",
      `album=${fixture.album}`,
      "-metadata",
      `album_artist=${fixture.albumArtist}`,
      "-metadata",
      `track=${fixture.track}`,
      "-metadata",
      `date=${fixture.year}-05-21`,
      "-metadata",
      `genre=${fixture.genre}`,
    ];
    const codec = fixture.extension === "flac" ? ["-c:a", "flac"] : ["-c:a", "aac", "-b:a", "128k"];
    if (fixture.cover) {
      await run([
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=3",
        "-f",
        "lavfi",
        "-i",
        "color=c=red:s=64x64:d=1",
        "-map",
        "0:a",
        "-map",
        "1:v",
        "-c:v",
        "mjpeg",
        "-disposition:v",
        "attached_pic",
        ...codec,
        ...metadata,
        "-y",
        target,
      ]);
    } else {
      await run([
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=3",
        ...codec,
        ...metadata,
        "-y",
        target,
      ]);
    }
    process.stdout.write(`fixture ${target}\n`);
  }),
);

await writeFile(
  join(resolve(import.meta.dirname, "../fixtures"), "manifest.json"),
  `${JSON.stringify({ tracks: tracks.length, albums: 3, artists: 4 }, null, 2)}\n`,
);

const acquisitionRoot = resolve(import.meta.dirname, "../fixtures/acquisition");
await mkdir(acquisitionRoot, { recursive: true });
interface ProviderEntry {
  readonly providerId: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string;
  readonly durationMs: number;
  readonly file: string;
}

const providerEntries: Array<ProviderEntry> = [];
for (const [index, entry] of [
  { providerId: "conformance-acq-1", title: "Conformance Acquired", artist: "QB9" },
  { providerId: "conformance-acq-2", title: "Conformance Second", artist: "QB9" },
].entries()) {
  const path = join(acquisitionRoot, `${entry.providerId}.flac`);
  await run([
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    `sine=frequency=${600 + index * 60}:duration=1`,
    "-c:a",
    "flac",
    "-metadata",
    `title=${entry.title}`,
    "-metadata",
    `artist=${entry.artist}`,
    "-metadata",
    "album=Conformance Acquisition",
    "-y",
    path,
  ]);
  providerEntries.push({
    providerId: entry.providerId,
    title: entry.title,
    artist: entry.artist,
    album: "Conformance Acquisition",
    durationMs: 1000,
    file: path,
  });
}
const importRoot = resolve(import.meta.dirname, "../fixtures/import");
await mkdir(importRoot, { recursive: true });
const importPath = join(importRoot, "ytmusic-export.json");
await writeFile(
  importPath,
  `${JSON.stringify(
    {
      playlists: [
        {
          name: "Conformance import",
          tracks: [
            { title: "Nuit Blanche", artist: "QB9", album: "Nuit Blanche", isrc: null },
            { title: "Nuit Blanche (Remix)", artist: "QB9" },
            { title: "Inconnu", artist: "Personne" },
          ],
        },
      ],
    },
    null,
    2,
  )}\n`,
);
process.stdout.write(`generated import export ${importPath}\n`);

const manifestPath = join(acquisitionRoot, "manifest.json");
await writeFile(manifestPath, `${JSON.stringify(providerEntries, null, 2)}\n`);
process.stdout.write(`generated ${tracks.length} fixtures in ${root}\n`);
process.stdout.write(`generated acquisition manifest ${manifestPath}\n`);
