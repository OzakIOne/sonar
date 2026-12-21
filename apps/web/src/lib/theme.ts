import type { PluginInfo, PluginTheme } from "@sonar/api-client";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import { readStoredString, removeStoredKey, writeStoredString } from "./kvs.ts";

export type BuiltinThemeId =
  | "system"
  | "sonar-dark"
  | "sonar-light"
  | "oled"
  | "catppuccin-mocha"
  | "nord"
  | "rose-pine"
  | "warm-amber";

export interface ThemeSwatch {
  readonly surface: string;
  readonly panel: string;
  readonly accent: string;
}

export interface ThemeDescriptor {
  readonly id: string;
  readonly name: string;
  readonly source: "builtin" | "plugin";
  readonly pluginId?: string;
  readonly pluginName?: string;
  readonly colorScheme: "dark" | "light" | "auto";
  readonly themeColor: string;
  readonly swatch: ThemeSwatch;
  readonly tokens?: Readonly<Record<string, string>>;
  readonly css?: string;
}

export interface ThemeState {
  readonly activeId: string;
  readonly resolvedId: string;
  readonly themes: ReadonlyArray<ThemeDescriptor>;
}

const STORAGE_KEY = "sonar.theme";
const PLUGIN_CACHE_KEY = "sonar.theme.plugin-cache";
const PLUGIN_STYLE_ID = "sonar-plugin-theme";
const TOKEN_KEY_PATTERN = /^--[a-z0-9][a-z0-9-]{0,63}$/;
const FORBIDDEN_TOKEN_VALUE = /[;{}<>]|@import|url\s*\(|expression\s*\(|javascript:/i;
const FORBIDDEN_CSS_PATTERN =
  /@import\b|expression\s*\(|javascript:|behavior\s*:|-moz-binding\s*:|<\/style/i;

const DEFAULT_THEME: ThemeDescriptor = {
  id: "sonar-dark",
  name: "Sonar Dark",
  source: "builtin",
  colorScheme: "dark",
  themeColor: "#0b0c0e",
  swatch: { surface: "#0b0c0e", panel: "#171a1f", accent: "#7c9cff" },
};

export const BUILTIN_THEMES: ReadonlyArray<ThemeDescriptor> = [
  {
    id: "system",
    name: "system",
    source: "builtin",
    colorScheme: "auto",
    themeColor: "#0b0c0e",
    swatch: { surface: "#0b0c0e", panel: "#f6f7f9", accent: "#7c9cff" },
  },
  DEFAULT_THEME,
  {
    id: "sonar-light",
    name: "Sonar Light",
    source: "builtin",
    colorScheme: "light",
    themeColor: "#f6f7f9",
    swatch: { surface: "#f6f7f9", panel: "#ffffff", accent: "#3457d5" },
  },
  {
    id: "oled",
    name: "OLED Noir",
    source: "builtin",
    colorScheme: "dark",
    themeColor: "#000000",
    swatch: { surface: "#000000", panel: "#121418", accent: "#8aa6ff" },
  },
  {
    id: "catppuccin-mocha",
    name: "Catppuccin Mocha",
    source: "builtin",
    colorScheme: "dark",
    themeColor: "#181825",
    swatch: { surface: "#181825", panel: "#262637", accent: "#cba6f7" },
  },
  {
    id: "nord",
    name: "Nord",
    source: "builtin",
    colorScheme: "dark",
    themeColor: "#242933",
    swatch: { surface: "#242933", panel: "#3b4252", accent: "#88c0d0" },
  },
  {
    id: "rose-pine",
    name: "Rosé Pine",
    source: "builtin",
    colorScheme: "dark",
    themeColor: "#191724",
    swatch: { surface: "#191724", panel: "#26233a", accent: "#ebbcba" },
  },
  {
    id: "warm-amber",
    name: "Ambre",
    source: "builtin",
    colorScheme: "dark",
    themeColor: "#14100d",
    swatch: { surface: "#14100d", panel: "#241d17", accent: "#e8a85c" },
  },
];

const CachedPluginThemeSchema = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    name: Schema.String,
    pluginId: Schema.String,
    pluginName: Schema.String,
    colorScheme: Schema.Literals(["dark", "light"]),
    themeColor: Schema.String,
    tokens: Schema.Record(Schema.String, Schema.String),
    css: Schema.optionalKey(Schema.String),
  }),
);

