import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { For, Show, component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
import { LibraryPaths } from "./schemas.ts";
import { t } from "../lib/locale.ts";

const titleId = "library-paths-title";
const inboxId = "library-paths-inbox";
const libraryDirId = "library-paths-library-dir";
const newFolderId = "library-paths-new-folder";

const styles = {
  field: css.class({ display: "grid", gap: "1" }),
  folders: css.class({ listStyle: "none", margin: "0", padding: "0", display: "grid", gap: "2" }),
  folder: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
  path: css.class({ fontFamily: "mono", fontSize: "sm", overflowWrap: "anywhere" }),
  badge: css.class({ fontSize: "xs", color: "warning" }),
  pinned: css.class({ fontSize: "xs", color: "fgMuted" }),
  row: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
};

export const LibraryPathsQuery = Query.make({
  name: "sonar/LibraryPaths",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.library.paths()).pipe(Effect.flatMap(decodeInto(LibraryPaths))),
  keys: () => [sonarKeys("library")],
  staleTime: 0,
});

const Draft = Schema.Struct({
  inboxDir: Schema.String,
  libraryDir: Schema.String,
  folders: Schema.Array(Schema.String),
  newFolder: Schema.String,
});
type Draft = typeof Draft.Type;
type Current = typeof LibraryPaths.Type;

const PathsState = State({
  Idle: { draft: Schema.NullOr(Draft) },
  Saving: { draft: Draft, pinned: LibraryPaths.fields.pinned },
});

const PathsEvent = Event({
  Edit: { draft: Draft },
  Save: { draft: Draft, pinned: LibraryPaths.fields.pinned },
  $Saved: {},
  $Failed: {},
});

const draftOf = (current: Current): Draft => ({
  inboxDir: current.inboxDir,
  libraryDir: current.libraryDir,
  folders: current.folders.map((folder) => folder.path),
  newFolder: "",
});

const hiddenTracks = (count: number) =>
  count === 1
    ? t("settings.libraryPaths.hiddenOne")
    : t("settings.libraryPaths.hiddenMany", { count: String(count) });

const folderStatus = (folder: Current["folders"][number]): string | undefined => {
  const parts = [
    folder.available ? undefined : t("settings.libraryPaths.unavailable"),
    folder.missingTracks > 0 ? hiddenTracks(folder.missingTracks) : undefined,
  ].filter((part) => part !== undefined);
  return parts.length === 0 ? undefined : parts.join(" · ");
};

const pathsMachine = Machine.make({
  name: "settings-library-paths",
  state: PathsState,
  event: PathsEvent,
  initial: () => PathsState.Idle({ draft: null }),
})
  .on(PathsState.Idle, PathsEvent.Edit, ({ event }) => PathsState.Idle({ draft: event.draft }))
  .on(PathsState.Idle, PathsEvent.Save, ({ event }) =>
    PathsState.Saving({ draft: event.draft, pinned: event.pinned }),
  )
  .task(
    PathsState.Saving,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() =>
          api.library.updatePaths({
            ...(state.pinned.inboxDir ? {} : { inboxDir: state.draft.inboxDir.trim() }),
            ...(state.pinned.libraryDir ? {} : { libraryDir: state.draft.libraryDir.trim() }),
            ...(state.pinned.folders ? {} : { folders: [...state.draft.folders] }),
          }),
        );
        yield* reactivity.invalidate([sonarKeys("library")]);
        yield* showToast({ message: t("settings.libraryPaths.saved"), tone: "success" });
      }).pipe(
        Effect.tapError((failure) =>
          showToast({
            message: t("settings.libraryPaths.saveFailed", { detail: failure.detail }),
            tone: "danger",
          }),
        ),
      ),
    {
      onSuccess: () => PathsEvent.$Saved,
      onFailure: () => PathsEvent.$Failed,
    },
  )
  .on(PathsState.Saving, PathsEvent.$Saved, () => PathsState.Idle({ draft: null }))
  .on(PathsState.Saving, PathsEvent.$Failed, ({ state }) =>
    PathsState.Idle({ draft: state.draft }),
  );

const PinnedNote = (pinned: boolean) =>
  pinned ? h.span({ class: `muted ${styles.pinned}` }, t("settings.libraryPaths.pinned")) : null;

