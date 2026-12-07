#!/usr/bin/env node
import { parseArgs } from "node:util";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { PluginContext, PluginStorage } from "../../../packages/contract/src/plugin.ts";
import plugin from "../plugin.ts";
import { decodeConfig } from "./config.ts";
import { defaultConfig, type StreamripConfig } from "./types.ts";

const USAGE = `rip - streamrip port for sonar

Usage:
  rip url <url...> [--quality N] [--codec NAME] [--folder PATH] [--no-db]
  rip file <path> [options]
  rip id <source> <mediaType> <id> [options]
  rip search <source> <mediaType> <query> [--num-results N] [--output-file PATH]
  rip lastfm <playlist-url> [--source NAME]
  rip repair
  rip database <list|clear-downloads|clear-failed|remove-failed> [id]
  rip config <show|path|reset|set> [json]
  rip sources
  rip --help | --version

Options:
  --config PATH   Configuration file (default: $XDG_CONFIG_HOME/streamrip/config.json)
  --quality N     Maximum quality 0-4
  --codec NAME    Convert to flac, alac, opus, mp3, vorbis, or aac
  --folder PATH   Download folder
  --no-db         Ignore the downloaded-tracks database
`;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const configPath = (override?: string): string => {
  if (override !== undefined && override.length > 0) return override;
  const env = process.env["STREAMRIP_CONFIG"];
  if (env !== undefined && env.length > 0) return env;
  const base = process.env["XDG_CONFIG_HOME"] ?? join(homedir(), ".config");
  return join(base, "streamrip", "config.json");
};

const downloadsFolderDefault = (): string => join(process.cwd(), "downloads");

const readConfigFile = async (path: string): Promise<StreamripConfig> => {
  const text = await readFile(path, "utf8").catch(() => null);
  if (text === null) return defaultConfig(downloadsFolderDefault());
  try {
    const parsed: unknown = JSON.parse(text);
    return decodeConfig(isRecord(parsed) ? parsed["config"] : undefined, downloadsFolderDefault());
  } catch {
    return defaultConfig(downloadsFolderDefault());
  }
};

