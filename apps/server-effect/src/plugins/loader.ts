import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { makePluginHost, type LoadedPlugin, type PluginHostShape } from "./host.ts";
import type {
  PluginActionHandler,
  PluginEventName,
  PluginHookHandler,
  PluginManifest,
  PluginModule,
  PluginStorage,
} from "./types.ts";

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,48}$/;
const EVENTS: ReadonlyArray<PluginEventName> = ["play.recorded", "playlist.resolved"];
const CANDIDATES = ["plugin.js", "plugin.mjs", "plugin.ts", "index.js", "index.mjs", "index.ts"];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const readManifest = async (directory: string, file: string): Promise<PluginManifest> => {
  const text = await readFile(join(directory, file), "utf8");
  const parsed: unknown = JSON.parse(text);
  if (!isRecord(parsed)) throw new Error("plugin.json must be an object");
  const id = parsed["id"];
  const name = parsed["name"];
  const version = parsed["version"];
  const description = parsed["description"];
  const apiVersion = parsed["apiVersion"];
  if (typeof id !== "string" || !ID_PATTERN.test(id)) throw new Error("invalid plugin id");
  if (typeof name !== "string" || name.length === 0) throw new Error("invalid plugin name");
  if (typeof version !== "string" || version.length === 0)
    throw new Error("invalid plugin version");
  if (apiVersion !== 1) throw new Error(`unsupported apiVersion ${String(apiVersion)}`);
  const declared = Array.isArray(parsed["actions"]) ? parsed["actions"] : [];
  const actions = declared.flatMap((action) => {
    if (!isRecord(action)) return [];
    const actionName = action["name"];
    const actionDescription = action["description"];
    if (typeof actionName !== "string" || typeof actionDescription !== "string") return [];
    return [{ name: actionName, description: actionDescription }];
  });
  return {
    id,
    name,
    version,
    description: typeof description === "string" ? description : "",
    apiVersion,
    enabled: parsed["enabled"] !== false,
    actions,
  };
};

const findModuleFile = async (directory: string): Promise<string> => {
  const entries = new Set(await readdir(directory));
  const candidate = CANDIDATES.find((name) => entries.has(name));
  if (candidate === undefined) throw new Error(`no plugin module (${CANDIDATES.join(", ")})`);
  return join(directory, candidate);
};

const createStorage = (dataDir: string, pluginId: string): PluginStorage => {
  const directory = join(dataDir, "plugins", pluginId);
  const file = join(directory, "state.json");
  return {
    read: async () => {
      try {
        return JSON.parse(await readFile(file, "utf8")) as unknown;
      } catch {
        return null;
      }
    },
    write: async (value) => {
      await mkdir(directory, { recursive: true });
      const temporary = `${file}.tmp`;
      await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`);
      await rename(temporary, file);
    },
  };
};

const normalizeModule = (imported: unknown): PluginModule => {
  const candidate = isRecord(imported) && "default" in imported ? imported["default"] : imported;
  if (!isRecord(candidate)) throw new Error("plugin module must export an object");
  const actions: Record<string, PluginActionHandler> = {};
  if (isRecord(candidate["actions"])) {
    for (const [name, handler] of Object.entries(candidate["actions"])) {
      if (typeof handler === "function") actions[name] = handler as PluginActionHandler;
    }
  }
  const hooks: Partial<Record<PluginEventName, PluginHookHandler>> = {};
  if (isRecord(candidate["hooks"])) {
    for (const event of EVENTS) {
      const hook = candidate["hooks"][event];
      if (typeof hook === "function") hooks[event] = hook as PluginHookHandler;
    }
  }
  return { actions, hooks };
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
      const moduleFile = await findModuleFile(directory);
      const imported: unknown = await import(pathToFileURL(moduleFile).href);
      const module = normalizeModule(imported);
      const declared = new Set((manifest.actions ?? []).map((action) => action.name));
      const actions: Record<string, { description: string; handler: PluginActionHandler }> = {};
      for (const [name, handler] of Object.entries(module.actions ?? {})) {
        if (declared.size > 0 && !declared.has(name)) {
          logger(`[plugins] ${manifest.id}: action ${name} is not declared in plugin.json`);
          continue;
        }
        const description =
          manifest.actions?.find((action) => action.name === name)?.description ?? name;
        actions[name] = { description, handler };
      }
      loaded.push({
        manifest,
        actions,
        hooks: module.hooks ?? {},
        storage: createStorage(options.dataDir, manifest.id),
      });
      seen.add(manifest.id);
    } catch (error) {
      logger(`[plugins] ${entry}: ${error instanceof Error ? error.message : "failed to load"}`);
    }
  }
  return makePluginHost(loaded, logger);
};