const decodeCachedPluginTheme = Schema.decodeUnknownOption(CachedPluginThemeSchema);

export const pluginThemeId = (pluginId: string, themeId: string): string =>
  `plugin:${pluginId}:${themeId}`;

const prefersLight = (): boolean =>
  typeof window !== "undefined" &&
  Predicate.isFunction(window.matchMedia) &&
  window.matchMedia("(prefers-color-scheme: light)").matches;

const readStoredThemeId = (): string => {
  const raw = readStoredString(STORAGE_KEY);
  return raw !== null && raw.length > 0 ? raw : "sonar-dark";
};

const writeStoredThemeId = (id: string): void => {
  writeStoredString(STORAGE_KEY, id);
};

const readCachedPluginTheme = (): ThemeDescriptor | null => {
  const raw = readStoredString(PLUGIN_CACHE_KEY);
  if (raw === null) return null;
  const decoded = decodeCachedPluginTheme(raw);
  if (decoded._tag === "None") return null;
  const item = decoded.value;
  return {
    id: item.id,
    name: item.name,
    source: "plugin",
    pluginId: item.pluginId,
    pluginName: item.pluginName,
    colorScheme: item.colorScheme,
    themeColor: item.themeColor,
    swatch: {
      surface: item.tokens["--surface-0"] ?? "#0b0c0e",
      panel: item.tokens["--surface-2"] ?? item.tokens["--surface-1"] ?? "#171a1f",
      accent: item.tokens["--accent"] ?? "#7c9cff",
    },
    tokens: item.tokens,
    ...(item.css !== undefined ? { css: item.css } : {}),
  };
};

const writeCachedPluginTheme = (descriptor: ThemeDescriptor | null): void => {
  if (descriptor === null || descriptor.source !== "plugin" || descriptor.pluginId === undefined) {
    removeStoredKey(PLUGIN_CACHE_KEY);
    return;
  }
  writeStoredString(
    PLUGIN_CACHE_KEY,
    JSON.stringify({
      id: descriptor.id,
      name: descriptor.name,
      pluginId: descriptor.pluginId,
      pluginName: descriptor.pluginName ?? descriptor.pluginId,
      colorScheme: descriptor.colorScheme === "light" ? "light" : "dark",
      themeColor: descriptor.themeColor,
      tokens: descriptor.tokens ?? {},
      ...(descriptor.css !== undefined ? { css: descriptor.css } : {}),
    }),
  );
};

export const buildPluginThemeCss = (descriptor: ThemeDescriptor): string => {
  const lines: string[] = [];
  if (descriptor.colorScheme === "light" || descriptor.colorScheme === "dark") {
    lines.push(`  color-scheme: ${descriptor.colorScheme};`);
  }
  for (const [key, value] of Object.entries(descriptor.tokens ?? {})) {
    const trimmed = value.trim();
    if (!TOKEN_KEY_PATTERN.test(key)) continue;
    if (trimmed.length === 0 || trimmed.length > 120) continue;
    if (FORBIDDEN_TOKEN_VALUE.test(trimmed)) continue;
    lines.push(`  ${key}: ${trimmed};`);
  }
  const tokenBlock = `:root[data-theme="${descriptor.id}"] {\n${lines.join("\n")}\n}`;
  const extra =
    descriptor.css !== undefined && !FORBIDDEN_CSS_PATTERN.test(descriptor.css)
      ? `\n${descriptor.css}`
      : "";
  return `${tokenBlock}${extra}`;
};

const toPluginDescriptor = (plugin: PluginInfo, item: PluginTheme): ThemeDescriptor => {
  const id = pluginThemeId(plugin.id, item.id);
  const surface =
    item.tokens["--surface-0"] ?? (item.colorScheme === "light" ? "#f6f7f9" : "#0b0c0e");
  const panel =
    item.tokens["--surface-2"] ??
    item.tokens["--surface-1"] ??
    (item.colorScheme === "light" ? "#ffffff" : "#171a1f");
  const accent = item.tokens["--accent"] ?? (item.colorScheme === "light" ? "#3457d5" : "#7c9cff");
  return {
    id,
    name: item.name,
    source: "plugin",
    pluginId: plugin.id,
    pluginName: plugin.name,
    colorScheme: item.colorScheme,
    themeColor: item.themeColor ?? surface,
    swatch: { surface, panel, accent },
    tokens: item.tokens,
    ...(item.css !== undefined ? { css: item.css } : {}),
  };
};