export const SettingsLibraryPaths = component(() =>
  Effect.gen(function* () {
    const paths = yield* LibraryPathsQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const machine = yield* useMachine(pathsMachine);
    const saving = computed(() => machine.matches("Saving"));

    const retry = () => {
      void run(reactivity.invalidate([sonarKeys("library")]));
    };

    const form = (current: Current) => {
      const draft = computed(() => {
        const state = machine.state();
        return state.draft ?? draftOf(current);
      });
      const edit = (change: Partial<Draft>) =>
        machine.send.Edit({ draft: { ...draft(), ...change } });
      const statuses = new Map(
        current.folders.map((folder) => [folder.path, folderStatus(folder)]),
      );
      const addFolder = () => {
        const folder = draft().newFolder.trim();
        if (folder.length === 0 || draft().folders.includes(folder)) return;
        edit({ folders: [...draft().folders, folder], newFolder: "" });
      };

      return h.form(
        {
          class: ui.stack,
          onSubmit: (event) => {
            event.preventDefault();
            machine.send.Save({ draft: draft(), pinned: current.pinned });
          },
        },
        h.div(
          { class: styles.field },
          h.label({ for: inboxId }, t("settings.libraryPaths.inbox")),
          h.input({
            class: `input ${ui.input} ${styles.path}`,
            id: inboxId,
            autocomplete: "off",
            disabled: current.pinned.inboxDir,
            value: () => draft().inboxDir,
            onInput: (event) => edit({ inboxDir: event.currentTarget.value }),
          }),
          PinnedNote(current.pinned.inboxDir),
        ),
        h.div(
          { class: styles.field },
          h.label({ for: libraryDirId }, t("settings.libraryPaths.libraryDir")),
          h.input({
            class: `input ${ui.input} ${styles.path}`,
            id: libraryDirId,
            autocomplete: "off",
            disabled: current.pinned.libraryDir,
            value: () => draft().libraryDir,
            onInput: (event) => edit({ libraryDir: event.currentTarget.value }),
          }),
          PinnedNote(current.pinned.libraryDir),
        ),
        h.div(
          { class: styles.field },
          h.span({}, t("settings.libraryPaths.folders")),
          PinnedNote(current.pinned.folders),
          Show({
            when: () => draft().folders.length === 0,
            children: () =>
              h.p({ class: `muted ${ui.muted}` }, t("settings.libraryPaths.noFolders")),
          }),
          h.ul(
            { class: styles.folders },
            For({
              each: () => draft().folders,
              key: (folder) => folder,
              children: (folder) =>
                h.li(
                  { class: styles.folder },
                  h.span({ class: styles.path }, folder),
                  statuses.get(folder)
                    ? h.span({ class: styles.badge }, statuses.get(folder))
                    : null,
                  current.pinned.folders
                    ? null
                    : h.button(
                        {
                          type: "button",
                          class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
                          "aria-label": t("settings.libraryPaths.remove", { path: folder }),
                          onClick: () =>
                            edit({ folders: draft().folders.filter((path) => path !== folder) }),
                        },
                        "×",
                      ),
                ),
            }),
          ),
          current.pinned.folders
            ? null
            : h.div(
                { class: styles.row },
                h.input({
                  class: `input ${ui.input} ${styles.path}`,
                  id: newFolderId,
                  autocomplete: "off",
                  "aria-label": t("settings.libraryPaths.newFolder"),
                  placeholder: t("settings.libraryPaths.newFolder"),
                  value: () => draft().newFolder,
                  onInput: (event) => edit({ newFolder: event.currentTarget.value }),
                  onKeyDown: (event) => {
                    if (event.key !== "Enter") return;
                    event.preventDefault();
                    addFolder();
                  },
                }),
                h.button(
                  {
                    type: "button",
                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                    onClick: addFolder,
                  },
                  t("settings.libraryPaths.add"),
                ),
              ),
        ),
        h.div(
          { class: styles.row },
          h.button(
            {
              type: "submit",
              class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
              disabled: saving,
            },
            t("settings.libraryPaths.save"),
          ),
        ),
      );
    };

    return h.section(
      { class: `settings-subpanel ${ui.stack}`, "aria-labelledby": titleId },
      h.h3({ id: titleId }, t("settings.libraryPaths.title")),
      h.p({ class: `muted ${ui.muted}` }, t("settings.libraryPaths.hint")),
      () =>
        AsyncResult.match(paths(), {
          onInitial: () => SkeletonRows(3),
          onFailure: (failure) =>
            LoadError({
              message: t("settings.libraryPaths.loadFailed"),
              cause: failure.cause,
              waiting: () => paths().waiting,
              onRetry: retry,
            }),
          onSuccess: ({ value }) => form(value),
        }),
    );
  }),
);
