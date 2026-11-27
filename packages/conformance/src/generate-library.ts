import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const args = process.argv.slice(2);
const argument = (name: string, fallback: string): string => {
  const index = args.indexOf(`--${name}`);
  const value = index === -1 ? undefined : args[index + 1];
  return value ?? fallback;
};

const total = Number(argument("tracks", "10000"));
const root = argument("out", "/tmp/sonar-arena/library");
const perAlbum = Number(argument("per-album", "10"));

const chunk = (id: string, payload: Buffer): Buffer => {
  const header = Buffer.alloc(8);
  header.write(id, 0, "ascii");
  header.writeUInt32LE(payload.length, 4);
  const padding = payload.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([header, payload, padding]);
};

const infoChunk = (tags: ReadonlyArray<readonly [string, string]>): Buffer => {
  const entries = tags.map(([id, value]) => {
    const payload = Buffer.from(`${value}\0`, "utf8");
    return chunk(id, payload);
  });
  return chunk("LIST", Buffer.concat([Buffer.from("INFO", "ascii"), ...entries]));
};

const wav = (input: {
  readonly artist: string;
  readonly album: string;
  readonly title: string;
  readonly track: string;
  readonly date: string;
  readonly genre: string;
  readonly seed: number;
}): Buffer => {
  const sampleRate = 8000;
  const samples = 800;
  const data = Buffer.alloc(samples * 2);
  for (let index = 0; index < samples; index += 1) {
    const value = Math.round(Math.sin(((index + input.seed) / 8) * Math.PI) * 800);
    data.writeInt16LE(value, index * 2);
  }
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(1, 0);
  fmt.writeUInt16LE(1, 2);
  fmt.writeUInt32LE(sampleRate, 4);
  fmt.writeUInt32LE(sampleRate * 2, 8);
  fmt.writeUInt16LE(2, 12);
  fmt.writeUInt16LE(16, 14);
  const info = infoChunk([
    ["IART", input.artist],
    ["IPRD", input.album],
    ["INAM", input.title],
    ["ITRK", input.track],
    ["ICRD", input.date],
    ["IGNR", input.genre],
  ]);
  const body = Buffer.concat([
    Buffer.from("WAVE", "ascii"),
    chunk("fmt ", fmt),
    info,
    chunk("data", data),
  ]);
  const header = Buffer.alloc(8);
  header.write("RIFF", 0, "ascii");
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
};

const albums = Math.ceil(total / perAlbum);
for (let index = 0; index < total; index += 1) {
  const albumIndex = Math.floor(index / perAlbum);
  const albumArtist = `Arena Artist ${String(albumIndex % 40).padStart(2, "0")}`;
  const album = `Arena Album ${String(albumIndex).padStart(4, "0")}`;
  const directory = join(root, albumArtist, `2024 - ${album}`);
  if (index % perAlbum === 0) await mkdir(directory, { recursive: true });
  const target = join(
    directory,
    `${String((index % perAlbum) + 1).padStart(2, "0")} Track ${index}.wav`,
  );
  await writeFile(
    target,
    wav({
      artist: albumArtist,
      album,
      title: `Track ${index}`,
      track: String((index % perAlbum) + 1),
      date: "2024-03-01",
      genre: index % 2 === 0 ? "Rap FR" : "Synthwave",
      seed: index,
    }),
  );
  if (index % 1000 === 0) process.stdout.write(`generated ${index}/${total}\n`);
}
process.stdout.write(`generated ${total} tracks in ${albums} albums at ${root}\n`);
