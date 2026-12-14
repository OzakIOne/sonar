import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component, Show } from "sigil/render";
import { type Accessor, computed, fromStream, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration } from "../lib/format.ts";
import { focusPlaylist, inspector } from "../lib/inspector.ts";
import {
  applyRuleCompletion,
  findMissingRuleTags,
  suggestRuleCompletions,
  type AutocompleteTag,
} from "../lib/rule-autocomplete.ts";
import { autoAliasesForTag, displayNameFromRuleValue } from "../lib/tag-helpers.ts";
import { Toasts } from "../lib/toast.ts";
import { ui } from "./page-kit.ts";
import { FacetTagsQuery, sonarKeys } from "./queries.ts";
import { QueryError, queryErrorText, queryFailure, RunQuery } from "./run-query.ts";
import {
  type FacetName,
  Playlist as PlaylistSchema,
  PlaylistItemDetail as PinnedItem,
  PlaylistMode,
} from "./schemas.ts";

const t = createTranslator("fr");

type PlaylistMode = typeof PlaylistMode.Type;
type PlaylistRecord = typeof PlaylistSchema.Type;
type PinnedRecord = typeof PinnedItem.Type;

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

const styles = {
  root: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  segmented: css.class({
    display: "inline-flex",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    overflow: "hidden",
  }),
  segmentedOption: css.class({
    flex: "1",
    paddingInline: "2.5",
    paddingBlock: "1.5",
    borderWidth: "0",
    backgroundColor: "surface1",
    color: "fgMuted",
    fontSize: "xs",
    fontWeight: "medium",
    cursor: "pointer",
  }),
  autocomplete: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    padding: "1",
    borderRadius: "sm",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
  }),
  autocompleteItem: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    paddingInline: "2",
    paddingBlock: "1",
    borderRadius: "xs",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "xs",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
  }),
  chips: css.class({
    display: "flex",
    alignItems: "center",
    gap: "1.5",
    flexWrap: "wrap",
  }),
  chip: css.class({
    display: "inline-flex",
    alignItems: "center",
    paddingInline: "2",
    paddingBlock: "0.5",
    borderRadius: "full",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface2",
    color: "fg",
    fontSize: "xs",
    cursor: "pointer",
  }),
  missingRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
  }),
  pinRow: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
  }),
  pinTitle: css.class({
    flex: "1",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    fontSize: "sm",
  }),
  mono: css.class({
    fontFamily: "mono",
  }),
};

const storedRule = (playlist: PlaylistRecord): string => playlist.rule ?? "";

