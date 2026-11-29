import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { SonarApiError } from "@sonar/api-client";
import { Effect, Layer, Schema, Stream } from "effect";
import { api } from "../lib/client.ts";
import { focusPlaylist, inspector } from "../lib/inspector.ts";
import { Track } from "./schemas.ts";

export const PlaylistSchema = Schema.Struct({
  id: Schema.String,
  ownerId: Schema.String,
  name: Schema.String,
  description: Schema.NullOr(Schema.String),
  mode: Schema.Literals(["manual", "auto", "hybrid"]),
  rule: Schema.NullOr(Schema.String),
  frozen: Schema.Boolean,
  coverId: Schema.NullOr(Schema.String),
  itemCount: Schema.Number,
  durationMs: Schema.Number,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  sortHint: Schema.String,
});

const PlaylistMode = Schema.Literals(["manual", "auto", "hybrid"]);

const PinnedItem = Schema.Struct({
  trackId: Schema.String,
  position: Schema.Number,
  origin: Schema.Literals(["manual", "pin", "exclusion"]),
  addedAt: Schema.String,
  addedBy: Schema.NullOr(Schema.String),
  track: Track,
});

type Pinned = typeof PinnedItem.Type;

const modeLabel = {
  manual: "manuelle",
  auto: "automatique",
  hybrid: "hybride",
} as const;

const examples = ["genre:rap-fr", "energie>=4", "contexte:soirée -version:live", "sort:-playCount"];

const errorText = (error: unknown): string =>
  error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Échec";

export const RuleEditorMessage = UiSchema.TaggedEnum({
  FocusedPlaylist: { playlist: Schema.NullOr(PlaylistSchema) },
  UpdatedMode: { mode: PlaylistMode },
  UpdatedRule: { rule: Schema.String },
  ClickedExample: { example: Schema.String },
  ClickedSave: {},
  ClickedResolve: {},
  ClickedRemovePinned: { trackId: Schema.String },
  SucceededSaveRule: { playlist: PlaylistSchema },
  FailedSaveRule: { message: Schema.String },
  SucceededResolve: { itemCount: Schema.Number, durationMs: Schema.Number },
  FailedResolve: { message: Schema.String },
  SucceededListPinned: { pinned: Schema.Array(PinnedItem) },
  FailedListPinned: { message: Schema.String },
  SucceededRemovePinned: {},
  FailedRemovePinned: { message: Schema.String },
});

export const RuleEditorModel = Schema.Struct({
  playlist: Schema.NullOr(PlaylistSchema),
  pins: Schema.Number,
  mode: PlaylistMode,
  rule: Schema.String,
  message: Schema.String,
  resolved: Schema.NullOr(Schema.Struct({ itemCount: Schema.Number, durationMs: Schema.Number })),
  pinned: Schema.Array(PinnedItem),
});

export class SaveRule extends Command.Service<SaveRule>()("ruleEditor/SaveRule", {
  args: {
    playlistId: Schema.String,
    mode: PlaylistMode,
    rule: Schema.NullOr(Schema.String),
  },
  success: RuleEditorMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ playlistId, mode, rule }) =>
    Effect.promise(() => api.playlists.update(playlistId, { mode, rule })).pipe(
      Effect.match({
        onSuccess: (playlist) => RuleEditorMessage.SucceededSaveRule({ playlist }),
        onFailure: (error) => RuleEditorMessage.FailedSaveRule({ message: errorText(error) }),
      }),
    ),
  );
}

export class ResolvePlaylist extends Command.Service<ResolvePlaylist>()(
  "ruleEditor/ResolvePlaylist",
  {
    args: { playlistId: Schema.String },
    success: RuleEditorMessage,
    mode: "switch",
  },
) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    Effect.promise(() => api.playlists.resolve(playlistId)).pipe(
      Effect.match({
        onSuccess: (resolved) =>
          RuleEditorMessage.SucceededResolve({
            itemCount: resolved.itemCount,
            durationMs: resolved.durationMs,
          }),
        onFailure: (error) => RuleEditorMessage.FailedResolve({ message: errorText(error) }),
      }),
    ),
  );
}

