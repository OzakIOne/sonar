import { Command, Component, Subscription, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema, Stream } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration } from "../lib/format.ts";
import { FocusPlaylist, inspector } from "../lib/inspector.ts";
import {
  applyRuleCompletion,
  findMissingRuleTags,
  suggestRuleCompletions,
  type AutocompleteTag,
} from "../lib/rule-autocomplete.ts";
import { autoAliasesForTag, displayNameFromRuleValue } from "../lib/tag-helpers.ts";
import { ShowToast, Toasts } from "../lib/toast.ts";
import { guardedBlock } from "./navigation-guard.ts";
import { GetPlaylist, ListPlaylistItems } from "./playlist-detail.ts";
import { ListPlaylists } from "./playlists.ts";
import { FacetTags, RecentPlaylists } from "./queries.ts";
import { QueryError, queryErrorText, queryFailure, RunQuery } from "./run-query.ts";
import {
  FacetName,
  Playlist as PlaylistSchema,
  PlaylistItemDetail as PinnedItem,
  PlaylistMode,
} from "./schemas.ts";

const t = createTranslator("fr");

type PlaylistMode = typeof PlaylistMode.Type;

const modes: ReadonlyArray<PlaylistMode> = ["manual", "auto", "hybrid"];

const examples = [
  { query: "genre:rap-fr", label: "rules.example.rap" },
  { query: "energie>=4", label: "rules.example.energy" },
  { query: "contexte:soirée -version:live", label: "rules.example.party" },
  { query: "sort:-playCount", label: "rules.example.popular" },
] as const;

const previewLimit = 500;
const ruleFieldId = "rule-editor-rule";
const ruleErrorId = "rule-editor-error";

export const RuleEditorMessage = UiSchema.TaggedEnum({
  FocusedPlaylist: { playlist: Schema.NullOr(PlaylistSchema) },
  UpdatedMode: { mode: PlaylistMode },
  UpdatedRule: { rule: Schema.String },
  ClickedExample: { example: Schema.String },
  ClickedSuggestion: { insert: Schema.String },
  ClickedCreateMissingTag: { facet: FacetName, rawValue: Schema.String, slug: Schema.String },
  SucceededCreateMissingTag: { name: Schema.String, aliasCount: Schema.Number },
  FailedCreateMissingTag: { name: Schema.String },
  ClickedSave: {},
  ClickedDiscard: {},
  DiscardedDraft: {},
  ClickedRemovePinned: { trackId: Schema.String },
  SucceededSaveRule: { playlist: PlaylistSchema },
  FailedSaveRule: { message: Schema.String },
  SucceededListPinned: { pinned: Schema.Array(PinnedItem) },
  FailedListPinned: {},
  SucceededRemovePinned: {},
  FailedRemovePinned: {},
});

const RuleEditorProps = Schema.Struct({
  playlistId: Schema.optional(Schema.String),
});

const RuleEditorModel = Schema.Struct({
  playlist: Schema.NullOr(PlaylistSchema),
  mode: PlaylistMode,
  rule: Schema.String,
  saving: Schema.Boolean,
  saveError: Schema.NullOr(Schema.String),
  pinned: Schema.Array(PinnedItem),
});

type Model = typeof RuleEditorModel.Type;

