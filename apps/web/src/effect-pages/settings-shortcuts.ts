import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { fromStream } from "sigil/signal";
import { css } from "../design.ts";
import {
  PlayerShortcutAction,
  assignPlayerShortcut,
  disablePlayerShortcut,
  enablePlayerShortcut,
  keepsBrowserDefault,
  isDefaultPlayerShortcut,
  playerChord,
  playerShortcutLabel,
  playerShortcutPreferences,
  restorePlayerShortcuts,
  shortcutCaps,
} from "../lib/player-shortcuts.ts";
import { ToggleSwitch, ui } from "./page-kit.ts";

const t = createTranslator("fr");
const editId = (action: PlayerShortcutAction) => `shortcut-edit-${action}`;
const captureId = "player-shortcut-capture";
const hintId = "player-shortcut-capture-hint";
const issueId = "player-shortcut-capture-issue";
const titleId = "player-shortcuts-settings-title";

const styles = {
  current: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
  }),
  kbd: css.class({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minWidth: "24px",
    paddingInline: "1.5",
    paddingBlock: "0.5",
    borderRadius: "xs",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    fontFamily: "mono",
    fontSize: "xs",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  capture: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
    marginTop: "2",
    padding: "3",
    borderRadius: "sm",
    backgroundColor: "surface2",
  }),
};

const CaptureIssue = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("reserved") }),
  Schema.Struct({ kind: Schema.Literal("conflict"), action: PlayerShortcutAction }),
]);

const CaptureState = Schema.NullOr(
  Schema.Struct({ action: PlayerShortcutAction, issue: Schema.NullOr(CaptureIssue) }),
);

const captureMachine = valueMachine({
  name: "settings-shortcuts-capture",
  schema: CaptureState,
  initial: null,
  events: {
    Edit: { action: PlayerShortcutAction },
    Blur: { action: PlayerShortcutAction },
    Cancel: {},
    Complete: { action: PlayerShortcutAction },
    Reject: { action: PlayerShortcutAction, issue: CaptureIssue },
    Clear: {},
  },
  on: {
    Edit: (_state, { action }) => ({ action, issue: null }),
    Blur: (state, { action }) => (state?.action === action ? null : state),
    Cancel: () => null,
    Complete: (state, { action }) => (state?.action === action ? null : state),
    Reject: (state, { action, issue }) => (state?.action === action ? { action, issue } : state),
    Clear: () => null,
  },
});

const captureError = (issue: typeof CaptureIssue.Type | null): string => {
  if (issue === null) return "";
  if (issue.kind === "reserved") return t("settings.shortcuts.reserved");
  return t("settings.shortcuts.conflict", { action: t(playerShortcutLabel(issue.action)) });
};

const focusById = (id: string): void => {
  globalThis.document?.getElementById(id)?.focus();
};