export class ListPinned extends Command.Service<ListPinned>()("ruleEditor/ListPinned", {
  args: { playlistId: Schema.String },
  success: RuleEditorMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ playlistId }) =>
    Effect.tryPromise({
      try: () => api.playlists.items(playlistId, { limit: 200 }),
      catch: errorText,
    }).pipe(
      Effect.flatMap((page) => Schema.decodeUnknownEffect(Schema.Array(PinnedItem))(page.items)),
      Effect.match({
        onSuccess: (items) =>
          RuleEditorMessage.SucceededListPinned({
            pinned: [...items.filter((item) => item.origin !== "manual")],
          }),
        onFailure: (error) => RuleEditorMessage.FailedListPinned({ message: errorText(error) }),
      }),
    ),
  );
}

export class RemovePinned extends Command.Service<RemovePinned>()("ruleEditor/RemovePinned", {
  args: { playlistId: Schema.String, trackId: Schema.String },
  success: RuleEditorMessage,
  mode: "switch",
}) {
  static readonly layer = this.toLayer(({ playlistId, trackId }) =>
    Effect.promise(() => api.playlists.removeItem(playlistId, trackId)).pipe(
      Effect.match({
        onSuccess: () => RuleEditorMessage.SucceededRemovePinned(),
        onFailure: (error) => RuleEditorMessage.FailedRemovePinned({ message: errorText(error) }),
      }),
    ),
  );
}

const RuleEditorDef = Html.component({
  name: "RuleEditor",
  restore: false,
  model: RuleEditorModel,
  message: RuleEditorMessage,
});

const focused = (playlist: typeof PlaylistSchema.Type | null): typeof RuleEditorModel.Type => ({
  playlist,
  pins: 0,
  mode: playlist === null ? "manual" : playlist.mode,
  rule: playlist === null || playlist.rule === null ? "" : playlist.rule,
  message: "",
  resolved: null,
  pinned: [],
});

const pinnedLabel = (item: Pinned): string =>
  `${item.origin === "pin" ? "pin" : "excl."} · ${item.track.title} ×`;

