import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { Option, Predicate, Schema } from "effect";
import {
  decodeScrobblerManifests,
  loadScrobblers,
  normalizeScrobblers,
} from "./scrobbler-loader.ts";
import {
  makePluginHost,
  type LoadedPlugin,
  type LoadedPluginAction,
  type PluginHostShape,
} from "./host.ts";
import type {
  PluginActionHandler,
  PluginEventName,
  PluginHookHandler,
  PluginManifest,
  PluginModule,
  PluginStorage,
  PluginThemeDto,
  PluginThemeManifest,
  PluginUiDto,
  PluginUiManifest,
  PluginUiSlot,
} from "./types.ts";

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,48}$/;
const TOKEN_KEY_PATTERN = /^--[a-z0-9][a-z0-9-]{0,63}$/;
const FORBIDDEN_TOKEN_VALUE = /[;{}<>]|@import|url\s*\(|expression\s*\(|javascript:/i;
const FORBIDDEN_CSS_PATTERN =
  /@import\b|expression\s*\(|javascript:|behavior\s*:|-moz-binding\s*:|<\/style/i;
const MAX_CSS_BYTES = 64 * 1024;
const EVENTS: ReadonlyArray<PluginEventName> = ["play.recorded", "playlist.resolved"];
const CANDIDATES = ["plugin.js", "plugin.mjs", "plugin.ts", "index.js", "index.mjs", "index.ts"];

const PluginActionManifestSchema = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  queue: Schema.optionalKey(Schema.String),
});

const PluginThemeManifestSchema = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  colorScheme: Schema.Literals(["dark", "light"]),
  themeColor: Schema.optionalKey(Schema.String),
  tokens: Schema.Record(Schema.String, Schema.String),
  cssFile: Schema.optionalKey(Schema.String),
});

const PluginUiSlotSchema = Schema.Struct({
  slot: Schema.Literals(["sidebar.footer", "player.badge", "home.banner", "settings.banner"]),
  title: Schema.String,
  body: Schema.optionalKey(Schema.String),
  badge: Schema.optionalKey(Schema.String),
  href: Schema.optionalKey(Schema.String),
  action: Schema.optionalKey(Schema.String),
  actionLabel: Schema.optionalKey(Schema.String),
});

const PluginUiManifestSchema = Schema.Struct({
  cssFile: Schema.optionalKey(Schema.String),
  slots: Schema.optionalKey(Schema.Array(PluginUiSlotSchema)),
});

const RawManifestSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    version: Schema.String,
    description: Schema.optionalKey(Schema.String),
    apiVersion: Schema.Literal(1),
    enabled: Schema.optionalKey(Schema.Boolean),
    actions: Schema.optionalKey(Schema.Array(Schema.Unknown)),
    themes: Schema.optionalKey(Schema.Array(Schema.Unknown)),
    ui: Schema.optionalKey(Schema.Unknown),
    scrobblers: Schema.optionalKey(Schema.Array(Schema.Unknown)),
  }),
);

const decodeManifestJson = Schema.decodeUnknownSync(RawManifestSchema);
const decodeActionInfo = Schema.decodeUnknownOption(PluginActionManifestSchema);
const decodeThemeManifest = Schema.decodeUnknownOption(PluginThemeManifestSchema);
const decodeUiManifest = Schema.decodeUnknownOption(PluginUiManifestSchema);
const decodeStorageJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const sanitizeTokens = (raw: Readonly<Record<string, string>>): Record<string, string> => {
  const safe: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw)) {
    const trimmed = value.trim();
    if (!TOKEN_KEY_PATTERN.test(key)) continue;
    if (trimmed.length === 0 || trimmed.length > 120) continue;
    if (FORBIDDEN_TOKEN_VALUE.test(trimmed)) continue;
    safe[key] = trimmed;
  }
  return safe;
};

const isSafeHref = (href: string): boolean => {
  const trimmed = href.trim();
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  if (trimmed.startsWith("https://")) return true;
  return false;
};

const sanitizeSlots = (raw: ReadonlyArray<PluginUiSlot>): ReadonlyArray<PluginUiSlot> => {
  const safe: PluginUiSlot[] = [];
  for (const item of raw) {
    const title = item.title.trim().slice(0, 120);
    if (title.length === 0) continue;
    const href = item.href !== undefined && isSafeHref(item.href) ? item.href.trim() : undefined;
    safe.push({
      slot: item.slot,
      title,
      ...(item.body !== undefined && item.body.trim().length > 0
        ? { body: item.body.trim().slice(0, 400) }
        : {}),
      ...(item.badge !== undefined && item.badge.trim().length > 0
        ? { badge: item.badge.trim().slice(0, 40) }
        : {}),
      ...(href !== undefined ? { href } : {}),
      ...(item.action !== undefined && item.action.trim().length > 0
        ? { action: item.action.trim().slice(0, 64) }
        : {}),
      ...(item.actionLabel !== undefined && item.actionLabel.trim().length > 0
        ? { actionLabel: item.actionLabel.trim().slice(0, 60) }
        : {}),
    });
  }
  return safe;
};

