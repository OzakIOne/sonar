#!/usr/bin/env node
import { Predicate, Schema } from "effect";
import { spawnSync } from "node:child_process";
import { parseArgs, type ParseArgsOptionsConfig } from "node:util";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type {
  PluginActionHandler,
  PluginContext,
  PluginJson,
  PluginStorage,
} from "../../../packages/contract/src/plugin.ts";
import plugin from "../plugin.ts";
import {
  decodeConfigResult,
  defaultDownloadsFolder,
  maxQuality,
  type ConfigDecodeResult,
} from "./config.ts";
import { asJsonArray, asJsonObject } from "./json.ts";
import { pluginJsonOf } from "./plugin-json.ts";
import { defaultConfig, defaultSearchLimit, type StreamripConfig } from "./types.ts";

const USAGE = `rip - streamrip port for sonar

Usage:
  rip [options] url <url...>
  rip [options] file <path>
  rip [options] id <source> <mediaType> <id>
  rip [options] search <source> <mediaType> <query> [--first | --output-file PATH]
  rip [options] lastfm <playlist-url> [--source NAME] [--fallback-source NAME]
  rip [options] repair
  rip [options] database <list|browse|clear-downloads|clear-failed>
  rip [options] database remove-failed <source> <mediaType> <id>
  rip [options] config <show|path|open|reset|set> [json]
  rip [options] login <source> [credential options]
  rip [options] sources
  rip --help | --version

Options, before or after the command:
  --config PATH          Configuration file (default: $XDG_CONFIG_HOME/streamrip/config.json)
  -q, --quality N        Maximum quality 0-${maxQuality}
  -c, --codec NAME       Convert to flac, alac, opus, mp3, vorbis, or aac
  -f, --folder PATH      Download folder
  -n, --num-results N    Maximum number of search results (default: 100)
  -o, --output-file PATH Write search results to a file
  -ndb, --no-db          Ignore the downloaded-tracks database
  --no-ssl-verify        Accepted for compatibility; certificate checks stay on

Login options (values fall back to STREAMRIP_* environment variables):
  --email, --password    Qobuz account, or --app-id and --secrets
  --arl                  Deezer ARL cookie
  --access-token, --refresh-token, --user-id, --country-code   Tidal tokens
  --client-id, --app-version                                   SoundCloud app credentials
`;

export interface CliStreams {
  readonly out: (text: string) => void;
  readonly err: (text: string) => void;
}

export interface CliActions {
  readonly download: PluginActionHandler;
  readonly file: PluginActionHandler;
  readonly id: PluginActionHandler;
  readonly search: PluginActionHandler;
  readonly repair: PluginActionHandler;
  readonly database: PluginActionHandler;
  readonly config: PluginActionHandler;
  readonly sources: PluginActionHandler;
  readonly login: PluginActionHandler;
}

const messageOf = <E>(error: E): string => (error instanceof Error ? error.message : String(error));

const configPath = (override?: string): string => {
  if (override !== undefined && override.length > 0) return override;
  const env = process.env["STREAMRIP_CONFIG"];
  if (env !== undefined && env.length > 0) return env;
  const base = process.env["XDG_CONFIG_HOME"] ?? join(homedir(), ".config");
  return join(base, "streamrip", "config.json");
};

const downloadsFolderDefault = (): string => join(homedir(), "StreamripDownloads");