const applyThemeToDom = (resolved: ThemeDescriptor): void => {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset["theme"] = resolved.id;

  const existing = document.getElementById(PLUGIN_STYLE_ID);
  if (resolved.source === "plugin") {
    const styleEl = existing ?? document.createElement("style");
    styleEl.id = PLUGIN_STYLE_ID;
    styleEl.textContent = buildPluginThemeCss(resolved);
    if (existing === null) {
      document.head.append(styleEl);
    }
  } else if (existing !== null) {
    existing.remove();
  }

  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta !== null) {
    meta.content = resolved.themeColor;
  }
};

const resolveDescriptor = (
  activeId: string,
  allThemes: ReadonlyArray<ThemeDescriptor>,
): ThemeDescriptor => {
  if (activeId === "system") {
    const fallbackId = prefersLight() ? "sonar-light" : "sonar-dark";
    return allThemes.find((item) => item.id === fallbackId) ?? DEFAULT_THEME;
  }
  const direct = allThemes.find((item) => item.id === activeId);
  if (direct !== undefined) return direct;
  return DEFAULT_THEME;
};

const initialThemes = (): ReadonlyArray<ThemeDescriptor> => {
  const cached = readCachedPluginTheme();
  return cached === null ? BUILTIN_THEMES : [...BUILTIN_THEMES, cached];
};

const createInitialState = (): ThemeState => {
  const themes = initialThemes();
  const activeId = readStoredThemeId();
  const resolved = resolveDescriptor(activeId, themes);
  applyThemeToDom(resolved);
  return {
    activeId,
    resolvedId: resolved.id,
    themes,
  };
};

const registry = AtomRegistry.make();
const themeAtom = Atom.make<ThemeState>(createInitialState()).pipe(Atom.keepAlive);
registry.mount(themeAtom);

const read = (): ThemeState => registry.get(themeAtom);

const applyAndPublish = (activeId: string, themes: ReadonlyArray<ThemeDescriptor>): void => {
  const resolved = resolveDescriptor(activeId, themes);
  applyThemeToDom(resolved);
  writeCachedPluginTheme(resolved.source === "plugin" ? resolved : null);
  registry.set(themeAtom, {
    activeId,
    resolvedId: resolved.id,
    themes,
  });
};

export const selectTheme = (id: string): void => {
  const current = read();
  const exists = current.themes.some((item) => item.id === id);
  const nextActive = exists ? id : "sonar-dark";
  writeStoredThemeId(nextActive);
  applyAndPublish(nextActive, current.themes);
};

export const hasStoredTheme = (): boolean => (readStoredString(STORAGE_KEY) ?? "").length > 0;

export const adoptAccountTheme = (id: string): void => {
  if (read().activeId === id) return;
  writeStoredThemeId(id);
  applyAndPublish(id, read().themes);
};

export const syncPluginThemes = (plugins: ReadonlyArray<PluginInfo>): void => {
  const pluginThemes: ThemeDescriptor[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled || plugin.themes === undefined) continue;
    for (const item of plugin.themes) {
      pluginThemes.push(toPluginDescriptor(plugin, item));
    }
  }
  const allThemes: ReadonlyArray<ThemeDescriptor> = [...BUILTIN_THEMES, ...pluginThemes];
  const activeId = read().activeId;
  const stillExists = allThemes.some((item) => item.id === activeId);
  const nextActive = stillExists ? activeId : "sonar-dark";
  if (!stillExists) {
    writeStoredThemeId(nextActive);
  }
  applyAndPublish(nextActive, allThemes);
};

export const initThemeMediaListener = (): (() => void) => {
  if (typeof window === "undefined" || !Predicate.isFunction(window.matchMedia)) {
    return () => undefined;
  }
  const media = window.matchMedia("(prefers-color-scheme: light)");
  const onChange = (): void => {
    const current = read();
    if (current.activeId === "system") {
      applyAndPublish("system", current.themes);
    }
  };
  media.addEventListener("change", onChange);
  return () => {
    media.removeEventListener("change", onChange);
  };
};

export const reloadThemeFromStorage = (): void => {
  const next = createInitialState();
  applyAndPublish(next.activeId, next.themes);
};

export const theme = {
  state: read,
  select: selectTheme,
  syncFromPlugins: syncPluginThemes,
  changes: (): Stream.Stream<ThemeState> => AtomRegistry.toStream(registry, themeAtom),
};