export class SaveRule extends Command.Service<SaveRule>()("ruleEditor/SaveRule", {
  args: {
    playlistId: Schema.String,
    mode: PlaylistMode,
    rule: Schema.NullOr(Schema.String),
  },
  success: RuleEditorMessage,
  mode: "switch",
  invalidates: ({ playlistId }) => [
    GetPlaylist.entry({ playlistId }),
    ListPlaylistItems.entry({ playlistId }),
    ListPlaylists.entry({}),
    RecentPlaylists.entry({}),
  ],
}) {
  static readonly layer = this.toLayer(({ playlistId, mode, rule }) =>
    Effect.tryPromise({
      try: () => api.playlists.update(playlistId, { mode, rule }),
      catch: queryFailure,
    }).pipe(
      Effect.flatMap((playlist) =>
        Schema.decodeUnknownEffect(PlaylistSchema)(playlist).pipe(Effect.mapError(queryFailure)),
      ),
      Effect.match({
        onSuccess: (playlist) => RuleEditorMessage.SucceededSaveRule({ playlist }),
        onFailure: (failure) =>
          RuleEditorMessage.FailedSaveRule({
            message: queryErrorText(failure),
          }),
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
    Effect.tryPromise(() => api.playlists.items(playlistId, { limit: 200 })).pipe(
      Effect.flatMap((page) => Schema.decodeUnknownEffect(Schema.Array(PinnedItem))(page.items)),
      Effect.match({
        onSuccess: (items) =>
          RuleEditorMessage.SucceededListPinned({
            pinned: items.filter((item) => item.origin !== "manual"),
          }),
        onFailure: () => RuleEditorMessage.FailedListPinned(),
      }),
    ),
  );
}

class RemovePinned extends Command.Service<RemovePinned>()("ruleEditor/RemovePinned", {
  args: { playlistId: Schema.String, trackId: Schema.String },
  success: RuleEditorMessage,
  mode: "switch",
  invalidates: ({ playlistId }) => [
    GetPlaylist.entry({ playlistId }),
    ListPlaylistItems.entry({ playlistId }),
  ],
}) {
  static readonly layer = this.toLayer(({ playlistId, trackId }) =>
    Effect.tryPromise(() => api.playlists.removeItem(playlistId, trackId)).pipe(
      Effect.match({
        onSuccess: () => RuleEditorMessage.SucceededRemovePinned(),
        onFailure: () => RuleEditorMessage.FailedRemovePinned(),
      }),
    ),
  );
}

export class CreateMissingTag extends Command.Service<CreateMissingTag>()(
  "ruleEditor/CreateMissingTag",
  {
    args: { facet: FacetName, rawValue: Schema.String, slug: Schema.String },
    success: RuleEditorMessage,
    mode: "queue",
    invalidates: () => [FacetTags.entry({})],
  },
) {
  static readonly layer = this.toLayer(({ facet, rawValue, slug }) => {
    const name = displayNameFromRuleValue(rawValue);
    const aliases = autoAliasesForTag(name, slug);
    return Effect.tryPromise(() =>
      api.tags.create({
        facet,
        slug,
        name,
        ...(aliases.length > 0 ? { aliases: [...aliases] } : {}),
      }),
    ).pipe(
      Effect.match({
        onSuccess: () =>
          RuleEditorMessage.SucceededCreateMissingTag({ name, aliasCount: aliases.length }),
        onFailure: () => RuleEditorMessage.FailedCreateMissingTag({ name }),
      }),
    );
  });
}

export class PromptCreateMissingTag extends Command.Service<PromptCreateMissingTag>()(
  "ruleEditor/PromptCreateMissingTag",
  {
    args: { facet: FacetName, rawValue: Schema.String, slug: Schema.String },
    mode: "queue",
    invalidates: () => [FacetTags.entry({})],
  },
) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const toasts = yield* Toasts;
      return ({ facet, rawValue, slug }) => {
        const name = displayNameFromRuleValue(rawValue);
        const aliases = autoAliasesForTag(name, slug);
        return toasts
          .show({
            message: t("rules.editor.missingTagToast", { name }),
            tone: "neutral",
            action: {
              label: t("rules.editor.createMissingTag", { name }),
              onAction: Effect.tryPromise(() =>
                api.tags.create({
                  facet,
                  slug,
                  name,
                  ...(aliases.length > 0 ? { aliases: [...aliases] } : {}),
                }),
              ).pipe(
                Effect.matchEffect({
                  onSuccess: () =>
                    toasts.show({
                      message:
                        aliases.length > 0
                          ? t("rules.editor.tagCreatedWithAliases", {
                              name,
                              count: String(aliases.length),
                            })
                          : t("rules.editor.tagCreated", { name }),
                      tone: "success",
                    }),
                  onFailure: () =>
                    toasts.show({
                      message: t("rules.editor.tagCreateFailed", { name }),
                      tone: "danger",
                    }),
                }),
                Effect.asVoid,
              ),
            },
          })
          .pipe(Effect.asVoid);
      };
    }),
  );
}

const storedRule = (playlist: typeof PlaylistSchema.Type): string => playlist.rule ?? "";