const writeConfigFile = async (path: string, config: StreamripConfig): Promise<void> => {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ config }, null, 2)}\n`);
};

const isMissingFile = <E>(error: E): boolean =>
  Predicate.isObject(error) && error["code"] === "ENOENT";

type JsonParse =
  | { readonly ok: true; readonly value: Schema.Json }
  | { readonly ok: false; readonly message: string };

const decodeJson = Schema.decodeUnknownSync(Schema.Json);

const parseJson = (text: string): JsonParse => {
  try {
    return { ok: true, value: decodeJson(JSON.parse(text)) };
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
};

const readConfigText = async (path: string): Promise<string | null> => {
  try {
    return await readFile(path, "utf8");
  } catch (error) {
    if (isMissingFile(error)) return null;
    throw error;
  }
};

const readConfigFile = async (path: string): Promise<ConfigDecodeResult> => {
  const text = await readConfigText(path);
  if (text === null) {
    const config = defaultConfig(downloadsFolderDefault());
    await writeConfigFile(path, config);
    return { ok: true, config };
  }
  const parsed = parseJson(text);
  if (!parsed.ok) return { ok: false, message: `invalid JSON (${parsed.message})` };
  return decodeConfigResult(asJsonObject(parsed.value)?.["config"], downloadsFolderDefault());
};

const withOverrides = (
  config: StreamripConfig,
  overrides: {
    readonly folder?: string;
    readonly quality?: number;
    readonly noDb?: boolean;
    readonly noSslVerify?: boolean;
  },
): ConfigDecodeResult => {
  const patch: Record<string, StreamripConfig[keyof StreamripConfig]> = { ...config };
  if (overrides.folder !== undefined) patch["downloadsFolder"] = overrides.folder;
  if (overrides.noSslVerify === true) patch["verifySsl"] = false;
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
  return decodeConfigResult(patch, overrides.folder ?? config.downloadsFolder);
};

const makeStorage = (input: {
  readonly path: string;
  readonly readConfig: StreamripConfig;
  readonly persist: boolean;
}): PluginStorage => ({
  read: async () => pluginJsonOf({ config: input.readConfig }),
  write: async (value) => {
    if (!input.persist) return;
    const stored = asJsonObject(value)?.["config"] ?? value;
    const decoded = decodeConfigResult(stored, input.readConfig.downloadsFolder);
    if (!decoded.ok) {
      throw new Error(`Refusing to write an invalid config to ${input.path}: ${decoded.message}`);
    }
    await writeConfigFile(input.path, decoded.config);
  },
});

const makeContext = (storage: PluginStorage, streams: CliStreams): PluginContext => ({
  storage,
  log: (message) => streams.err(`${message}\n`),
  userId: "cli",
  username: "cli",
  role: "owner",
  requestLibraryScan: () => Promise.resolve(),
  inboxDir: defaultDownloadsFolder(),
});

const isFailure = (value: PluginJson): boolean => {
  const record = asJsonObject(value);
  return (
    record !== undefined &&
    (Predicate.isString(record["error"]) ||
      record["status"] === "failed" ||
      asJsonArray(record["results"]).some((item) => asJsonObject(item)?.["status"] === "failed"))
  );
};

const databaseOutput = (op: string, result: PluginJson): PluginJson => {
  if (Predicate.isNumber(result)) return { removed: result };
  if (result !== null) return result;
  if (op === "clear-downloads" || op === "clear-failed") return { cleared: true };
  if (op === "remove-failed") return { removed: 0 };
  return [];
};

type ConfigFlagSplit =
  | { readonly ok: true; readonly args: ReadonlyArray<string>; readonly config?: string }
  | { readonly ok: false; readonly error: string };

const splitConfigFlag = (args: ReadonlyArray<string>): ConfigFlagSplit => {
  const rest: string[] = [];
  let config: string | undefined;
  for (let index = 0; index < args.length; index += 1) {
    const current = args[index];
    if (current === undefined) continue;
    if (current === "--config" || current.startsWith("--config=")) {
      const inline = current === "--config" ? undefined : current.slice("--config=".length);
      const value = inline ?? args[index + 1];
      if (value === undefined || value.length === 0) {
        return { ok: false, error: "rip --config needs a path" };
      }
      config = value;
      if (inline === undefined) index += 1;
      continue;
    }
    rest.push(current);
  }
  return { ok: true, args: rest, ...(config !== undefined ? { config } : {}) };
};

const ALIASES: Readonly<Record<string, string>> = {
  "-q": "--quality",
  "-c": "--codec",
  "-f": "--folder",
  "-n": "--num-results",
  "-o": "--output-file",
  "-ndb": "--no-db",
  "-fs": "--fallback-source",
};

const expandAliases = (args: ReadonlyArray<string>): string[] =>
  args.map((arg) => ALIASES[arg] ?? arg);

const options = {
  quality: { type: "string" },
  codec: { type: "string" },
  folder: { type: "string" },
  "no-db": { type: "boolean" },
  "no-ssl-verify": { type: "boolean" },
  "num-results": { type: "string" },
  "output-file": { type: "string" },
  first: { type: "boolean" },
  source: { type: "string" },
  "fallback-source": { type: "string" },
  email: { type: "string" },
  password: { type: "string" },
  arl: { type: "string" },
  "app-id": { type: "string" },
  secrets: { type: "string" },
  "access-token": { type: "string" },
  "refresh-token": { type: "string" },
  "user-id": { type: "string" },
  "country-code": { type: "string" },
  "client-id": { type: "string" },
  "app-version": { type: "string" },
  help: { type: "boolean" },
} satisfies ParseArgsOptionsConfig;

const parseOptions = (args: ReadonlyArray<string>) =>
  parseArgs({ args: [...args], options, allowPositionals: true, strict: false });

const parseQuality = (raw: string): number | null =>
  /^\d$/.test(raw) && Number(raw) <= maxQuality ? Number(raw) : null;

const parseLimit = (raw: string | undefined): number => {
  if (raw === undefined) return defaultSearchLimit;
  const value = Number.parseInt(raw, 10);
  return Number.isFinite(value) && value > 0 ? value : defaultSearchLimit;
};

const stringValue = (value: string | boolean | undefined): string | undefined =>
  Predicate.isString(value) ? value : undefined;

const envValue = (name: string): string | undefined => {
  const value = process.env[name];
  return value === undefined || value.length === 0 ? undefined : value;
};

const listValue = (raw: string | undefined): ReadonlyArray<string> =>
  raw === undefined
    ? []
    : raw
        .split(",")
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0);

type LoginCredentials =
  | { readonly ok: true; readonly credentials: Readonly<Record<string, object>> }
  | { readonly ok: false; readonly error: string };

const loginCredentials = (input: {
  readonly source: string;
  readonly values: Record<string, string | boolean | undefined>;
  readonly config: StreamripConfig;
}): LoginCredentials => {
  const source = input.source;
  const values = input.values;
  const config = input.config;
  if (source === "qobuz") {
    const email = stringValue(values["email"]) ?? envValue("STREAMRIP_QOBUZ_EMAIL");
    const password = stringValue(values["password"]) ?? envValue("STREAMRIP_QOBUZ_PASSWORD");
    if (email === undefined || password === undefined) {
      return {
        ok: false,
        error:
          "rip login qobuz needs --email and --password, or STREAMRIP_QOBUZ_EMAIL and STREAMRIP_QOBUZ_PASSWORD",
      };
    }
    const appId = stringValue(values["app-id"]);
    const secrets = listValue(stringValue(values["secrets"]));
    return {
      ok: true,
      credentials: {
        qobuz: {
          ...config.qobuz,
          emailOrUserId: email,
          passwordOrToken: password,
          useAuthToken: false,
          ...(appId !== undefined ? { appId } : {}),
          ...(secrets.length > 0 ? { secrets: [...secrets] } : {}),
        },
      },
    };
  }
  if (source === "deezer") {
    const arl = stringValue(values["arl"]) ?? envValue("STREAMRIP_DEEZER_ARL");
    if (arl === undefined) {
      return { ok: false, error: "rip login deezer needs --arl, or STREAMRIP_DEEZER_ARL" };
    }
    return { ok: true, credentials: { deezer: { ...config.deezer, arl } } };
  }
  if (source === "tidal") {
    const accessToken =
      stringValue(values["access-token"]) ?? envValue("STREAMRIP_TIDAL_ACCESS_TOKEN");
    const refreshToken =
      stringValue(values["refresh-token"]) ?? envValue("STREAMRIP_TIDAL_REFRESH_TOKEN");
    const userId = stringValue(values["user-id"]) ?? envValue("STREAMRIP_TIDAL_USER_ID");
    const countryCode =
      stringValue(values["country-code"]) ?? envValue("STREAMRIP_TIDAL_COUNTRY_CODE");
    if (accessToken === undefined && refreshToken === undefined) {
      return {
        ok: false,
        error:
          "rip login tidal needs --access-token or --refresh-token, or the STREAMRIP_TIDAL_* variables",
      };
    }
    return {
      ok: true,
      credentials: {
        tidal: {
          ...config.tidal,
          ...(accessToken !== undefined ? { accessToken } : {}),
          ...(refreshToken !== undefined ? { refreshToken } : {}),
          ...(userId !== undefined ? { userId } : {}),
          ...(countryCode !== undefined ? { countryCode } : {}),
          tokenExpiry: "0",
        },
      },
    };
  }
  if (source === "soundcloud") {
    const clientId = stringValue(values["client-id"]) ?? envValue("STREAMRIP_SOUNDCLOUD_CLIENT_ID");
    const appVersion =
      stringValue(values["app-version"]) ?? envValue("STREAMRIP_SOUNDCLOUD_APP_VERSION");
    if (clientId === undefined || appVersion === undefined) {
      return { ok: false, error: "rip login soundcloud needs --client-id and --app-version" };
    }
    return {
      ok: true,
      credentials: { soundcloud: { ...config.soundcloud, clientId, appVersion } },
    };
  }
  return { ok: false, error: `unknown source: ${source}` };
};

export const runCli = async (input: {
  readonly argv: ReadonlyArray<string>;
  readonly actions: CliActions;
  readonly streams: CliStreams;
}): Promise<number> => {
  const actions = input.actions;
  const streams = input.streams;
  const fail = (message: string): number => {
    streams.err(`${message}\n`);
    return 1;
  };
  const print = (value: PluginJson): void => streams.out(`${JSON.stringify(value, null, 2)}\n`);

  const split = splitConfigFlag(expandAliases(input.argv));
  if (!split.ok) return fail(split.error);
  const args = split.args;
  if (args[0] === "version" || args.includes("--version")) {
    streams.out("streamrip 2.2.0 (typescript port)\n");
    return 0;
  }

  const parsedOptions = parseOptions(args);
  const values = parsedOptions.values;
  const [command, ...positionals] = parsedOptions.positionals;
  if (command === undefined || command === "help" || args.includes("--help")) {
    streams.out(USAGE);
    return 0;
  }

  const path = configPath(split.config);
  const withoutConfig =
    command === "config" && (positionals[0] === "reset" || positionals[0] === "path");
  const loaded = withoutConfig ? null : await readConfigFile(path);
  if (loaded !== null && !loaded.ok) {
    return fail(
      `Error loading config from ${path}: ${loaded.message}\nTry running \`rip config reset\``,
    );
  }
  const stored =
    loaded !== null && loaded.ok ? loaded.config : defaultConfig(downloadsFolderDefault());
  const folder = stringValue(values.folder);
  const rawQuality = values.quality;
  let quality: number | undefined;
  if (rawQuality !== undefined) {
    const parsedQuality = Predicate.isString(rawQuality) ? parseQuality(rawQuality) : null;
    if (parsedQuality === null) {
      return fail(
        `Invalid --quality ${JSON.stringify(String(rawQuality))}: expected an integer from 0 to ${maxQuality}`,
      );
    }
    quality = parsedQuality;
  }
  const codec = stringValue(values.codec);
  const noDb = values["no-db"] === true;
  const noSslVerify = values["no-ssl-verify"] === true;
  if (noSslVerify) {
    streams.err(
      "--no-ssl-verify is accepted for compatibility and does nothing: certificate checks cannot be disabled per request; point NODE_EXTRA_CA_CERTS at the private CA instead\n",
    );
  }
  const configured = withOverrides(stored, {
    ...(folder !== undefined ? { folder } : {}),
    ...(quality !== undefined ? { quality } : {}),
    ...(noDb ? { noDb } : {}),
    ...(noSslVerify ? { noSslVerify } : {}),
  });
  if (!configured.ok) return fail(`Invalid config from the command line: ${configured.message}`);
  const config = configured.config;
  const persist = command === "config" || command === "login";
  const context = makeContext(
    makeStorage({ path, readConfig: persist ? stored : config, persist }),
    streams,
  );

  switch (command) {
    case "url": {
      if (positionals.length === 0) return fail("rip url needs at least one URL");
      const result = await actions.download(
        { urls: [...positionals], ...(codec !== undefined ? { codec } : {}) },
        context,
      );
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "file": {
      const target = positionals[0];
      if (target === undefined) return fail("rip file needs a path");
      const result = await actions.file({ path: target }, context);
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "id": {
      const [source, mediaType, id, ...extra] = positionals;
      if (source === undefined || mediaType === undefined || id === undefined || extra.length > 0) {
        return fail("rip id needs <source> <mediaType> <id>");
      }
      const result = await actions.id(
        {
          source,
          mediaType,
          id,
          ...(quality !== undefined ? { quality } : {}),
          ...(codec !== undefined ? { codec } : {}),
        },
        context,
      );
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "search": {
      const [source, mediaType, query, ...extra] = positionals;
      if (
        source === undefined ||
        mediaType === undefined ||
        query === undefined ||
        extra.length > 0
      ) {
        return fail("rip search needs <source> <mediaType> <query>");
      }
      const first = values.first === true;
      const outputFile = stringValue(values["output-file"]);
      if (first && outputFile !== undefined) {
        return fail("--first and --output-file cannot be combined");
      }
      const result = await actions.search(
        {
          source,
          mediaType,
          query,
          limit: first ? 1 : parseLimit(stringValue(values["num-results"])),
        },
        context,
      );
      if (first) {
        const hitId = asJsonObject(asJsonArray(result)[0])?.["id"];
        if (!Predicate.isString(hitId)) return fail("no search result to download");
        const downloaded = await actions.id(
          {
            source,
            mediaType,
            id: hitId,
            ...(quality !== undefined ? { quality } : {}),
            ...(codec !== undefined ? { codec } : {}),
          },
          context,
        );
        print(downloaded);
        return isFailure(downloaded) ? 1 : 0;
      }
      if (outputFile !== undefined) {
        await writeFile(outputFile, `${JSON.stringify(result, null, 2)}\n`);
        streams.err(`wrote ${outputFile}\n`);
        return 0;
      }
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "lastfm": {
      const target = positionals[0];
      if (target === undefined) return fail("rip lastfm needs a playlist URL");
      const source = stringValue(values.source);
      const fallbackSource = stringValue(values["fallback-source"]);
      const result = await actions.download(
        {
          url: target,
          ...(source !== undefined ? { source } : {}),
          ...(fallbackSource !== undefined ? { fallbackSource } : {}),
        },
        context,
      );
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    case "repair": {
      const result = await actions.repair({}, context);
      print(result);
      if (isFailure(result)) return 1;
      const remaining = asJsonObject(result)?.["remaining"];
      return Predicate.isNumber(remaining) && remaining > 0 ? 1 : 0;
    }
    case "database": {
      const [requested, ...rest] = positionals;
      if (requested === undefined) {
        return fail("rip database needs <list|browse|clear-downloads|clear-failed|remove-failed>");
      }
      if (requested === "remove-failed") {
        const [source, mediaType, id, ...extra] = rest;
        if (
          source === undefined ||
          mediaType === undefined ||
          id === undefined ||
          extra.length > 0
        ) {
          return fail("rip database remove-failed needs <source> <mediaType> <id>");
        }
        const removed = await actions.database(
          { op: "remove-failed", source, mediaType, id },
          context,
        );
        print(databaseOutput("remove-failed", removed));
        return isFailure(removed) ? 1 : 0;
      }
      if (rest.length > 0) return fail(`rip database ${requested} takes no argument`);
      const op = requested === "browse" ? "list" : requested;
      const result = await actions.database({ op }, context);
      print(databaseOutput(op, result));
      return isFailure(result) ? 1 : 0;
    }
    case "config": {
      const [action, payload, ...extra] = positionals;
      if (action === undefined || action === "show") {
        const result = await actions.config(null, context);
        print(result);
        return isFailure(result) ? 1 : 0;
      }
      if (action === "path") {
        streams.out(`${path}\n`);
        return 0;
      }
      if (action === "open") {
        const editor = process.env["VISUAL"] ?? process.env["EDITOR"];
        if (editor === undefined || editor.length === 0) {
          return fail("set $VISUAL or $EDITOR to open the config file");
        }
        const opened = spawnSync(editor, [path], { stdio: "inherit", shell: true });
        return opened.status ?? 1;
      }
      if (action === "reset") {
        try {
          await copyFile(path, `${path}.bak`);
        } catch (error) {
          streams.err(`No backup written for ${path}: ${messageOf(error)}\n`);
        }
        await writeConfigFile(path, defaultConfig(downloadsFolderDefault()));
        streams.err(`reset ${path}\n`);
        return 0;
      }
      if (action === "set") {
        if (payload === undefined || extra.length > 0)
          return fail("rip config set needs a JSON object");
        const parsedPatch = parseJson(payload);
        if (!parsedPatch.ok) return fail("rip config set expects valid JSON");
        const patch = asJsonObject(parsedPatch.value);
        if (patch === undefined) return fail("rip config set expects a JSON object");
        const result = await actions.config({ patch }, context);
        print(result);
        return isFailure(result) ? 1 : 0;
      }
      return fail(`unknown config action: ${action}`);
    }
    case "login": {
      const [source, ...extra] = positionals;
      if (source === undefined || extra.length > 0) {
        return fail("rip login needs <qobuz|tidal|deezer|soundcloud>");
      }
      const built = loginCredentials({ source, values, config });
      if (!built.ok) return fail(built.error);
      const credentials = pluginJsonOf(built.credentials);
      const result = await actions.login({ source, credentials }, context);
      print(result);
      return asJsonObject(result)?.["loggedIn"] === true ? 0 : 1;
    }
    case "sources": {
      const result = await actions.sources({}, context);
      print(result);
      return isFailure(result) ? 1 : 0;
    }
    default:
      return fail(`unknown command: ${command}\n\n${USAGE}`);
  }
};

const main = async (): Promise<number> =>
  runCli({
    argv: process.argv.slice(2),
    actions: plugin.actions,
    streams: {
      out: (text) => process.stdout.write(text),
      err: (text) => process.stderr.write(text),
    },
  });

if (import.meta.main) {
  process.exitCode = await main().catch(<E>(error: E) => {
    process.stderr.write(`${messageOf(error)}\n`);
    return 1;
  });
}