const matchingPlaylist = (
  playlist: PlaylistRecord | null,
  playlistId: string | undefined,
): PlaylistRecord | null => {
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

export const toggleCriterion = (rule: string, example: string): string => {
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

const RuleEditorState = Schema.Struct({
  playlist: Schema.NullOr(PlaylistSchema),
  mode: PlaylistMode,
  rule: Schema.String,
  saving: Schema.Boolean,
  saveError: Schema.NullOr(Schema.String),
  pinned: Schema.Array(PinnedItem),
});

type StateValue = typeof RuleEditorState.Type;

const focused = (playlist: PlaylistRecord | null): StateValue => ({
  playlist,
  mode: playlist === null ? "manual" : playlist.mode,
  rule: playlist === null ? "" : storedRule(playlist),
  saving: false,
  saveError: null,
  pinned: [],
});

const isDirty = (state: StateValue): boolean => {
  const playlist = state.playlist;
  if (playlist === null) return false;
  if (playlist.mode !== state.mode) return true;
  return state.mode !== "manual" && storedRule(playlist) !== state.rule;
};

const makeRuleEditorMachine = (initialPlaylist: PlaylistRecord | null) =>
  valueMachine({
    name: "rule-editor",
    schema: RuleEditorState,
    initial: focused(initialPlaylist),
    events: {
      FocusedPlaylist: { playlist: Schema.NullOr(PlaylistSchema) },
      UpdatedMode: { mode: PlaylistMode },
      UpdatedRule: { rule: Schema.String },
      ClickedExample: { example: Schema.String },
      ClickedSuggestion: { insert: Schema.String },
      ClickedDiscard: {},
      StartedSave: {},
      SucceededSave: { playlist: PlaylistSchema },
      FailedSave: { message: Schema.String },
      SetPinned: { pinned: Schema.Array(PinnedItem) },
      RemovedPinnedOptimistic: { trackId: Schema.String },
    },
    on: {
      FocusedPlaylist: (state, { playlist }) => {
        if (playlist === null) return focused(null);
        const current = state.playlist;
        const samePlaylist = current !== null && current.id === playlist.id;
        const unchanged =
          samePlaylist &&
          storedRule(playlist) === storedRule(current) &&
          playlist.mode === current.mode;
        if (unchanged) return { ...state, playlist };
        return { ...focused(playlist), pinned: samePlaylist ? state.pinned : [] };
      },
      UpdatedMode: (state, { mode }) => ({ ...state, mode, saveError: null }),
      UpdatedRule: (state, { rule }) => ({ ...state, rule, saveError: null }),
      ClickedExample: (state, { example }) => ({
        ...state,
        rule: toggleCriterion(state.rule, example),
        saveError: null,
      }),
      ClickedSuggestion: (state, { insert }) => ({
        ...state,
        rule: applyRuleCompletion(state.rule, {
          id: "",
          label: "",
          detail: "",
          insert,
          kind: "tag",
        }),
        saveError: null,
      }),
      ClickedDiscard: (state) => {
        const playlist = state.playlist;
        if (playlist === null) return state;
        return { ...focused(playlist), pinned: state.pinned };
      },
      StartedSave: (state) => ({ ...state, saving: true, saveError: null }),
      SucceededSave: (state, { playlist }) => ({
        ...state,
        playlist,
        mode: playlist.mode,
        rule: storedRule(playlist),
        saving: false,
        saveError: null,
      }),
      FailedSave: (state, { message }) => ({ ...state, saving: false, saveError: message }),
      SetPinned: (state, { pinned }) => ({ ...state, pinned: [...pinned] }),
      RemovedPinnedOptimistic: (state, { trackId }) => ({
        ...state,
        pinned: state.pinned.filter((item) => item.trackId !== trackId),
      }),
    },
  });

const RulePreview = component((props: { readonly rule: Accessor<string> }) =>
  Effect.gen(function* () {
    const preview = yield* RunQuery.use(() => ({
      query: props.rule().trim(),
      limit: previewLimit,
    }));

    return () => {
      const current = preview();
      if (AsyncResult.isFailure(current)) {
        const failure = Option.getOrNull(AsyncResult.error(current));
        if (failure !== null) {
          return QueryError({ failure, text: props.rule(), id: ruleErrorId });
        }
      }
      if (AsyncResult.isSuccess(current)) {
        const value = current.value;
        return h.p(
          {
            id: ruleErrorId,
            class: `rule-preview ${ui.muted}`,
            "data-waiting": current.waiting ? "" : undefined,
            "aria-live": "polite",
          },
          value.total === 0 ? t("rules.editor.previewNone") : previewSummary(value),
        );
      }
      return h.p(
        { id: ruleErrorId, class: `rule-preview muted ${ui.muted}` },
        t("rules.editor.previewLoading"),
      );
    };
  }),
);

export const RuleEditor = component((props: { readonly playlistId?: string | undefined }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const toasts = yield* Toasts;
    const run = yield* FiberSet.makeRuntime();

    const inspected = yield* fromStream(inspector.changes, inspector.playlist());
    const initialPlaylist = matchingPlaylist(inspector.playlist(), props.playlistId);
    const state = yield* useMachine(makeRuleEditorMachine(initialPlaylist));
    const tagsResult = yield* FacetTagsQuery.use(() => ({}));

    const loadPinned = (playlistId: string): void => {
      void run(
        Effect.tryPromise(() => api.playlists.items(playlistId, { limit: 200 })).pipe(
          Effect.flatMap((page) =>
            Schema.decodeUnknownEffect(Schema.Array(PinnedItem))(page.items),
          ),
          Effect.match({
            onSuccess: (items) => {
              state.send.SetPinned({
                pinned: items.filter((item): item is PinnedRecord => item.origin !== "manual"),
              });
            },
            onFailure: () => {
              state.send.SetPinned({ pinned: [] });
            },
          }),
        ),
      );
    };

    if (initialPlaylist !== null) {
      loadPinned(initialPlaylist.id);
    }

    let lastInspected: PlaylistRecord | null = initialPlaylist;
    watch(() => {
      const next = matchingPlaylist(inspected(), props.playlistId);
      if (next === lastInspected) return;
      lastInspected = next;
      state.send.FocusedPlaylist({ playlist: next });
      if (next !== null) loadPinned(next.id);
    });

    const availableTags = computed((): ReadonlyArray<AutocompleteTag> => {
      const current = tagsResult();
      return AsyncResult.isSuccess(current) ? current.value.items : [];
    });

    const createTagEffect = (input: {
      readonly facet: typeof FacetName.Type;
      readonly rawValue: string;
      readonly slug: string;
    }) => {
      const name = displayNameFromRuleValue(input.rawValue);
      const aliases = autoAliasesForTag(name, input.slug);
      return Effect.tryPromise(() =>
        api.tags.create({
          facet: input.facet,
          slug: input.slug,
          name,
          ...(aliases.length > 0 ? { aliases: [...aliases] } : {}),
        }),
      ).pipe(
        Effect.matchEffect({
          onSuccess: () =>
            Effect.gen(function* () {
              yield* reactivity.invalidate([sonarKeys("tags")]);
              yield* toasts.show({
                message:
                  aliases.length > 0
                    ? t("rules.editor.tagCreatedWithAliases", {
                        name,
                        count: String(aliases.length),
                      })
                    : t("rules.editor.tagCreated", { name }),
                tone: "success",
              });
            }),
          onFailure: () =>
            toasts.show({
              message: t("rules.editor.tagCreateFailed", { name }),
              tone: "danger",
            }),
        }),
      );
    };

    const saveRule = (): void => {
      const current = state.value();
      const playlist = current.playlist;
      if (
        playlist === null ||
        current.saving ||
        !isDirty(current) ||
        (current.mode !== "manual" && current.rule.trim().length === 0)
      ) {
        return;
      }
      const previousMode = playlist.mode;
      const targetMode = current.mode;
      const targetRule = current.mode === "manual" ? null : current.rule.trim();
      state.send.StartedSave();
      void run(
        Effect.tryPromise({
          try: () => api.playlists.update(playlist.id, { mode: targetMode, rule: targetRule }),
          catch: queryFailure,
        }).pipe(
          Effect.flatMap((updated) =>
            Schema.decodeUnknownEffect(PlaylistSchema)(updated).pipe(Effect.mapError(queryFailure)),
          ),
          Effect.matchEffect({
            onSuccess: (saved) =>
              Effect.gen(function* () {
                state.send.SucceededSave({ playlist: saved });
                yield* reactivity.invalidate([
                  sonarKeys("playlist", saved.id),
                  sonarKeys("playlists"),
                ]);
                focusPlaylist(saved);
                const savedRule = storedRule(saved);
                const tags = tagsResult();
                const missing =
                  saved.mode !== "manual" && AsyncResult.isSuccess(tags)
                    ? findMissingRuleTags(savedRule, tags.value.items)
                    : [];
                const firstMissing = missing[0];
                if (firstMissing !== undefined) {
                  const name = displayNameFromRuleValue(firstMissing.rawValue);
                  yield* toasts.show({
                    message: t("rules.editor.missingTagToast", { name }),
                    tone: "neutral",
                    action: {
                      label: t("rules.editor.createMissingTag", { name }),
                      onAction: createTagEffect(firstMissing),
                    },
                  });
                } else {
                  const modeChanged = previousMode !== saved.mode;
                  yield* toasts.show({
                    message:
                      modeChanged && saved.mode === "manual"
                        ? t("rules.editor.modeSaved", { mode: t("playlist.modeLower.manual") })
                        : t("rules.editor.saved"),
                    tone: "success",
                  });
                }
              }),
            onFailure: (failure) =>
              Effect.sync(() => {
                state.send.FailedSave({ message: queryErrorText(failure) });
              }),
          }),
        ),
      );
    };

    const removePinned = (trackId: string): void => {
      const playlist = state.value().playlist;
      if (playlist === null) return;
      state.send.RemovedPinnedOptimistic({ trackId });
      void run(
        Effect.tryPromise(() => api.playlists.removeItem(playlist.id, trackId)).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                yield* reactivity.invalidate([sonarKeys("playlist", playlist.id)]);
                loadPinned(playlist.id);
              }),
            onFailure: () =>
              Effect.gen(function* () {
                yield* toasts.show({ message: t("rules.editor.pinFailed"), tone: "danger" });
                loadPinned(playlist.id);
              }),
          }),
        ),
      );
    };

    return () => {
      const current = state.value();
      const playlist = matchingPlaylist(current.playlist, props.playlistId);
      if (playlist === null) return h.div({ class: `rule-editor ${styles.root}` });

      const dirty = isDirty(current);
      const tagsLoaded = AsyncResult.isSuccess(tagsResult());
      const tags = availableTags();
      const suggestions =
        current.mode !== "manual" && current.rule.trim().length > 0
          ? suggestRuleCompletions({ rule: current.rule, tags })
          : [];
      const missingTags =
        current.mode !== "manual" && tagsLoaded ? findMissingRuleTags(current.rule, tags) : [];

      const hint =
        current.mode === "manual"
          ? playlist.mode === "manual"
            ? t("rules.editor.manualHint")
            : t("rules.editor.toManualHint")
          : current.mode === "hybrid"
            ? t("rules.editor.hybridHint")
            : t("rules.editor.autoHint");

      return h.div(
        { class: `rule-editor ${styles.root}` },
        h.header({ class: "rule-editor-head" }, h.strong(playlist.name)),
        h.div(
          {
            class: `segmented ${styles.segmented}`,
            role: "group",
            "aria-label": t("rules.editor.mode"),
          },
          ...modes.map((mode) =>
            h.button(
              {
                type: "button",
                class: `segmented-option ${styles.segmentedOption}`,
                "aria-pressed": current.mode === mode ? "true" : "false",
                onClick: () => state.send.UpdatedMode({ mode }),
              },
              t(`playlist.mode.${mode}`),
            ),
          ),
        ),
        h.p({ class: `rule-hint ${ui.muted}` }, hint),
        current.mode === "manual" && playlist.mode === "manual"
          ? h.button(
              {
                type: "button",
                class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: () => state.send.UpdatedMode({ mode: "auto" }),
              },
              t("rules.editor.convert"),
            )
          : null,
        current.mode !== "manual"
          ? h.div(
              { class: ui.stack },
              h.label({ class: `field ${ui.label}`, for: ruleFieldId }, t("rules.editor.rule")),
              h.el("textarea", {
                id: ruleFieldId,
                class: `textarea mono ${ui.textarea} ${styles.mono}`,
                rows: 4,
                spellcheck: false,
                autocapitalize: "off",
                placeholder: t("rules.editor.placeholder"),
                "aria-describedby": ruleErrorId,
                value: () => state.value().rule,
                onInput: (event: Event & { readonly currentTarget: HTMLTextAreaElement }) =>
                  state.send.UpdatedRule({ rule: event.currentTarget.value }),
              }),
              suggestions.length > 0
                ? h.div(
                    {
                      class: `rule-autocomplete ${styles.autocomplete}`,
                      role: "listbox",
                      "aria-label": t("rules.editor.suggestions"),
                    },
                    ...suggestions.map((suggestion) =>
                      h.button(
                        {
                          type: "button",
                          role: "option",
                          class: `rule-autocomplete-item ${styles.autocompleteItem}`,
                          onClick: () =>
                            state.send.ClickedSuggestion({ insert: suggestion.insert }),
                        },
                        h.span(suggestion.label),
                        h.span(
                          { class: `mono muted ${styles.mono} ${ui.muted}` },
                          suggestion.detail,
                        ),
                      ),
                    ),
                  )
                : null,
              missingTags.length > 0
                ? h.div(
                    { class: `rule-missing-tags ${ui.stack}` },
                    ...missingTags.map((missing) => {
                      const name = displayNameFromRuleValue(missing.rawValue);
                      return h.div(
                        { class: `rule-missing-tag-row ${styles.missingRow}` },
                        h.span(
                          { class: `muted ${ui.muted}` },
                          t("rules.editor.missingTag", { name, facet: missing.facet }),
                        ),
                        h.button(
                          {
                            type: "button",
                            class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                            onClick: () => void run(createTagEffect(missing)),
                          },
                          t("rules.editor.createMissingTag", { name }),
                        ),
                      );
                    }),
                  )
                : null,
              Show({
                when: () => state.value().rule.trim().length > 0,
                fallback: h.p(
                  { id: ruleErrorId, class: `rule-preview muted ${ui.muted}` },
                  t("rules.editor.previewEmpty"),
                ),
                children: RulePreview({ rule: () => state.value().rule }),
              }),
              h.div(
                {
                  class: `chips rule-examples ${styles.chips}`,
                  "aria-label": t("rules.editor.examples"),
                },
                ...examples.map((example) =>
                  h.button(
                    {
                      type: "button",
                      class: `chip ${styles.chip}`,
                      "aria-pressed": hasCriterion(current.rule, example.query) ? "true" : "false",
                      title: example.query,
                      onClick: () => state.send.ClickedExample({ example: example.query }),
                    },
                    t(example.label),
                  ),
                ),
              ),
            )
          : null,
        current.saveError !== null
          ? h.p({ class: `field-error ${ui.error}`, role: "alert" }, current.saveError)
          : null,
        dirty || current.saving
          ? h.div(
              { class: `rule-actions ${ui.row}` },
              h.button(
                {
                  type: "button",
                  class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                  disabled:
                    current.saving ||
                    (current.mode !== "manual" && current.rule.trim().length === 0),
                  onClick: saveRule,
                },
                current.saving ? t("rules.editor.saving") : t("rules.editor.save"),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                  disabled: current.saving,
                  onClick: () => state.send.ClickedDiscard(),
                },
                t("rules.editor.discard"),
              ),
            )
          : null,
        playlist.mode !== "manual"
          ? h.section(
              { class: `rule-pins ${ui.section}` },
              h.h3(t("rules.editor.pins")),
              current.pinned.length === 0
                ? h.p({ class: `muted ${ui.muted}` }, t("rules.editor.pinsEmpty"))
                : h.ul(
                    { class: `rule-pin-list ${ui.list}` },
                    ...current.pinned.map((item) =>
                      h.li(
                        { class: `rule-pin ${styles.pinRow}` },
                        h.span(
                          {
                            class: `chip ${ui.badge}`,
                            "data-kind": item.origin === "pin" ? "gen" : undefined,
                          },
                          item.origin === "pin"
                            ? t("rules.editor.pinned")
                            : t("rules.editor.excluded"),
                        ),
                        h.span(
                          { class: `rule-pin-title ${styles.pinTitle}`, title: item.track.title },
                          item.track.title,
                        ),
                        h.button(
                          {
                            type: "button",
                            class: `btn btn-ghost btn-icon btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnIcon} ${ui.btnSm}`,
                            "aria-label":
                              item.origin === "pin"
                                ? t("rules.editor.removePin", { title: item.track.title })
                                : t("rules.editor.removeExclusion", { title: item.track.title }),
                            onClick: () => removePinned(item.trackId),
                          },
                          "×",
                        ),
                      ),
                    ),
                  ),
            )
          : null,
      );
    };
  }),
);