export const sanitizePluginCss = (css: string): string => {
  if (FORBIDDEN_CSS_PATTERN.test(css)) {
    throw new Error("forbidden CSS directive in plugin stylesheet");
  }
  return css;
};

const readPluginCssFile = async (directory: string, relativeFile: string): Promise<string> => {
  if (!relativeFile.endsWith(".css")) {
    throw new Error(`plugin CSS file must end with .css: ${relativeFile}`);
  }
  const root = resolve(directory);
  const full = resolve(root, relativeFile);
  const rel = relative(root, full);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`plugin CSS file escapes plugin directory: ${relativeFile}`);
  }
  const info = await stat(full);
  if (info.size > MAX_CSS_BYTES) {
    throw new Error(`plugin CSS file exceeds ${MAX_CSS_BYTES} bytes: ${relativeFile}`);
  }
  const content = await readFile(full, "utf8");
  return sanitizePluginCss(content);
};

const readManifest = async (directory: string, file: string): Promise<PluginManifest> => {
  const text = await readFile(join(directory, file), "utf8");
  const parsed = decodeManifestJson(text);
  if (!ID_PATTERN.test(parsed.id)) throw new Error("invalid plugin id");
  if (parsed.name.length === 0) throw new Error("invalid plugin name");
  if (parsed.version.length === 0) throw new Error("invalid plugin version");
  const actions = (parsed.actions ?? []).flatMap((candidate) =>
    Option.match(decodeActionInfo(candidate), {
      onNone: () => [],
      onSome: (action) => [action],
    }),
  );
  const themes: PluginThemeManifest[] = (parsed.themes ?? []).flatMap((candidate) =>
    Option.match(decodeThemeManifest(candidate), {
      onNone: () => [],
      onSome: (theme) => {
        if (!ID_PATTERN.test(theme.id) || theme.name.trim().length === 0) return [];
        const tokens = sanitizeTokens(theme.tokens);
        return [
          {
            id: theme.id,
            name: theme.name.trim().slice(0, 64),
            colorScheme: theme.colorScheme,
            tokens,
            ...(theme.themeColor !== undefined && !FORBIDDEN_TOKEN_VALUE.test(theme.themeColor)
              ? { themeColor: theme.themeColor.trim().slice(0, 40) }
              : {}),
            ...(theme.cssFile !== undefined ? { cssFile: theme.cssFile } : {}),
          },
        ];
      },
    }),
  );
  const ui: PluginUiManifest | undefined =
    parsed.ui === undefined
      ? undefined
      : Option.match(decodeUiManifest(parsed.ui), {
          onNone: () => undefined,
          onSome: (decoded) => {
            const slots = decoded.slots === undefined ? undefined : sanitizeSlots(decoded.slots);
            return {
              ...(decoded.cssFile !== undefined ? { cssFile: decoded.cssFile } : {}),
              ...(slots !== undefined && slots.length > 0 ? { slots } : {}),
            };
          },
        });
  const scrobblers = decodeScrobblerManifests(parsed.scrobblers ?? []);
  return {
    id: parsed.id,
    name: parsed.name,
    version: parsed.version,
    description: parsed.description ?? "",
    apiVersion: parsed.apiVersion,
    enabled: parsed.enabled !== false,
    actions,
    ...(themes.length > 0 ? { themes } : {}),
    ...(ui !== undefined ? { ui } : {}),
    ...(scrobblers.length > 0 ? { scrobblers } : {}),
  };
};

const findModuleFile = async (directory: string): Promise<string | null> => {
  const entries = new Set(await readdir(directory));
  const candidate = CANDIDATES.find((name) => entries.has(name));
  return candidate === undefined ? null : join(directory, candidate);
};