export const SettingsShortcuts = component(() =>
  Effect.gen(function* () {
    const overrides = yield* fromStream(
      playerShortcutPreferences.changes,
      playerShortcutPreferences.get(),
    );
    const capture = yield* useMachine(captureMachine);

    const restoreDefault = (action: PlayerShortcutAction) => {
      capture.send.Clear();
      const result = enablePlayerShortcut(action);
      if (result.kind === "conflict") {
        capture.send.Edit({ action });
        capture.send.Reject({ action, issue: result });
        queueMicrotask(() => focusById(captureId));
        return;
      }
      focusById(editId(action));
    };

    return h.section(
      {
        class: `panel settings-subpanel ${ui.card} ${ui.stack}`,
        "aria-labelledby": titleId,
      },
      h.h3({ id: titleId }, t("settings.shortcuts.title")),
      h.ul(
        { class: `settings-shortcuts-list ${ui.list}`, role: "list" },
        ...PlayerShortcutAction.literals.map((action) => {
          const label = t(playerShortcutLabel(action));
          const chord = () => playerChord(overrides(), action);
          const activeCapture = () => {
            const current = capture.value();
            return current !== null && current.action === action ? current : null;
          };

          return h.li(
            h.div(
              { class: `row ${ui.rowBetween}` },
              h.span({ class: "title" }, label),
              h.span({ class: `settings-shortcut-current ${styles.current}` }, () => {
                const currentChord = chord();
                return currentChord === null
                  ? h.span({ class: `muted ${ui.muted}` }, t("settings.shortcuts.off"))
                  : shortcutCaps(currentChord).map((cap) =>
                      h.kbd({ class: `kbd ${styles.kbd}` }, cap),
                    );
              }),
              h.div(
                { class: `actions ${styles.actions}` },
                h.button(
                  {
                    class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                    type: "button",
                    id: editId(action),
                    "aria-label": t("settings.shortcuts.editAction", { action: label }),
                    onClick: () => {
                      capture.send.Edit({ action });
                      queueMicrotask(() => focusById(captureId));
                    },
                  },
                  t("settings.shortcuts.edit"),
                ),
                Show({
                  when: () => chord() !== null && !isDefaultPlayerShortcut(overrides(), action),
                  children: () =>
                    h.button(
                      {
                        class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                        type: "button",
                        "aria-label": t("settings.shortcuts.resetAction", { action: label }),
                        onClick: () => restoreDefault(action),
                      },
                      t("settings.shortcuts.reset"),
                    ),
                }),
                ToggleSwitch({
                  checked: () => chord() !== null,
                  label: () =>
                    chord() !== null
                      ? t("settings.shortcuts.disableAction", { action: label })
                      : t("settings.shortcuts.enableAction", { action: label }),
                  onChange: (enabled) => {
                    if (enabled) {
                      restoreDefault(action);
                      return;
                    }
                    capture.send.Clear();
                    disablePlayerShortcut(action);
                    focusById(editId(action));
                  },
                }),
              ),
            ),
            Show({
              when: activeCapture,
              children: (cap) =>
                h.div(
                  { class: `settings-shortcut-capture ${styles.capture}` },
                  h.label(
                    { for: captureId, class: ui.label },
                    t("settings.shortcuts.capture", { action: label }),
                  ),
                  h.p(
                    { class: `muted ${ui.muted}`, id: hintId },
                    t("settings.shortcuts.captureHint"),
                  ),
                  h.input({
                    class: `input ${ui.input}`,
                    id: captureId,
                    readonly: true,
                    "aria-describedby": () =>
                      cap().issue === null ? hintId : `${hintId} ${issueId}`,
                    "aria-invalid": () => (cap().issue !== null ? "true" : "false"),
                    onBlur: () => capture.send.Blur({ action }),
                    onKeyDown: (event) => {
                      const press = {
                        key: event.key,
                        alt: event.altKey,
                        ctrl: event.ctrlKey,
                        meta: event.metaKey,
                      };
                      if (
                        event.isComposing ||
                        event.repeat ||
                        ["Tab", "Alt", "Shift", "Control", "Meta", "AltGraph"].includes(
                          press.key,
                        ) ||
                        keepsBrowserDefault(press)
                      ) {
                        return;
                      }
                      event.preventDefault();
                      if (press.key === "Escape") {
                        capture.send.Cancel();
                        focusById(editId(action));
                        return;
                      }
                      const result = assignPlayerShortcut({ action, press });
                      if (result.kind === "assigned") {
                        capture.send.Complete({ action });
                        focusById(editId(action));
                      } else {
                        capture.send.Reject({ action, issue: result });
                      }
                    },
                  }),
                  h.p({ class: `field-error ${ui.error}`, id: issueId, role: "status" }, () =>
                    captureError(cap().issue),
                  ),
                ),
            }),
          );
        }),
      ),
      h.div(
        { class: `actions ${styles.actions}` },
        h.button(
          {
            class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
            type: "button",
            onClick: () => {
              capture.send.Clear();
              restorePlayerShortcuts();
            },
          },
          t("settings.shortcuts.restore"),
        ),
      ),
    );
  }),
);
