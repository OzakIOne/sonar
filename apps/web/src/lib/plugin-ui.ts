import type { PluginInfo, PluginUiSlot } from "@sonar/api-client";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import { readStoredString, writeStoredString } from "./kvs.ts";

export type PluginUiSlotName = PluginUiSlot["slot"];

export interface ResolvedPluginUiSlot {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly slot: PluginUiSlotName;
  readonly title: string;
  readonly body?: string;
  readonly badge?: string;
  readonly href?: string;
  readonly action?: string;
  readonly actionLabel?: string;
}

export interface PluginUiEntry {
  readonly pluginId: string;
  readonly pluginName: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly hasCss: boolean;
  readonly slotCount: number;
  readonly css?: string;
  readonly slots: ReadonlyArray<ResolvedPluginUiSlot>;
}

export interface PluginUiState {
  readonly entries: ReadonlyArray<PluginUiEntry>;
  readonly disabledIds: ReadonlyArray<string>;
}

const DISABLED_KEY = "sonar.ui-plugins.disabled";
const UI_STYLE_ID = "sonar-plugin-ui";
const FORBIDDEN_CSS_PATTERN =
  /@import\b|expression\s*\(|javascript:|behavior\s*:|-moz-binding\s*:|<\/style/i;

const DisabledListSchema = Schema.fromJsonString(Schema.Array(Schema.String));
const decodeDisabledList = Schema.decodeUnknownOption(DisabledListSchema);

const readDisabledIds = (): ReadonlyArray<string> => {
  const raw = readStoredString(DISABLED_KEY);
  if (raw === null) return [];
  const decoded = decodeDisabledList(raw);
  return decoded._tag === "Some" ? decoded.value : [];
};

const writeDisabledIds = (ids: ReadonlyArray<string>): void => {
  writeStoredString(DISABLED_KEY, JSON.stringify([...ids]));
};

const applyUiStylesToDom = (entries: ReadonlyArray<PluginUiEntry>): void => {
  if (typeof document === "undefined") return;
  const cssBlocks: string[] = [];
  for (const entry of entries) {
    if (!entry.enabled || entry.css === undefined) continue;
    if (FORBIDDEN_CSS_PATTERN.test(entry.css)) continue;
    cssBlocks.push(entry.css);
  }
  const existing = document.getElementById(UI_STYLE_ID);
  if (cssBlocks.length === 0) {
    existing?.remove();
    return;
  }
  const styleEl = existing ?? document.createElement("style");
  styleEl.id = UI_STYLE_ID;
  styleEl.textContent = cssBlocks.join("\n\n");
  if (existing === null) {
    document.head.append(styleEl);
  }
};

const registry = AtomRegistry.make();
const uiAtom = Atom.make<PluginUiState>({
  entries: [],
  disabledIds: readDisabledIds(),
}).pipe(Atom.keepAlive);
registry.mount(uiAtom);

const read = (): PluginUiState => registry.get(uiAtom);

const rebuildEntries = (
  plugins: ReadonlyArray<PluginInfo>,
  disabledIds: ReadonlyArray<string>,
): ReadonlyArray<PluginUiEntry> => {
  const disabledSet = new Set(disabledIds);
  const entries: PluginUiEntry[] = [];
  for (const plugin of plugins) {
    if (!plugin.enabled || plugin.ui === undefined) continue;
    const slots: ResolvedPluginUiSlot[] = (plugin.ui.slots ?? []).map((item) => ({
      pluginId: plugin.id,
      pluginName: plugin.name,
      slot: item.slot,
      title: item.title,
      ...(item.body !== undefined ? { body: item.body } : {}),
      ...(item.badge !== undefined ? { badge: item.badge } : {}),
      ...(item.href !== undefined ? { href: item.href } : {}),
      ...(item.action !== undefined ? { action: item.action } : {}),
      ...(item.actionLabel !== undefined ? { actionLabel: item.actionLabel } : {}),
    }));
    const hasCss = plugin.ui.css !== undefined && plugin.ui.css.trim().length > 0;
    if (!hasCss && slots.length === 0) continue;
    entries.push({
      pluginId: plugin.id,
      pluginName: plugin.name,
      description: plugin.description,
      enabled: !disabledSet.has(plugin.id),
      hasCss,
      slotCount: slots.length,
      ...(hasCss && plugin.ui.css !== undefined ? { css: plugin.ui.css } : {}),
      slots,
    });
  }
  return entries;
};

let lastPlugins: ReadonlyArray<PluginInfo> = [];

export const syncPluginUi = (plugins: ReadonlyArray<PluginInfo>): void => {
  lastPlugins = plugins;
  const disabledIds = read().disabledIds;
  const entries = rebuildEntries(plugins, disabledIds);
  applyUiStylesToDom(entries);
  registry.set(uiAtom, { entries, disabledIds });
};

export const setPluginUiEnabled = (pluginId: string, enabled: boolean): void => {
  const current = read();
  const nextSet = new Set(current.disabledIds);
  if (enabled) {
    nextSet.delete(pluginId);
  } else {
    nextSet.add(pluginId);
  }
  const disabledIds = [...nextSet];
  writeDisabledIds(disabledIds);
  const entries = rebuildEntries(lastPlugins, disabledIds);
  applyUiStylesToDom(entries);
  registry.set(uiAtom, { entries, disabledIds });
};

export const slotsFor = (slot: PluginUiSlotName): ReadonlyArray<ResolvedPluginUiSlot> =>
  read()
    .entries.filter((entry) => entry.enabled)
    .flatMap((entry) => entry.slots.filter((item) => item.slot === slot));

export const reloadPluginUiFromStorage = (): void => {
  lastPlugins = [];
  const disabledIds = readDisabledIds();
  applyUiStylesToDom([]);
  registry.set(uiAtom, { entries: [], disabledIds });
};

export const pluginUi = {
  state: read,
  syncFromPlugins: syncPluginUi,
  setEnabled: setPluginUiEnabled,
  slots: slotsFor,
  changes: (): Stream.Stream<PluginUiState> => AtomRegistry.toStream(registry, uiAtom),
};