const writeConfigFile = async (path: string, config: StreamripConfig): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ config }, null, 2)}\n`);
};

const withOverrides = (
  config: StreamripConfig,
  overrides: {
    readonly folder?: string;
    readonly quality?: number;
    readonly noDb?: boolean;
  },
): StreamripConfig => {
  const patch: Record<string, unknown> = { ...config };
  if (overrides.folder !== undefined) patch["downloadsFolder"] = overrides.folder;
  if (overrides.quality !== undefined) {
    patch["defaultQuality"] = overrides.quality;
    if (config.qobuz !== undefined)
      patch["qobuz"] = { ...config.qobuz, quality: overrides.quality };
    if (config.tidal !== undefined)
      patch["tidal"] = { ...config.tidal, quality: overrides.quality };
    if (config.deezer !== undefined)
      patch["deezer"] = { ...config.deezer, quality: overrides.quality };
    if (config.soundcloud !== undefined) {
      patch["soundcloud"] = { ...config.soundcloud, quality: overrides.quality };
    }
  }
  if (overrides.noDb === true) {
    patch["database"] = { ...config.database, downloadsEnabled: false };
  }
  return decodeConfig(patch, overrides.folder ?? config.downloadsFolder);
};

const makeStorage = (input: {
  readonly path: string;
  readonly config: StreamripConfig;
  readonly persist: boolean;
}): PluginStorage => ({
  read: async () => ({ config: input.config }),
  write: async (value) => {
    if (!input.persist) return;
    const stored = isRecord(value) ? value["config"] : value;
    const config = decodeConfig(stored, input.config.downloadsFolder);
    await writeConfigFile(input.path, config);
  },
});

const makeContext = (storage: PluginStorage): PluginContext => ({
  storage,
  log: (message) => process.stderr.write(`${message}\n`),
  userId: "cli",
  username: "cli",
  role: "owner",
});

const print = (value: unknown): void => {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
};

const fail = (message: string): number => {
  process.stderr.write(`${message}\n`);
  return 1;
};

const isFailure = (value: unknown): boolean =>
  isRecord(value) &&
  (typeof value["error"] === "string" ||
    value["status"] === "failed" ||
    (Array.isArray(value["results"]) &&
      value["results"].some((item) => isRecord(item) && item["status"] === "failed")));

const splitConfigFlag = (args: ReadonlyArray<string>): { args: string[]; config?: string } => {
  const rest: string[] = [];
  let config: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const current = args[index];
    if (current === "--config") {
      config = args[index + 1];
      index += 1;
      continue;
    }
    if (current !== undefined) rest.push(current);
  }
  return { args: rest, ...(config !== undefined ? { config } : {}) };
};

const options = {
  quality: { type: "string" as const },
  codec: { type: "string" as const },
  folder: { type: "string" as const },
  "no-db": { type: "boolean" as const },
  "num-results": { type: "string" as const },
  "output-file": { type: "string" as const },
  source: { type: "string" as const },
  help: { type: "boolean" as const },
};

const parseOptions = (args: ReadonlyArray<string>) =>
  parseArgs({ args: [...args], options, allowPositionals: true, strict: false }).values;

const parseQuality = (raw: string | undefined): number | undefined => {
  if (raw === undefined) return undefined;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value >= 0 && value <= 4 ? value : undefined;
};

const main = async (): Promise<number> => {
  const split = splitConfigFlag(process.argv.slice(2));
  const [command, ...rest] = split.args;
  if (command === undefined || command === "--help" || command === "help") {
    process.stdout.write(USAGE);
    return 0;
  }
  if (command === "--version" || command === "version") {
    process.stdout.write("streamrip 2.2.0 (typescript port)\n");
    return 0;
  }

  const path = configPath(split.config);
  const stored = await readConfigFile(path);
  const values = parseOptions(rest);
  const folder = typeof values.folder === "string" ? values.folder : undefined;
  const quality = parseQuality(typeof values.quality === "string" ? values.quality : undefined);
  const noDb = values["no-db"] === true;
  const config = withOverrides(stored, {
    ...(folder !== undefined ? { folder } : {}),
    ...(quality !== undefined ? { quality } : {}),
    ...(noDb ? { noDb } : {}),
  });
  const persist = command === "config";
  const context = makeContext(makeStorage({ path, config, persist }));

  switch (command) {
    case "url": {
      if (rest.length === 0) return fail("rip url needs at least one URL");
      const result = await plugin.actions.download({ urls: rest }, context);
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "file": {
      const target = rest[0];
      if (target === undefined) return fail("rip file needs a path");
      const result = await plugin.actions.file({ path: target }, context);
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "id": {
      const [source, mediaType, id, ...extra] = rest;
      if (source === undefined || mediaType === undefined || id === undefined || extra.length > 0) {
        return fail("rip id needs <source> <mediaType> <id>");
      }
      const result = await plugin.actions.id(
        { source, mediaType, id, ...(quality !== undefined ? { quality } : {}) },
        context,
      );
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "search": {
      const [source, mediaType, query, ...extra] = rest;
      if (
        source === undefined ||
        mediaType === undefined ||
        query === undefined ||
        extra.length > 0
      ) {
        return fail("rip search needs <source> <mediaType> <query>");
      }
      const limit = Number.parseInt(
        typeof values["num-results"] === "string" ? values["num-results"] : "20",
        10,
      );
      const result = await plugin.actions.search(
        { source, mediaType, query, limit: Number.isFinite(limit) ? limit : 20 },
        context,
      );
      const outputFile = values["output-file"];
      if (typeof outputFile === "string") {
        await writeFile(outputFile, `${JSON.stringify(result, null, 2)}\n`);
        process.stderr.write(`wrote ${outputFile}\n`);
        return 0;
      }
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "lastfm": {
      const target = rest[0];
      if (target === undefined) return fail("rip lastfm needs a playlist URL");
      const source = typeof values.source === "string" ? values.source : undefined;
      const result = await plugin.actions.download(
        { url: target, ...(source !== undefined ? { source } : {}) },
        context,
      );
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "repair": {
      const result = await plugin.actions.repair({}, context);
      print(result);
      return isRecord(result) && typeof result["remaining"] === "number" && result["remaining"] > 0
        ? 1
        : 0;
    }
    case "database": {
      const [op, id, ...extra] = rest;
      if (op === undefined || extra.length > 0) {
        return fail("rip database needs <list|clear-downloads|clear-failed|remove-failed> [id]");
      }
      const result = await plugin.actions.database(
        { op, ...(id !== undefined ? { id } : {}) },
        context,
      );
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "config": {
      const [action, payload, ...extra] = rest;
      if (action === undefined || action === "show") {
        const result = await plugin.actions.config(undefined, context);
        print(result);
        return 0;
      }
      if (action === "path") {
        process.stdout.write(`${path}\n`);
        return 0;
      }
      if (action === "reset") {
        await writeConfigFile(path, defaultConfig(downloadsFolderDefault()));
        process.stderr.write(`reset ${path}\n`);
        return 0;
      }
      if (action === "set") {
        if (payload === undefined || extra.length > 0)
          return fail("rip config set needs a JSON object");
        let patch: unknown;
        try {
          patch = JSON.parse(payload);
        } catch {
          return fail("rip config set expects valid JSON");
        }
        if (!isRecord(patch)) return fail("rip config set expects a JSON object");
        const result = await plugin.actions.config({ patch }, context);
        print(result);
        return 0;
      }
      return fail(`unknown config action: ${action}`);
    }
    case "sources": {
      const result = await plugin.actions.sources({}, context);
      print(result);
      return 0;
    }
    default:
      return fail(`unknown command: ${command}\n\n${USAGE}`);
  }
};

const code = await main().catch((error: unknown) =>
  fail(error instanceof Error ? error.message : String(error)),
);
process.exitCode = code;
