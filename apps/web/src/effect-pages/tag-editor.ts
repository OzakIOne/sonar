import type { SonarClient } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { computed, watch } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { facetLabel } from "../lib/format.ts";
import { showToast } from "../lib/toast.ts";
import { useUnsavedGuard } from "./navigation-guard.ts";
import { ui } from "./page-kit.ts";
import { decodeInto, FacetTagsQuery, fetchFailure, sonarKeys } from "./queries.ts";
import { AssertionView as AssertionSchema, type Tag, TagValue, TargetType } from "./schemas.ts";

const t = createTranslator("fr");

const ManualAssertion = Schema.Struct({
  tagId: Schema.String,
  value: TagValue,
});

const TagTargetSchema = Schema.Struct({
  type: TargetType,
  id: Schema.String,
});

export type TagTarget = typeof TagTargetSchema.Type;
type Assertion = typeof AssertionSchema.Type;
type ManualAssertion = typeof ManualAssertion.Type;

export interface TagEditorProps {
  readonly trackId?: string | undefined;
  readonly target?: TagTarget | undefined;
  readonly tags?: ReadonlyArray<typeof Tag.Type> | undefined;
  readonly onChanged?: (() => void) | undefined;
}

const normalizeTagQuery = (value: string): string =>
  value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

const manualEntries = (assertions: ReadonlyArray<Assertion>): ReadonlyArray<ManualAssertion> => {
  const seen = new Set<string>();
  const entries: Array<ManualAssertion> = [];
  for (const view of assertions) {
    if (view.inherited || view.source !== "manual" || seen.has(view.tag.id)) continue;
    seen.add(view.tag.id);
    entries.push({ tagId: view.tag.id, value: view.value });
  }
  return entries;
};

const sameEntries = (
  left: ReadonlyArray<ManualAssertion>,
  right: ReadonlyArray<ManualAssertion>,
): boolean =>
  left.length === right.length &&
  left.every((entry) =>
    right.some((other) => other.tagId === entry.tagId && other.value === entry.value),
  );

export const unsaved = (model: {
  readonly manual: ReadonlyArray<ManualAssertion>;
  readonly saved: ReadonlyArray<ManualAssertion>;
}): boolean => !sameEntries(model.manual, model.saved);

const formatTagLabel = (name: string, value: string | number | null): string =>
  value === null ? name : `${name} · ${String(value)}`;

const listForTarget = (client: SonarClient, target: TagTarget) => {
  switch (target.type) {
    case "album":
      return client.tags.forAlbum(target.id, false);
    case "artist":
      return client.tags.forArtist(target.id, false);
    case "track":
      return client.tags.forTrack(target.id);
    default: {
      const _exhaustive: never = target.type;
      return _exhaustive;
    }
  }
};

const replaceForTarget = ({
  client,
  target,
  assertions,
}: {
  readonly client: SonarClient;
  readonly target: TagTarget;
  readonly assertions: ReadonlyArray<ManualAssertion>;
}) => {
  switch (target.type) {
    case "album":
      return client.tags.replaceForAlbum(target.id, assertions);
    case "artist":
      return client.tags.replaceForArtist(target.id, assertions);
    case "track":
      return client.tags.replaceForTrack(target.id, assertions);
    default: {
      const _exhaustive: never = target.type;
      return _exhaustive;
    }
  }
};

const decodeAssertions = decodeInto(Schema.Array(AssertionSchema));

export const ListAssertionsQuery = Query.make({
  name: "tagEditor/ListAssertions",
  arg: TagTargetSchema,
  lookup: (target) =>
    fetchFailure(() => listForTarget(api, target)).pipe(
      Effect.flatMap((page) => decodeAssertions(page.items)),
      Effect.map((items) => ({ items })),
    ),
  keys: () => [sonarKeys("tags")],
  staleTime: 0,
});

const sourceKey = {
  album: "tags.source.album",
  artist: "tags.source.artist",
  track: "tags.source.track",
} as const;

