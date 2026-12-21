import type { PluginInfo } from "@sonar/api-client";
import { afterAll, beforeEach, describe, expect, test } from "vitest";
import { pluginUi, setPluginUiEnabled, slotsFor, syncPluginUi } from "./plugin-ui.ts";
import {
  adoptAccountTheme,
  BUILTIN_THEMES,
  buildPluginThemeCss,
  pluginThemeId,
  selectTheme,
  syncPluginThemes,
  theme,
} from "./theme.ts";

class FakeStyleElement {
  id = "";
  textContent: string | null = "";
  private readonly onRemove: () => void;
  constructor(onRemove: () => void) {
    this.onRemove = onRemove;
  }
  remove(): void {
    this.onRemove();
  }
}

const createFakeEnv = () => {
  const store = new Map<string, string>();
  const styles = new Map<string, FakeStyleElement>();
  const meta = { content: "#0b0c0e" };
  const dataset: Record<string, string> = {};

  const fakeStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };

  const fakeDocument = {
    documentElement: { dataset },
    head: {
      append: (el: FakeStyleElement) => {
        styles.set(el.id, el);
      },
    },
    getElementById: (id: string) => styles.get(id) ?? null,
    createElement: () => {
      const el = new FakeStyleElement(() => {
        styles.delete(el.id);
      });
      return el;
    },
    querySelector: () => meta,
  };

  return { store, styles, meta, dataset, fakeStorage, fakeDocument };
};

const env = createFakeEnv();
const prevStorage = globalThis.localStorage;
const prevDocument = globalThis.document;

Object.defineProperty(globalThis, "localStorage", {
  value: env.fakeStorage,
  configurable: true,
});
Object.defineProperty(globalThis, "document", {
  value: env.fakeDocument,
  configurable: true,
});

afterAll(() => {
  Object.defineProperty(globalThis, "localStorage", {
    value: prevStorage,
    configurable: true,
  });
  Object.defineProperty(globalThis, "document", {
    value: prevDocument,
    configurable: true,
  });
});

const samplePlugin: PluginInfo = {
  id: "midnight-synth",
  name: "Midnight Synth",
  version: "1.0.0",
  description: "Synthwave theme and UI tweaks",
  enabled: true,
  actions: [],
  themes: [
    {
      id: "synth-dark",
      name: "Midnight Synth",
      colorScheme: "dark",
      themeColor: "#0e081a",
      tokens: {
        "--surface-0": "#0e081a",
        "--surface-2": "#1c1233",
        "--accent": "#ff4fd8",
        "--bad": "red; background: url(evil)",
      },
      css: ".player-bar { border-top-color: #ff4fd8; }",
    },
  ],
  ui: {
    css: ".rail-brand { letter-spacing: 0.12em; }",
    slots: [
      {
        slot: "sidebar.footer",
        title: "Synth Mode",
        body: "Custom UI active",
        badge: "Plugin",
        href: "/plugins",
      },
      {
        slot: "player.badge",
        title: "Synthwave",
      },
    ],
  },
};

beforeEach(() => {
  env.store.clear();
  env.styles.clear();
  env.meta.content = "#0b0c0e";
  delete env.dataset["theme"];
  syncPluginThemes([]);
  syncPluginUi([]);
  selectTheme("sonar-dark");
});

describe("theme manager", () => {
  test("switches built-in themes and persists to localStorage and DOM", () => {
    expect(BUILTIN_THEMES.length).toBeGreaterThanOrEqual(8);
    selectTheme("catppuccin-mocha");
    expect(theme.state().activeId).toBe("catppuccin-mocha");
    expect(env.dataset["theme"]).toBe("catppuccin-mocha");
    expect(env.store.get("sonar.theme")).toBe("catppuccin-mocha");
    expect(env.meta.content).toBe("#181825");

    selectTheme("sonar-light");
    expect(env.dataset["theme"]).toBe("sonar-light");
    expect(env.meta.content).toBe("#f6f7f9");
  });

  test("adopts the account theme and keeps a plugin theme until its plugin loads", () => {
    adoptAccountTheme("nord");
    expect(env.dataset["theme"]).toBe("nord");
    expect(env.store.get("sonar.theme")).toBe("nord");

    const id = pluginThemeId("midnight-synth", "synth-dark");
    adoptAccountTheme(id);
    expect(theme.state().activeId).toBe(id);
    syncPluginThemes([samplePlugin]);
    expect(env.dataset["theme"]).toBe(id);
  });

  test("registers and applies plugin themes with sanitized CSS and cleans up when switching back", () => {
    syncPluginThemes([samplePlugin]);
    const id = pluginThemeId("midnight-synth", "synth-dark");
    expect(theme.state().themes.some((item) => item.id === id)).toBe(true);

    selectTheme(id);
    expect(env.dataset["theme"]).toBe(id);
    const styleEl = env.styles.get("sonar-plugin-theme");
    expect(styleEl?.textContent).toContain("--surface-0: #0e081a;");
    expect(styleEl?.textContent).toContain("--accent: #ff4fd8;");
    expect(styleEl?.textContent).not.toContain("--bad");
    expect(styleEl?.textContent).toContain(".player-bar { border-top-color: #ff4fd8; }");

    selectTheme("nord");
    expect(env.styles.get("sonar-plugin-theme")).toBeUndefined();
  });

  test("strips forbidden @import directives in buildPluginThemeCss", () => {
    const css = buildPluginThemeCss({
      id: "plugin:test:bad",
      name: "Bad",
      source: "plugin",
      pluginId: "test",
      colorScheme: "dark",
      themeColor: "#000",
      swatch: { surface: "#000", panel: "#111", accent: "#fff" },
      tokens: { "--surface-0": "#000" },
      css: '@import url("https://evil.example/a.css");',
    });
    expect(css).toContain("--surface-0: #000;");
    expect(css).not.toContain("@import");
  });
});

describe("plugin UI manager", () => {
  test("injects plugin UI stylesheet and exposes slots, and lets users toggle per plugin", () => {
    syncPluginUi([samplePlugin]);
    expect(pluginUi.state().entries).toHaveLength(1);
    expect(slotsFor("sidebar.footer")).toHaveLength(1);
    expect(slotsFor("player.badge")).toHaveLength(1);
    expect(env.styles.get("sonar-plugin-ui")?.textContent).toContain(".rail-brand");

    setPluginUiEnabled("midnight-synth", false);
    expect(slotsFor("sidebar.footer")).toHaveLength(0);
    expect(slotsFor("player.badge")).toHaveLength(0);
    expect(env.styles.get("sonar-plugin-ui")).toBeUndefined();

    setPluginUiEnabled("midnight-synth", true);
    expect(slotsFor("sidebar.footer")).toHaveLength(1);
    expect(env.styles.get("sonar-plugin-ui")?.textContent).toContain(".rail-brand");
  });
});
