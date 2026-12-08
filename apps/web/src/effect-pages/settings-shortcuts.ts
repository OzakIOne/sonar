import { Command, Component, Mount, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import {
  PlayerShortcutAction,
  ShortcutPress,
  StoredPlayerShortcuts,
  assignPlayerShortcut,
  disablePlayerShortcut,
  keepsBrowserDefault,
  playerChord,
  playerShortcutLabel,
  playerShortcutPreferences,
  restorePlayerShortcuts,
  shortcutCaps,
} from "../lib/player-shortcuts.ts";

const t = createTranslator("fr");
const editId = (action: PlayerShortcutAction) => `shortcut-edit-${action}`;
const captureId = "player-shortcut-capture";
const hintId = "player-shortcut-capture-hint";
const issueId = "player-shortcut-capture-issue";
const titleId = "player-shortcuts-settings-title";

const CaptureIssue = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("reserved") }),
  Schema.Struct({ kind: Schema.Literal("conflict"), action: PlayerShortcutAction }),
]);

const SettingsShortcutsMessage = UiSchema.TaggedEnum({
  ChangedShortcuts: { overrides: Schema.toType(StoredPlayerShortcuts) },
  ClickedEdit: { action: PlayerShortcutAction },
  ClickedDisable: { action: PlayerShortcutAction },
  ClickedRestore: {},
  BlurredCapture: { action: PlayerShortcutAction },
  PressedCancelCapture: {},
  PressedCaptureKey: { press: ShortcutPress },
  CompletedCapture: { action: PlayerShortcutAction },
  RejectedCapture: { action: PlayerShortcutAction, issue: CaptureIssue },
});

const FocusShortcutCapture = Mount.make("FocusShortcutCapture", {}, (input: HTMLInputElement) =>
  Effect.sync(() => input.focus()).pipe(Effect.as(Component.noop)),
);
const FocusShortcutEdit = Command.make(
  "FocusShortcutEdit",
  { args: { action: PlayerShortcutAction } },
  ({ action }) =>
    Effect.sync(() => {
      if (typeof document !== "undefined") document.getElementById(editId(action))?.focus();
    }).pipe(Effect.as(Component.noop)),
);

const SaveShortcut = Command.make(
  "SaveShortcut",
  { args: { action: PlayerShortcutAction, press: ShortcutPress } },
  (options) =>
    Effect.sync(() => {
      const result = assignPlayerShortcut(options);
      if (result.kind === "assigned")
        return SettingsShortcutsMessage.CompletedCapture({ action: options.action });
      return SettingsShortcutsMessage.RejectedCapture({ action: options.action, issue: result });
    }),
);
const DisableShortcut = Command.make(
  "DisableShortcut",
  { args: { action: PlayerShortcutAction } },
  ({ action }) => Effect.sync(() => disablePlayerShortcut(action)).pipe(Effect.as(Component.noop)),
);
const RestoreShortcuts = Command.make("RestoreShortcuts", {}, () =>
  Effect.sync(restorePlayerShortcuts).pipe(Effect.as(Component.noop)),
);

const captureError = (issue: typeof CaptureIssue.Type | null) => {
  if (issue === null) return "";
  if (issue.kind === "reserved") return t("settings.shortcuts.reserved");
  return t("settings.shortcuts.conflict", { action: t(playerShortcutLabel(issue.action)) });
};