export const RuleEditor = RuleEditorDef.make({
  init: () => focused(inspector.playlist()),
  update: {
    FocusedPlaylist: ($, { playlist }) => {
      if (playlist === null) return $.set(focused(null));
      const current = $.model.playlist;
      const reload = ListPinned.make({ playlistId: playlist.id });
      if (current !== null && current.id === playlist.id) {
        const storedRule = playlist.rule === null ? "" : playlist.rule;
        const saved =
          storedRule !== (current.rule === null ? "" : current.rule) ||
          playlist.mode !== current.mode;
        if (!saved) {
          return $.evolve({ playlist, pins: (count) => count + 1 }).run(reload);
        }
      }
      return $.set(focused(playlist)).run(reload);
    },
    UpdatedMode: ($, { mode }) => $.evolve({ mode }),
    UpdatedRule: ($, { rule }) => $.evolve({ rule }),
    ClickedExample: ($, { example }) => $.evolve({ rule: example }),
    ClickedSave: ($) => {
      const playlist = $.model.playlist;
      if (playlist === null) return $.model;
      return $.evolve({ message: "" }).run(
        SaveRule.make({
          playlistId: playlist.id,
          mode: $.model.mode,
          rule: $.model.mode === "manual" ? null : $.model.rule.trim(),
        }),
      );
    },
    ClickedResolve: ($) => {
      const playlist = $.model.playlist;
      if (playlist === null) return $.model;
      return $.evolve({ message: "" }).run(ResolvePlaylist.make({ playlistId: playlist.id }));
    },
    ClickedRemovePinned: ($, { trackId }) => {
      const playlist = $.model.playlist;
      if (playlist === null) return $.model;
      return $.run(RemovePinned.make({ playlistId: playlist.id, trackId }));
    },
    SucceededSaveRule: ($, { playlist }) => {
      focusPlaylist(playlist);
      return $.evolve({
        playlist,
        mode: playlist.mode,
        rule: playlist.rule === null ? "" : playlist.rule,
        message: "Règle enregistrée.",
      });
    },
    FailedSaveRule: ($, { message }) => $.evolve({ message }),
    SucceededResolve: ($, { itemCount, durationMs }) =>
      $.evolve({ resolved: { itemCount, durationMs } }),
    FailedResolve: ($, { message }) => $.evolve({ resolved: null, message }),
    SucceededListPinned: ($, { pinned }) => $.evolve({ pinned: [...pinned] }),
    FailedListPinned: ($) => $.evolve({ pinned: [] }),
    SucceededRemovePinned: ($) => {
      const playlist = $.model.playlist;
      return playlist === null
        ? $.model
        : $.evolve({ resolved: null }).run(ListPinned.make({ playlistId: playlist.id }));
    },
    FailedRemovePinned: ($, { message }) => $.evolve({ message }),
  },
  subscriptions: () => [
    Subscription.make(
      "inspector",
      inspector.changes.pipe(
        Stream.map((playlist) => RuleEditorMessage.FocusedPlaylist({ playlist })),
      ),
    ),
  ],
  view: (h, model) => {
    const playlist = model.playlist;
    if (playlist === null)
      return h.div
        .class("inspector-empty")
        .children(
          h.p.class("muted").children("Sélectionne une playlist pour éditer sa règle."),
          h.p.class("mono", "muted").children("auto · hybrid · pins · exclusions"),
        );

    return h.div.class("inspector-body").children(
      h.header(
        h.span
          .class("chip")
          .attr("data-kind", model.mode === "manual" ? "gen" : "ctx")
          .children(modeLabel[model.mode]),
        h.strong(playlist.name),
      ),
      h.label.class("field").children(
        "Mode",
        h.select
          .value(model.mode)
          .on("change", ({ value }) =>
            RuleEditorMessage.UpdatedMode({
              mode: value === "auto" ? "auto" : value === "hybrid" ? "hybrid" : "manual",
            }),
          )
          .children(
            h.option.attr("value", "manual").children(modeLabel.manual),
            h.option.attr("value", "auto").children(modeLabel.auto),
            h.option.attr("value", "hybrid").children(modeLabel.hybrid),
          ),
      ),
      h.label.class("field").children(
        "Règle DSL",
        h.textarea
          .attr("rows", "5")
          .attr("placeholder", "genre:rap-fr -version:live sort:-addedAt")
          .value(model.rule)
          .disabled(model.mode === "manual")
          .on("input", ({ value }) => RuleEditorMessage.UpdatedRule({ rule: value })),
      ),
      h.div
        .class("chips")
        .children(
          examples.map((example) =>
            h.button
              .attr("type", "button")
              .class("chip")
              .on("click", RuleEditorMessage.ClickedExample({ example }))
              .children(example),
          ),
        ),
      h.h3("Pins et exclusions"),
      h.div.class("chips").children(
        model.pinned.map((item) =>
          h.button
            .attr("type", "button")
            .class("chip")
            .attr("data-kind", item.origin === "pin" ? "ctx" : "gen")
            .on("click", RuleEditorMessage.ClickedRemovePinned({ trackId: item.trackId }))
            .children(pinnedLabel(item)),
        ),
        model.pinned.length === 0 && h.span.class("muted").children("Aucun pin ni exclusion."),
      ),
      h.div
        .class("actions")
        .children(
          h.button
            .attr("type", "button")
            .class("primary", "small")
            .on("click", RuleEditorMessage.ClickedSave())
            .children("Enregistrer"),
          h.button
            .attr("type", "button")
            .class("link")
            .on("click", RuleEditorMessage.ClickedResolve())
            .children("Aperçu"),
        ),
      model.resolved !== null &&
        h.p
          .class("mono", "muted")
          .children(
            `${model.resolved.itemCount} pistes · ${Math.round(model.resolved.durationMs / 1000)}s · non enregistré`,
          ),
      model.message.length > 0 && h.p.class("error").children(model.message),
    );
  },
}).pipe(
  Component.provide(
    SaveRule.layer.pipe(
      Layer.merge(ResolvePlaylist.layer),
      Layer.merge(ListPinned.layer),
      Layer.merge(RemovePinned.layer),
    ),
  ),
);