const createStorage = (dataDir: string, pluginId: string): PluginStorage => {
  const directory = join(dataDir, "plugins", pluginId);
  const file = join(directory, "state.json");
  return {
    read: async () => {
      try {
        return Option.getOrNull(decodeStorageJson(await readFile(file, "utf8")));
      } catch {
        return null;
      }
    },
    write: async (value) => {
      await mkdir(directory, { recursive: true });
      const temporary = `${file}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
        await rename(temporary, file);
      } catch (error) {
        await rm(temporary, { force: true });
        throw error;
      }
    },
  };
};

const normalizeModule = <Imported>(imported: Imported): PluginModule => {
  const candidate =
    Predicate.isObject(imported) && "default" in imported ? imported["default"] : imported;
  if (!Predicate.isObject(candidate)) throw new Error("plugin module must export an object");
  const actions: Record<string, PluginActionHandler> = {};
  if (Predicate.isObject(candidate["actions"])) {
    for (const [name, handler] of Object.entries(candidate["actions"])) {
      if (Predicate.isFunction(handler)) {
        actions[name] = (input, context) => handler(input, context);
      }
    }
  }
  const hooks: Partial<Record<PluginEventName, PluginHookHandler>> = {};
  if (Predicate.isObject(candidate["hooks"])) {
    for (const event of EVENTS) {
      const hook = candidate["hooks"][event];
      if (Predicate.isFunction(hook)) {
        hooks[event] = async (payload, context) => {
          await hook(payload, context);
        };
      }
    }
  }
  return { actions, hooks, scrobblers: normalizeScrobblers(candidate["scrobblers"]) };
};

const resolvePluginThemes = async (
  directory: string,
  manifests: ReadonlyArray<PluginThemeManifest> | undefined,
): Promise<ReadonlyArray<PluginThemeDto>> => {
  if (manifests === undefined || manifests.length === 0) return [];
  const resolved: PluginThemeDto[] = [];
  for (const theme of manifests) {
    const css =
      theme.cssFile === undefined ? undefined : await readPluginCssFile(directory, theme.cssFile);
    resolved.push({
      id: theme.id,
      name: theme.name,
      colorScheme: theme.colorScheme,
      tokens: theme.tokens,
      ...(theme.themeColor !== undefined ? { themeColor: theme.themeColor } : {}),
      ...(css !== undefined ? { css } : {}),
    });
  }
  return resolved;
};

const resolvePluginUi = async (
  directory: string,
  manifest: PluginUiManifest | undefined,
): Promise<PluginUiDto | undefined> => {
  if (manifest === undefined) return undefined;
  const css =
    manifest.cssFile === undefined
      ? undefined
      : await readPluginCssFile(directory, manifest.cssFile);
  if (css === undefined && (manifest.slots === undefined || manifest.slots.length === 0)) {
    return undefined;
  }
  return {
    ...(css !== undefined ? { css } : {}),
    ...(manifest.slots !== undefined && manifest.slots.length > 0 ? { slots: manifest.slots } : {}),
  };
};

export interface LoadPluginsOptions {
  readonly directory: string;
  readonly dataDir: string;
  readonly logger?: (message: string) => void;
}

export const loadPlugins = async (options: LoadPluginsOptions): Promise<PluginHostShape> => {
  const logger = options.logger ?? ((message: string) => process.stderr.write(`${message}\n`));
  let entries: ReadonlyArray<string>;
  try {
    entries = await readdir(options.directory);
  } catch {
    return makePluginHost([], logger);
  }

  const loaded: LoadedPlugin[] = [];
  const seen = new Set<string>();
  for (const entry of [...entries].sort()) {
    if (entry.startsWith(".")) continue;
    const directory = join(options.directory, entry);
    try {
      const manifest = await readManifest(directory, "plugin.json");
      if (manifest.enabled === false) continue;
      if (seen.has(manifest.id)) {
        logger(`[plugins] duplicate id ${manifest.id}: ${entry} skipped`);
        continue;
      }
      const themes = await resolvePluginThemes(directory, manifest.themes);
      const ui = await resolvePluginUi(directory, manifest.ui);
      const moduleFile = await findModuleFile(directory);
      if (moduleFile === null && themes.length === 0 && ui === undefined) {
        throw new Error(`no plugin module (${CANDIDATES.join(", ")})`);
      }
      const module: PluginModule =
        moduleFile === null ? {} : normalizeModule(await import(pathToFileURL(moduleFile).href));
      const actions: Record<string, LoadedPluginAction> = {};
      for (const [name, handler] of Object.entries(module.actions ?? {})) {
        const info = (manifest.actions ?? []).find((action) => action.name === name);
        if (info === undefined) continue;
        actions[name] = {
          description: info.description,
          handler,
          ...(info.queue === undefined ? {} : { queue: info.queue }),
        };
      }
      loaded.push({
        manifest,
        actions,
        hooks: module.hooks ?? {},
        scrobblers: loadScrobblers({ manifest, module }),
        storage: createStorage(options.dataDir, manifest.id),
        ...(themes.length > 0 ? { themes } : {}),
        ...(ui !== undefined ? { ui } : {}),
      });
      seen.add(manifest.id);
    } catch (error) {
      logger(
        `[plugins] ${entry}: ${error instanceof Error ? error.message : "failed to load plugin"}`,
      );
    }
  }
  return makePluginHost(loaded, logger);
};