const viaLabel = (via: Assertion["via"]): string | undefined => {
  if (via === null) return undefined;
  return t("tags.inherited", { source: t(sourceKey[via.type]) });
};

const EditorFields = {
  manual: Schema.Array(ManualAssertion),
  saved: Schema.Array(ManualAssertion),
  rollback: Schema.NullOr(Schema.Array(ManualAssertion)),
  query: Schema.String,
  pickerOpen: Schema.Boolean,
};

const EditorState = State({
  Editing: EditorFields,
  Saving: EditorFields,
});

const EditorEvent = Event({
  Loaded: { assertions: Schema.Array(AssertionSchema) },
  SetQuery: { query: Schema.String },
  FocusPicker: {},
  PickTag: { tagId: Schema.String },
  RemoveTag: { tagId: Schema.String },
  Discard: {},
  $Saved: { assertions: Schema.Array(AssertionSchema) },
  $Failed: {},
});

const styles = {
  root: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  chips: css.class({
    display: "flex",
    flexWrap: "wrap",
    alignItems: "center",
    gap: "1.5",
  }),
  chipRemovable: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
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
    _hover: { backgroundColor: "surface3" },
    _disabled: { opacity: 0.5, cursor: "not-allowed" },
  }),
  combobox: css.class({
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: "1",
  }),
  results: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    maxHeight: "220px",
    overflowY: "auto",
    padding: "1",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surfaceOverlay",
    boxShadow: "pop",
  }),
  option: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    width: "full",
    paddingInline: "2.5",
    paddingBlock: "1.5",
    borderRadius: "xs",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
  }),
};