const matchingPlaylist = (
  playlist: typeof PlaylistSchema.Type | null,
  playlistId: string | undefined,
): typeof PlaylistSchema.Type | null => {
  if (playlist === null) return null;
  if (playlistId !== undefined && playlist.id !== playlistId) return null;
  return playlist;
};

const splitTokens = (text: string): ReadonlyArray<string> => {
  const trimmed = text.trim();
  return trimmed.length === 0 ? [] : trimmed.split(/\s+/);
};

const hasCriterion = (rule: string, example: string): boolean => {
  const tokens = splitTokens(rule);
  const criteria = splitTokens(example);
  return criteria.length > 0 && criteria.every((token) => tokens.includes(token));
};

const toggleCriterion = (rule: string, example: string): string => {
  const tokens = splitTokens(rule);
  const criteria = splitTokens(example);
  if (tokens.length === 0) return example;
  if (criteria.length === 0) return rule;
  if (criteria.every((token) => tokens.includes(token))) {
    return tokens.filter((token) => !criteria.includes(token)).join(" ");
  }
  const hasSort = criteria.some((token) => token.startsWith("sort:"));
  const base = hasSort ? tokens.filter((token) => !token.startsWith("sort:")) : tokens;
  const additions = criteria.filter((token) => !base.includes(token));
  return [...base, ...additions].join(" ");
};

const focused = (playlist: typeof PlaylistSchema.Type | null): Model => ({
  playlist,
  mode: playlist === null ? "manual" : playlist.mode,
  rule: playlist === null ? "" : storedRule(playlist),
  saving: false,
  saveError: null,
  pinned: [],
});

const discardDraft = (model: Model): Model => {
  const playlist = model.playlist;
  if (playlist === null) return model;
  return {
    ...focused(playlist),
    pinned: model.pinned,
  };
};

const dirty = (model: Model): boolean => {
  const playlist = model.playlist;
  if (playlist === null) return false;
  if (playlist.mode !== model.mode) return true;
  return model.mode !== "manual" && storedRule(playlist) !== model.rule;
};

const previewArgs = (model: Model) => {
  const rule = model.rule.trim();
  if (model.playlist === null || model.mode === "manual" || rule.length === 0) return undefined;
  return { query: rule, limit: previewLimit };
};

const RuleEditorDef = Html.component({
  name: "RuleEditor",
  restore: (model) => ({ ...model, saving: false }),
  props: RuleEditorProps,
  model: RuleEditorModel,
  message: RuleEditorMessage,
  queries: {
    preview: { query: RunQuery, debounce: "300 millis", args: ({ model }) => previewArgs(model) },
    tags: {
      query: FacetTags,
      args: ({ model }) => (model.playlist !== null && model.mode !== "manual" ? {} : undefined),
    },
  },
});

const totalSeconds = (items: ReadonlyArray<{ readonly durationMs: number }>): number =>
  items.reduce((sum, item) => sum + item.durationMs, 0) / 1000;

const previewSummary = (value: {
  readonly items: ReadonlyArray<{ readonly durationMs: number }>;
  readonly total: number;
}): string => {
  const tracks = countLabel({ count: value.total, noun: "tracks" });
  if (value.items.length < value.total) {
    return t("rules.editor.preview", { tracks, duration: "" }).replace(/\s*·\s*$/, "");
  }
  return t("rules.editor.preview", {
    tracks,
    duration: formatTotalDuration(totalSeconds(value.items)),
  });
};

