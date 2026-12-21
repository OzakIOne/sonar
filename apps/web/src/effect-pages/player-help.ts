import { createTranslator } from "@sonar/i18n";
import { h } from "sigil/dom";
import { css } from "../design.ts";
import {
  PlayerShortcutAction,
  playerChord,
  playerShortcutLabel,
  shortcutCaps,
  type ShortcutOverrides,
} from "../lib/player-shortcuts.ts";
import {
  goShortcuts,
  isApple,
  listShortcuts,
  navigationShortcuts,
  type Shortcut,
} from "../lib/shortcuts.ts";

const t = createTranslator("fr");

const styles = {
  columns: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "5",
    alignItems: "start",
    mobile: { gridTemplateColumns: "minmax(0, 1fr)" },
  }),
  stack: css.class({ display: "grid", gap: "4" }),
  group: css.class({ display: "grid", gap: "2" }),
  groupTitle: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "2xs",
    fontWeight: "semibold",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
  }),
  list: css.class({ display: "grid", gap: "1.5", margin: "0" }),
  row: css.class({
    display: "grid",
    gridTemplateColumns: "auto minmax(0, 1fr)",
    alignItems: "center",
    gap: "3",
  }),
  keys: css.class({ display: "flex", alignItems: "center", gap: "1", whiteSpace: "nowrap" }),
  label: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "xs",
    lineHeight: 1.3,
    textAlign: "right",
  }),
  separator: css.class({ color: "fgSubtle", fontSize: "2xs" }),
};

const capLabel = (cap: string): string => {
  if (cap === "Mod") return isApple ? "⌘" : "Ctrl";
  if (cap === "Alt") return isApple ? "⌥" : "Alt";
  if (cap === "Space") return t("player.key.space");
  if (cap === "Escape") return t("player.key.escape");
  if (cap === "Enter") return t("player.key.enter");
  return cap;
};

const keyCaps = (combo: ReadonlyArray<string>) =>
  combo.map((cap) => h.kbd({ class: `kbd` }, capLabel(cap)));

const shortcutPair = (shortcut: Shortcut) => [
  h.div(
    { class: `shortcut-row ${styles.row}` },
    h.dt(
      { class: styles.keys },
      ...shortcut.combos.flatMap((combo, index) =>
        index === 0
          ? keyCaps(combo)
          : [
              h.span({ class: `shortcut-or ${styles.separator}`, "aria-hidden": "true" }, "/"),
              ...keyCaps(combo),
            ],
      ),
    ),
    h.dd(
      { class: styles.label },
      t(shortcut.label),
      shortcut.scope !== undefined ? h.span({ class: "muted" }, ` · ${t(shortcut.scope)}`) : null,
    ),
  ),
];

const goPair = (shortcut: (typeof goShortcuts)[number]) => [
  h.div(
    { class: `shortcut-row ${styles.row}` },
    h.dt(
      { class: styles.keys },
      h.kbd({ class: `kbd` }, "G"),
      h.span({ class: `shortcut-then ${styles.separator}` }, t("player.help.then")),
      h.kbd({ class: `kbd` }, shortcut.key.toUpperCase()),
    ),
    h.dd({ class: styles.label }, t("player.help.go", { place: t(shortcut.place) })),
  ),
];

type ShortcutRow = ReturnType<typeof shortcutPair>[number];

const group = (options: { readonly title: string; readonly rows: ReadonlyArray<ShortcutRow> }) =>
  h.section(
    { class: `shortcut-group ${styles.group}` },
    h.h3({ class: `shortcut-group-title ${styles.groupTitle}` }, options.title),
    h.dl({ class: `shortcut-dl ${styles.list}` }, ...options.rows),
  );

export const ShortcutHelp = (overrides: ShortcutOverrides) =>
  h.div(
    { class: `shortcut-columns ${styles.columns}` },
    group({
      title: t("player.help.playback"),
      rows: [
        ...PlayerShortcutAction.literals.flatMap((action) => {
          const chord = playerChord(overrides, action);
          return chord === null
            ? []
            : shortcutPair({ label: playerShortcutLabel(action), combos: [shortcutCaps(chord)] });
        }),
        ...shortcutPair({ label: "player.help.close", combos: [["Escape"]] }),
      ],
    }),
    h.div(
      { class: `shortcut-stack ${styles.stack}` },
      group({
        title: t("player.help.navigation"),
        rows: [
          ...navigationShortcuts.flatMap((shortcut) => shortcutPair(shortcut)),
          ...goShortcuts.flatMap((shortcut) => goPair(shortcut)),
        ],
      }),
      group({
        title: t("player.help.lists"),
        rows: listShortcuts.flatMap((shortcut) => shortcutPair(shortcut)),
      }),
    ),
  );