export const TagEditor = component((props: TagEditorProps) =>
  Effect.gen(function* () {
    const target: TagTarget = props.target ?? { type: "track", id: props.trackId ?? "" };
    const reactivity = yield* Reactivity.Reactivity;

    const assertionsResult = yield* ListAssertionsQuery.use(() => target);
    const tagsResult = yield* FacetTagsQuery.use(() => ({}));

    const machine = Machine.make({
      name: "tag-editor",
      state: EditorState,
      event: EditorEvent,
      initial: () =>
        EditorState.Editing({
          manual: [],
          saved: [],
          rollback: null,
          query: "",
          pickerOpen: false,
        }),
    })
      .on(EditorState.Editing, EditorEvent.Loaded, ({ state, event }) => {
        if (state.rollback !== null) return state;
        const entries = manualEntries(event.assertions);
        return EditorState.Editing({ ...state, manual: entries, saved: entries });
      })
      .on(EditorState.Editing, EditorEvent.SetQuery, ({ state, event }) =>
        EditorState.Editing({ ...state, query: event.query, pickerOpen: true }),
      )
      .on(EditorState.Saving, EditorEvent.SetQuery, ({ state, event }) =>
        EditorState.Saving({ ...state, query: event.query, pickerOpen: true }),
      )
      .on(EditorState.Editing, EditorEvent.FocusPicker, ({ state }) =>
        EditorState.Editing({ ...state, pickerOpen: true }),
      )
      .on(EditorState.Saving, EditorEvent.FocusPicker, ({ state }) =>
        EditorState.Saving({ ...state, pickerOpen: true }),
      )
      .on(EditorState.Editing, EditorEvent.PickTag, ({ state, event }) => {
        if (
          !AsyncResult.isSuccess(assertionsResult()) ||
          event.tagId.length === 0 ||
          state.manual.some((entry) => entry.tagId === event.tagId)
        ) {
          return state;
        }
        const manual = [...state.manual, { tagId: event.tagId, value: null }];
        return EditorState.Saving({
          ...state,
          manual,
          rollback: state.rollback ?? state.saved,
          query: "",
        });
      })
      .on(EditorState.Editing, EditorEvent.RemoveTag, ({ state, event }) => {
        if (
          !AsyncResult.isSuccess(assertionsResult()) ||
          !state.manual.some((entry) => entry.tagId === event.tagId)
        ) {
          return state;
        }
        const manual = state.manual.filter((entry) => entry.tagId !== event.tagId);
        return EditorState.Saving({
          ...state,
          manual,
          rollback: state.rollback ?? state.saved,
        });
      })
      .on(EditorState.Editing, EditorEvent.Discard, ({ state }) => {
        const restored = state.rollback ?? state.saved;
        return EditorState.Editing({
          ...state,
          manual: restored,
          saved: restored,
          rollback: null,
        });
      })
      .on(EditorState.Saving, EditorEvent.Discard, ({ state }) => {
        const restored = state.rollback ?? state.saved;
        return EditorState.Editing({
          ...state,
          manual: restored,
          saved: restored,
          rollback: null,
        });
      })
      .task(EditorState.Saving, ({ state }) =>
        fetchFailure(() =>
          replaceForTarget({ client: api, target, assertions: state.manual }),
        ).pipe(
          Effect.flatMap((page) => decodeAssertions(page.items)),
          Effect.matchEffect({
            onSuccess: (views) =>
              reactivity.invalidate([sonarKeys("tags")]).pipe(
                Effect.tap(() => Effect.sync(() => props.onChanged?.())),
                Effect.as(EditorEvent.$Saved({ assertions: views })),
              ),
            onFailure: () =>
              showToast({ message: t("tags.saveFailed"), tone: "danger" }).pipe(
                Effect.as(EditorEvent.$Failed),
              ),
          }),
        ),
      )
      .on(EditorState.Saving, EditorEvent.$Saved, ({ state, event }) => {
        const entries = manualEntries(event.assertions);
        return EditorState.Editing({
          ...state,
          manual: entries,
          saved: entries,
          rollback: null,
        });
      })
      .on(EditorState.Saving, EditorEvent.$Failed, ({ state }) => {
        const restored = state.rollback ?? state.saved;
        return EditorState.Editing({
          ...state,
          manual: restored,
          saved: restored,
          rollback: null,
        });
      });

    const handle = yield* useMachine(machine);

    watch(() => {
      const result = assertionsResult();
      if (AsyncResult.isSuccess(result)) {
        handle.send.Loaded({ assertions: result.value.items });
      }
    });

    const isDirty = handle.select((state) => unsaved(state));
    useUnsavedGuard({
      key: `tag-editor:${target.type}:${target.id}`,
      dirty: isDirty,
      onDiscard: () => handle.send.Discard(),
    });

    const tags = computed(() => {
      const result = tagsResult();
      if (AsyncResult.isSuccess(result)) return result.value.items;
      return props.tags ?? [];
    });
    const assertions = computed(() => {
      const result = assertionsResult();
      return AsyncResult.isSuccess(result) ? result.value.items : [];
    });
    const assertionsFailed = computed(() => AsyncResult.isFailure(assertionsResult()));
    const catalogEmpty = computed(() => {
      const result = tagsResult();
      return AsyncResult.isSuccess(result) && result.value.items.length === 0;
    });
    const pickerDisabled = computed(
      () => assertionsFailed() || !AsyncResult.isSuccess(assertionsResult()) || catalogEmpty(),
    );

    const manual = handle.select((state) => state.manual);
    const query = handle.select((state) => state.query);
    const pickerOpen = handle.select((state) => state.pickerOpen);

    const others = computed(() => {
      const shown = new Set(manual().map((entry) => entry.tagId));
      return assertions().filter((view) => {
        if (shown.has(view.tag.id)) return false;
        shown.add(view.tag.id);
        return true;
      });
    });

    const filtered = computed(() => {
      const manualIds = new Set(manual().map((entry) => entry.tagId));
      const available = tags().filter((tag) => !manualIds.has(tag.id) && tag.hidden !== true);
      const needle = normalizeTagQuery(query());
      if (needle.length === 0) return available;
      return available.filter((tag) =>
        normalizeTagQuery(
          `${tag.name} ${facetLabel(tag.facet)} ${tag.slug} ${tag.aliases.join(" ")}`,
        ).includes(needle),
      );
    });

    const showList = computed(
      () => !pickerDisabled() && (pickerOpen() || normalizeTagQuery(query()).length > 0),
    );

    const nameOf = (tagId: string): string =>
      tags().find((tag) => tag.id === tagId)?.name ??
      assertions().find((view) => view.tag.id === tagId)?.tag.name ??
      "…";

    const onSubmit = (event: SubmitEvent) => {
      event.preventDefault();
      if (normalizeTagQuery(query()).length === 0) return;
      const first = filtered()[0];
      if (first !== undefined) {
        handle.send.PickTag({ tagId: first.id });
      }
    };

    const listboxId = `tag-editor-list-${target.type}-${target.id}`;

    return h.div(
      { class: `tag-editor ${styles.root}` },
      Show({
        when: assertionsFailed,
        children: h.p({ class: `error ${ui.error}`, role: "alert" }, t("tags.loadFailed")),
      }),
      h.div(
        { class: `chips tag-editor-chips ${styles.chips}` },
        For({
          each: manual,
          key: (entry) => entry.tagId,
          children: (entry) => {
            const name = () => nameOf(entry.tagId);
            return h.button(
              {
                type: "button",
                class: `chip chip--removable ${styles.chipRemovable}`,
                disabled: assertionsFailed,
                "aria-label": () => t("tags.remove", { tag: name() }),
                onClick: () => handle.send.RemoveTag({ tagId: entry.tagId }),
              },
              () => formatTagLabel(name(), entry.value),
              h.span({ "aria-hidden": "true" }, "×"),
            );
          },
        }),
        For({
          each: others,
          key: (view) => `${view.tag.id}:${view.source}:${String(view.inherited)}`,
          children: (view) =>
            h.span(
              {
                class: `chip ${ui.badge}`,
                "data-kind": view.tag.facet === "contexte" ? "ctx" : undefined,
              },
              formatTagLabel(view.tag.name, view.value),
              view.inherited
                ? h.small(` · ${viaLabel(view.via) ?? ""}`)
                : view.source !== "manual"
                  ? h.small(
                      ` · ${t(view.source === "auto" ? "tags.provenance.auto" : "tags.provenance.import")}`,
                    )
                  : null,
            ),
        }),
        Show({
          when: () => !assertionsFailed() && manual().length === 0 && others().length === 0,
          children: h.span({ class: `muted ${ui.muted}` }, t("tags.none")),
        }),
      ),
      h.form(
        { class: `tag-editor-combobox ${styles.combobox}`, onSubmit },
        h.input({
          class: `input tag-editor-picker ${ui.input}`,
          type: "search",
          role: "combobox",
          "aria-label": t("tags.add"),
          "aria-autocomplete": "list",
          "aria-expanded": () => (showList() ? "true" : "false"),
          "aria-controls": listboxId,
          placeholder: t("tags.searchPlaceholder"),
          disabled: pickerDisabled,
          value: query,
          onFocus: () => handle.send.FocusPicker(),
          onInput: (event) => handle.send.SetQuery({ query: event.currentTarget.value }),
        }),
        Show({
          when: showList,
          children: h.div(
            {
              class: `tag-editor-results ${styles.results}`,
              id: listboxId,
              role: "listbox",
              "aria-label": t("tags.add"),
            },
            Show({
              when: () => filtered().length > 0,
              fallback: h.p(
                { class: `muted small tag-editor-empty ${ui.muted}` },
                t("tags.searchEmpty"),
              ),
              children: For({
                each: () => filtered().slice(0, 40),
                key: (tag) => tag.id,
                children: (tag) =>
                  h.button(
                    {
                      type: "button",
                      role: "option",
                      class: `tag-editor-option ${styles.option}`,
                      onClick: () => handle.send.PickTag({ tagId: tag.id }),
                    },
                    h.span({ class: "tag-editor-option-name" }, tag.name),
                    h.small({ class: `muted ${ui.muted}` }, facetLabel(tag.facet)),
                  ),
              }),
            }),
          ),
        }),
      ),
      Show({
        when: catalogEmpty,
        children: h.p({ class: `muted ${ui.muted}` }, t("tags.emptyCatalog")),
      }),
    );
  }),
);