export const SettingsShortcuts = Html.component({
  name: "SettingsShortcuts",
  model: Schema.Struct({
    overrides: Schema.toType(StoredPlayerShortcuts),
    capture: Schema.NullOr(
      Schema.Struct({ action: PlayerShortcutAction, issue: Schema.NullOr(CaptureIssue) }),
    ),
  }),
  message: SettingsShortcutsMessage,
  restore: false,
}).make({
  init: () => ({ overrides: playerShortcutPreferences.get(), capture: null }),
  subscriptions: () => [
    Subscription.make(
      "player-shortcut-settings",
      playerShortcutPreferences.changes.pipe(
        Stream.map((overrides) => SettingsShortcutsMessage.ChangedShortcuts({ overrides })),
      ),
    ),
  ],
  update: {
    ChangedShortcuts: ($, { overrides }) => $.evolve({ overrides }),
    ClickedEdit: ($, { action }) => $.evolve({ capture: { action, issue: null } }),
    ClickedDisable: ($, { action }) =>
      $.evolve({ capture: null })
        .run(DisableShortcut.make({ action }))
        .run(FocusShortcutEdit.make({ action })),
    ClickedRestore: ($) => $.evolve({ capture: null }).run(RestoreShortcuts.make()),
    BlurredCapture: ($, { action }) =>
      $.model.capture?.action === action ? $.evolve({ capture: null }) : $.model,
    PressedCancelCapture: ($) => {
      const capture = $.model.capture;
      if (capture === null) return $.model;
      return $.evolve({ capture: null }).run(FocusShortcutEdit.make({ action: capture.action }));
    },
    PressedCaptureKey: ($, { press }) => {
      const capture = $.model.capture;
      if (capture === null) return $.model;
      return $.run(SaveShortcut.make({ action: capture.action, press }));
    },
    CompletedCapture: ($, { action }) =>
      $.model.capture?.action === action
        ? $.evolve({ capture: null }).run(FocusShortcutEdit.make({ action }))
        : $.model,
    RejectedCapture: ($, { action, issue }) =>
      $.model.capture?.action === action ? $.evolve({ capture: { action, issue } }) : $.model,
  },
  view: (h, model) =>
    h.section
      .class("panel settings-subpanel")
      .attr("aria-labelledby", titleId)
      .children(
        h.h3.attr("id", titleId).children(t("settings.shortcuts.title")),
        h.ul
          .class("settings-shortcuts-list")
          .attr("role", "list")
          .children(
            PlayerShortcutAction.literals.map((action) => {
              const label = t(playerShortcutLabel(action));
              const chord = playerChord(model.overrides, action);
              const capture = model.capture?.action === action ? model.capture : null;
              return h.li.key(action).children(
                h.div.class("row").children(
                  h.span.class("title").children(label),
                  h.span
                    .class("settings-shortcut-current")
                    .children(
                      chord === null
                        ? h.span.class("muted").children(t("settings.shortcuts.off"))
                        : shortcutCaps(chord).map((cap) => h.kbd.class("kbd").children(cap)),
                    ),
                  h.div.class("actions").children(
                    h.button
                      .class("btn btn-secondary btn-sm")
                      .attrs({
                        type: "button",
                        id: editId(action),
                        "aria-label": t("settings.shortcuts.editAction", { action: label }),
                      })
                      .on("click", SettingsShortcutsMessage.ClickedEdit({ action }))
                      .children(t("settings.shortcuts.edit")),
                    h.button
                      .class("btn btn-ghost btn-sm")
                      .attrs({
                        type: "button",
                        "aria-label": t("settings.shortcuts.disableAction", { action: label }),
                      })
                      .disabled(chord === null)
                      .on("click", SettingsShortcutsMessage.ClickedDisable({ action }))
                      .children(t("settings.shortcuts.disable")),
                  ),
                ),
                capture === null
                  ? null
                  : h.div.class("settings-shortcut-capture").children(
                      h.label
                        .attr("for", captureId)
                        .children(t("settings.shortcuts.capture", { action: label })),
                      h.p
                        .class("muted")
                        .attr("id", hintId)
                        .children(t("settings.shortcuts.captureHint")),
                      h.input
                        .class("input")
                        .attrs({
                          id: captureId,
                          readonly: "",
                          "aria-describedby":
                            capture.issue === null ? hintId : `${hintId} ${issueId}`,
                          "aria-invalid": capture.issue !== null ? "true" : "false",
                        })
                        .onMount(FocusShortcutCapture())
                        .on("blur", SettingsShortcutsMessage.BlurredCapture({ action }))
                        .on(
                          "keydown",
                          (press) => {
                            if (
                              press.composing ||
                              press.repeat ||
                              ["Tab", "Alt", "Shift", "Control", "Meta", "AltGraph"].includes(
                                press.key,
                              ) ||
                              keepsBrowserDefault(press)
                            )
                              return undefined;
                            if (press.key === "Escape")
                              return SettingsShortcutsMessage.PressedCancelCapture();
                            return SettingsShortcutsMessage.PressedCaptureKey({ press });
                          },
                          { preventDefault: true },
                        ),
                      h.p
                        .class("field-error")
                        .attrs({ id: issueId, role: "status" })
                        .children(captureError(capture.issue)),
                    ),
              );
            }),
          ),
        h.div
          .class("actions")
          .children(
            h.button
              .class("btn btn-secondary btn-sm")
              .attr("type", "button")
              .on("click", SettingsShortcutsMessage.ClickedRestore())
              .children(t("settings.shortcuts.restore")),
          ),
      ),
});