export const RuleEditor = RuleEditorDef.make({
  init: ({ props }) => focused(matchingPlaylist(inspector.playlist(), props.playlistId)),
  update: {
    FocusedPlaylist: ($, { playlist }) => {
      const matched = matchingPlaylist(playlist, $.props.playlistId);
      if (matched === null) return $.set(focused(null));
      const reload = ListPinned.make({ playlistId: matched.id });
      const current = $.model.playlist;
      const samePlaylist = current !== null && current.id === matched.id;
      const unchanged =
        samePlaylist &&
        storedRule(matched) === storedRule(current) &&
        matched.mode === current.mode;
      if (unchanged) return $.evolve({ playlist: matched }).run(reload);
      return $.set({ ...focused(matched), pinned: samePlaylist ? $.model.pinned : [] }).run(reload);
    },
    UpdatedMode: ($, { mode }) => $.evolve({ mode, saveError: null }),
    UpdatedRule: ($, { rule }) => $.evolve({ rule, saveError: null }),
    ClickedExample: ($, { example }) =>
      $.evolve({ rule: toggleCriterion($.model.rule, example), saveError: null }),
    ClickedSuggestion: ($, { insert }) =>
      $.evolve({
        rule: applyRuleCompletion($.model.rule, {
          id: "",
          label: "",
          detail: "",
          insert,
          kind: "tag",
        }),
        saveError: null,
      }),
    ClickedCreateMissingTag: ($, { facet, rawValue, slug }) =>
      $.run(CreateMissingTag.make({ facet, rawValue, slug })),
    SucceededCreateMissingTag: ($, { name, aliasCount }) =>
      $.run(
        ShowToast.make({
          message:
            aliasCount > 0
              ? t("rules.editor.tagCreatedWithAliases", { name, count: String(aliasCount) })
              : t("rules.editor.tagCreated", { name }),
          tone: "success",
        }),
      ),
    FailedCreateMissingTag: ($, { name }) =>
      $.run(
        ShowToast.make({
          message: t("rules.editor.tagCreateFailed", { name }),
          tone: "danger",
        }),
      ),
    ClickedSave: ($) => {
      const playlist = $.model.playlist;
      if (
        playlist === null ||
        $.model.saving ||
        !dirty($.model) ||
        ($.model.mode !== "manual" && $.model.rule.trim().length === 0)
      )
        return $.model;
      return $.evolve({ saving: true, saveError: null }).run(
        SaveRule.make({
          playlistId: playlist.id,
          mode: $.model.mode,
          rule: $.model.mode === "manual" ? null : $.model.rule.trim(),
        }),
      );
    },
    ClickedDiscard: ($) => discardDraft($.model),
    DiscardedDraft: ($) => discardDraft($.model),
    ClickedRemovePinned: ($, { trackId }) => {
      const playlist = $.model.playlist;
      if (playlist === null) return $.model;
      return $.evolve({
        pinned: (pinned) => pinned.filter((item) => item.trackId !== trackId),
      }).run(RemovePinned.make({ playlistId: playlist.id, trackId }));
    },
    SucceededSaveRule: ($, { playlist }) => {
      const modeChanged = $.model.playlist !== null && $.model.playlist.mode !== playlist.mode;
      const savedRule = storedRule(playlist);
      const availableTags: ReadonlyArray<AutocompleteTag> = AsyncResult.isSuccess($.queries.tags)
        ? $.queries.tags.value.items
        : [];
      const missing =
        playlist.mode !== "manual" && AsyncResult.isSuccess($.queries.tags)
          ? findMissingRuleTags(savedRule, availableTags)
          : [];
      const firstMissing = missing[0];
      const nextStep = $.evolve({
        playlist,
        mode: playlist.mode,
        rule: savedRule,
        saving: false,
        saveError: null,
      });
      if (firstMissing !== undefined) {
        return nextStep.run(
          FocusPlaylist.make({ playlist }),
          PromptCreateMissingTag.make({
            facet: firstMissing.facet,
            rawValue: firstMissing.rawValue,
            slug: firstMissing.slug,
          }),
        );
      }
      return nextStep.run(
        FocusPlaylist.make({ playlist }),
        ShowToast.make({
          message:
            modeChanged && playlist.mode === "manual"
              ? t("rules.editor.modeSaved", { mode: t("playlist.modeLower.manual") })
              : t("rules.editor.saved"),
          tone: "success",
        }),
      );
    },
    FailedSaveRule: ($, { message }) => $.evolve({ saving: false, saveError: message }),
    SucceededListPinned: ($, { pinned }) => $.evolve({ pinned: [...pinned] }),
    FailedListPinned: ($) => $.evolve({ pinned: [] }),
    SucceededRemovePinned: ($) => {
      const playlist = $.model.playlist;
      return playlist === null ? $.model : $.run(ListPinned.make({ playlistId: playlist.id }));
    },
    FailedRemovePinned: ($) => {
      const playlist = $.model.playlist;
      const toast = ShowToast.make({ message: t("rules.editor.pinFailed"), tone: "danger" });
      return playlist === null
        ? $.run(toast)
        : $.run(toast, ListPinned.make({ playlistId: playlist.id }));
    },
  },
  subscriptions: ({ model, props }) => [
    Subscription.make("inspector", props.playlistId ?? null, () =>
      inspector.changes.pipe(
        Stream.map((playlist) => RuleEditorMessage.FocusedPlaylist({ playlist })),
      ),
    ),
    dirty(model) &&
      guardedBlock({ key: "rule-draft", onDiscard: RuleEditorMessage.DiscardedDraft() }),
  ],
  view: (h, model) => {
    const playlist = matchingPlaylist(model.playlist, h.props.playlistId);
    if (playlist === null) return h.div.class("rule-editor");
    const isDirty = dirty(model);
    const preview = h.queries.preview;
    const failure =
      model.mode !== "manual" && model.rule.trim().length > 0 && AsyncResult.isFailure(preview)
        ? Option.getOrNull(AsyncResult.error(preview))
        : null;

    const modeSwitch = h.div
      .class("segmented")
      .attrs({ role: "group", "aria-label": t("rules.editor.mode") })
      .children(
        modes.map((mode) =>
          h.button
            .attr("type", "button")
            .class("segmented-option")
            .attr("aria-pressed", model.mode === mode ? "true" : "false")
            .on("click", RuleEditorMessage.UpdatedMode({ mode }))
            .children(t(`playlist.mode.${mode}`)),
        ),
      );

    const previewLine = () => {
      if (model.rule.trim().length === 0)
        return h.p
          .class("rule-preview", "muted")
          .attr("id", ruleErrorId)
          .children(t("rules.editor.previewEmpty"));
      if (AsyncResult.isSuccess(preview)) {
        const value = preview.value;
        return h.p
          .class("rule-preview")
          .attr("id", ruleErrorId)
          .attr("data-waiting", preview.waiting ? "" : undefined)
          .attr("aria-live", "polite")
          .children(value.total === 0 ? t("rules.editor.previewNone") : previewSummary(value));
      }
      return h.p
        .class("rule-preview", "muted")
        .attr("id", ruleErrorId)
        .children(t("rules.editor.previewLoading"));
    };

    const availableTags: ReadonlyArray<AutocompleteTag> = AsyncResult.isSuccess(h.queries.tags)
      ? h.queries.tags.value.items
      : [];
    const suggestions =
      model.mode !== "manual" && model.rule.trim().length > 0
        ? suggestRuleCompletions({ rule: model.rule, tags: availableTags })
        : [];
    const missingTags =
      model.mode !== "manual" && AsyncResult.isSuccess(h.queries.tags)
        ? findMissingRuleTags(model.rule, availableTags)
        : [];

    const ruleSection = [
      h.label.class("field").attr("for", ruleFieldId).children(t("rules.editor.rule")),
      h.textarea
        .class("textarea", "mono")
        .attrs({
          id: ruleFieldId,
          rows: "4",
          spellcheck: "false",
          autocapitalize: "off",
          placeholder: t("rules.editor.placeholder"),
          "aria-invalid": failure === null ? undefined : "true",
          "aria-describedby": ruleErrorId,
        })
        .value(model.rule)
        .on("input", ({ value }) => RuleEditorMessage.UpdatedRule({ rule: value })),
      suggestions.length > 0 &&
        h.div
          .class("rule-autocomplete")
          .attrs({ role: "listbox", "aria-label": t("rules.editor.suggestions") })
          .children(
            suggestions.map((suggestion) =>
              h.button
                .key(suggestion.id)
                .attr("type", "button")
                .attr("role", "option")
                .class("rule-autocomplete-item")
                .on("click", RuleEditorMessage.ClickedSuggestion({ insert: suggestion.insert }))
                .children(
                  h.span(suggestion.label),
                  h.span.class("mono muted").children(suggestion.detail),
                ),
            ),
          ),
      missingTags.length > 0 &&
        h.div.class("rule-missing-tags").children(
          missingTags.map((missing) => {
            const name = displayNameFromRuleValue(missing.rawValue);
            return h.div
              .key(`${missing.facet}:${missing.slug}`)
              .class("rule-missing-tag-row")
              .children(
                h.span
                  .class("muted")
                  .children(t("rules.editor.missingTag", { name, facet: missing.facet })),
                h.button
                  .attr("type", "button")
                  .class("btn btn-secondary btn-sm")
                  .on(
                    "click",
                    RuleEditorMessage.ClickedCreateMissingTag({
                      facet: missing.facet,
                      rawValue: missing.rawValue,
                      slug: missing.slug,
                    }),
                  )
                  .children(t("rules.editor.createMissingTag", { name })),
              );
          }),
        ),
      failure === null
        ? previewLine()
        : QueryError(h, { failure, text: model.rule, id: ruleErrorId }),
      h.div
        .class("chips", "rule-examples")
        .attr("aria-label", t("rules.editor.examples"))
        .children(
          examples.map((example) =>
            h.button
              .attr("type", "button")
              .class("chip")
              .attr("aria-pressed", hasCriterion(model.rule, example.query) ? "true" : "false")
              .attr("title", example.query)
              .on("click", RuleEditorMessage.ClickedExample({ example: example.query }))
              .children(t(example.label)),
          ),
        ),
    ];

    const pinnedSection = h.section.class("rule-pins").children(
      h.h3(t("rules.editor.pins")),
      model.pinned.length === 0
        ? h.p.class("muted").children(t("rules.editor.pinsEmpty"))
        : h.ul.class("rule-pin-list").children(
            model.pinned.map((item) =>
              h.li
                .key(item.trackId)
                .class("rule-pin")
                .children(
                  h.span
                    .class("chip")
                    .attr("data-kind", item.origin === "pin" ? "gen" : undefined)
                    .children(
                      item.origin === "pin" ? t("rules.editor.pinned") : t("rules.editor.excluded"),
                    ),
                  h.span
                    .class("rule-pin-title")
                    .attr("title", item.track.title)
                    .children(item.track.title),
                  h.button
                    .attr("type", "button")
                    .class("btn btn-ghost btn-icon btn-sm")
                    .attr(
                      "aria-label",
                      item.origin === "pin"
                        ? t("rules.editor.removePin", { title: item.track.title })
                        : t("rules.editor.removeExclusion", { title: item.track.title }),
                    )
                    .on("click", RuleEditorMessage.ClickedRemovePinned({ trackId: item.trackId }))
                    .children("×"),
                ),
            ),
          ),
    );

    const hint =
      model.mode === "manual"
        ? playlist.mode === "manual"
          ? t("rules.editor.manualHint")
          : t("rules.editor.toManualHint")
        : model.mode === "hybrid"
          ? t("rules.editor.hybridHint")
          : t("rules.editor.autoHint");

    return h.div.class("rule-editor").children(
      h.header.class("rule-editor-head").children(h.strong(playlist.name)),
      modeSwitch,
      h.p.class("rule-hint").children(hint),
      model.mode === "manual" &&
        playlist.mode === "manual" &&
        h.button
          .attr("type", "button")
          .class("btn btn-secondary btn-sm")
          .on("click", RuleEditorMessage.UpdatedMode({ mode: "auto" }))
          .children(t("rules.editor.convert")),
      model.mode !== "manual" && ruleSection,
      model.saveError !== null &&
        h.p.class("field-error").attr("role", "alert").children(model.saveError),
      (isDirty || model.saving) &&
        h.div.class("rule-actions").children(
          h.button
            .attr("type", "button")
            .class("btn btn-primary btn-sm")
            .disabled(model.saving || (model.mode !== "manual" && model.rule.trim().length === 0))
            .on("click", RuleEditorMessage.ClickedSave())
            .children(model.saving ? t("rules.editor.saving") : t("rules.editor.save")),
          h.button
            .attr("type", "button")
            .class("btn btn-ghost btn-sm")
            .disabled(model.saving)
            .on("click", RuleEditorMessage.ClickedDiscard())
            .children(t("rules.editor.discard")),
        ),
      playlist.mode !== "manual" && pinnedSection,
    );
  },
}).pipe(
  Component.provide(
    Layer.mergeAll(
      SaveRule.layer,
      ListPinned.layer,
      RemovePinned.layer,
      CreateMissingTag.layer,
      PromptCreateMissingTag.layer,
      RunQuery.layer,
      FacetTags.layer,
    ),
  ),
);
