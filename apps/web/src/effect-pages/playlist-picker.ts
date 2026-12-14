import { Dialog } from "@sigil/kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Router } from "sigil/router";
import { computed, watch, type Accessor } from "sigil/signal";
import { playlistRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { matchesSearchText } from "../lib/text-filter.ts";
import { showToast } from "../lib/toast.ts";
import { ui } from "./page-kit.ts";
import { ApiFailure, fetchFailure, sonarKeys } from "./queries.ts";
import { Playlist } from "./schemas.ts";

const t = createTranslator("fr");

export const PickerPlaylistsQuery = Query.make({
  name: "playlistPicker/Playlists",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.playlists.list({ limit: 50, sort: "-updatedAt" })).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(Schema.Array(Playlist))(page.items).pipe(
          Effect.mapError(
            (issue) =>
              new ApiFailure({ code: "invalid_response", detail: issue.message, status: 0 }),
          ),
        ),
      ),
      Effect.map((items) => ({ items })),
    ),
  keys: () => [sonarKeys("playlists")],
  staleTime: 30_000,
});

export interface PlaylistPickerProps {
  readonly trackId: string;
  readonly trackIds?: ReadonlyArray<string> | undefined;
  readonly title?: string | undefined;
  readonly open?: Accessor<boolean> | boolean | undefined;
  readonly onClose?: (() => void) | undefined;
}

const PlaylistItemOrigin = Schema.Literals(["manual", "pin"]);

const PickerState = State({
  Idle: { filter: Schema.String, newPlaylistName: Schema.String },
  Adding: {
    playlistId: Schema.String,
    name: Schema.String,
    trackIds: Schema.Array(Schema.String),
    origin: PlaylistItemOrigin,
  },
  Creating: {
    name: Schema.String,
    trackIds: Schema.Array(Schema.String),
  },
});

const PickerEvent = Event({
  SetFilter: { filter: Schema.String },
  SetNewName: { name: Schema.String },
  Pick: {
    playlistId: Schema.String,
    name: Schema.String,
    trackIds: Schema.Array(Schema.String),
    origin: PlaylistItemOrigin,
  },
  Create: {
    name: Schema.String,
    trackIds: Schema.Array(Schema.String),
  },
  Reset: {},
  $Done: {},
});

const styles = {
  title: css.class({
    margin: "0",
    fontSize: "lg",
    fontWeight: "semibold",
  }),
  description: css.class({
    margin: "0",
    marginTop: "1",
    fontSize: "sm",
    color: "fgMuted",
  }),
  list: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
    marginTop: "3",
    maxHeight: "240px",
    overflowY: "auto",
  }),
  rowButton: css.class({
    display: "flex",
    alignItems: "center",
    width: "full",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    backgroundColor: "surface1",
    color: "fg",
    fontSize: "sm",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2", borderColor: "border" },
  }),
  form: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    marginTop: "4",
  }),
  actions: css.class({
    display: "flex",
    justifyContent: "flex-end",
    marginTop: "4",
  }),
};

export const PlaylistPicker = component((props: PlaylistPickerProps) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const router = yield* Effect.serviceOption(Router);

    const isOpen = (): boolean => {
      if (props.open === undefined) return true;
      return props.open === true || props.open === false ? props.open : props.open();
    };

    const dialog = yield* Dialog.use({
      modal: true,
      defaultOpen: isOpen(),
    });

    const playlistsResult = yield* PickerPlaylistsQuery.use(() => ({}));

    const closePicker = () => {
      dialog.setOpen(false);
    };

    const machine = Machine.make({
      name: "playlist-picker",
      state: PickerState,
      event: PickerEvent,
      initial: () => PickerState.Idle({ filter: "", newPlaylistName: "" }),
    })
      .on(PickerState.Idle, PickerEvent.SetFilter, ({ state, event }) =>
        PickerState.Idle({ ...state, filter: event.filter }),
      )
      .on(PickerState.Idle, PickerEvent.SetNewName, ({ state, event }) =>
        PickerState.Idle({ ...state, newPlaylistName: event.name }),
      )
      .on(PickerState.Idle, PickerEvent.Reset, () =>
        PickerState.Idle({ filter: "", newPlaylistName: "" }),
      )
      .on(PickerState.Idle, PickerEvent.Pick, ({ event }) =>
        PickerState.Adding({
          playlistId: event.playlistId,
          name: event.name,
          trackIds: event.trackIds,
          origin: event.origin,
        }),
      )
      .on(PickerState.Idle, PickerEvent.Create, ({ event }) =>
        PickerState.Creating({ name: event.name, trackIds: event.trackIds }),
      )
      .task(PickerState.Adding, ({ state }) =>
        Effect.forEach(
          state.trackIds,
          (id) =>
            fetchFailure(() =>
              api.playlists.addItem(state.playlistId, { trackId: id, origin: state.origin }),
            ),
          { discard: true },
        ).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              reactivity.invalidate([sonarKeys("playlists")]).pipe(
                Effect.andThen(
                  showToast({
                    message: t("track.toast.addedTo", { name: state.name }),
                    tone: "success",
                  }),
                ),
                Effect.andThen(Effect.sync(() => closePicker())),
                Effect.as(PickerEvent.$Done),
              ),
            onFailure: () =>
              showToast({
                message: t("track.toast.addFailed", { name: state.name }),
                tone: "danger",
              }).pipe(
                Effect.andThen(Effect.sync(() => closePicker())),
                Effect.as(PickerEvent.$Done),
              ),
          }),
        ),
      )
      .task(PickerState.Creating, ({ state }) =>
        fetchFailure(() =>
          api.playlists.create({
            name: state.name,
            mode: "manual",
            items: state.trackIds.map((id) => ({ trackId: id, origin: "manual" })),
          }),
        ).pipe(
          Effect.matchEffect({
            onSuccess: (playlist) =>
              reactivity.invalidate([sonarKeys("playlists")]).pipe(
                Effect.andThen(
                  showToast({
                    message: t("track.toast.created", { name: playlist.name }),
                    tone: "success",
                  }),
                ),
                Effect.andThen(
                  Option.match(router, {
                    onSome: (current) =>
                      current.navigate(playlistRoute, { params: { playlistId: playlist.id } }),
                    onNone: () =>
                      Effect.sync(() => {
                        const href = playlistRoute.href({ params: { playlistId: playlist.id } });
                        globalThis.location?.assign(href);
                      }),
                  }),
                ),
                Effect.andThen(Effect.sync(() => closePicker())),
                Effect.as(PickerEvent.$Done),
              ),
            onFailure: () =>
              showToast({
                message: t("track.toast.addFailed", { name: state.name }),
                tone: "danger",
              }).pipe(
                Effect.andThen(Effect.sync(() => closePicker())),
                Effect.as(PickerEvent.$Done),
              ),
          }),
        ),
      )
      .on(PickerState.Adding, PickerEvent.$Done, () =>
        PickerState.Idle({ filter: "", newPlaylistName: "" }),
      )
      .on(PickerState.Creating, PickerEvent.$Done, () =>
        PickerState.Idle({ filter: "", newPlaylistName: "" }),
      );

    const handle = yield* useMachine(machine);

    watch(() => {
      const open = isOpen();
      if (open !== dialog.open()) dialog.setOpen(open);
    });

    watch(() => {
      const open = dialog.open();
      if (!open && isOpen()) {
        handle.send.Reset();
        props.onClose?.();
      }
    });

    const filter = handle.select((state) => (state._tag === "Idle" ? state.filter : ""));
    const newPlaylistName = handle.select((state) =>
      state._tag === "Idle" ? state.newPlaylistName : "",
    );

    const playlists = computed(() => {
      const result = playlistsResult();
      return AsyncResult.isSuccess(result)
        ? result.value.items.filter((playlist) => !playlist.frozen)
        : [];
    });

    const filtered = computed(() => {
      const needle = filter();
      return playlists().filter((playlist) => matchesSearchText(playlist.name, needle));
    });

    const resolveTrackIds = (): ReadonlyArray<string> => {
      if (props.trackIds !== undefined && props.trackIds.length > 0) return props.trackIds;
      return props.trackId.length > 0 ? [props.trackId] : [];
    };

    const onPickPlaylist = (playlist: typeof Playlist.Type) => {
      const ids = resolveTrackIds();
      if (ids.length === 0) {
        closePicker();
        return;
      }
      const origin = playlist.mode !== "manual" && playlist.rule !== null ? "pin" : "manual";
      handle.send.Pick({
        playlistId: playlist.id,
        name: playlist.name,
        trackIds: [...ids],
        origin,
      });
    };

    const onSubmitNew = (event: SubmitEvent) => {
      event.preventDefault();
      const ids = resolveTrackIds();
      const trimmed = newPlaylistName().trim();
      if (ids.length === 0) {
        closePicker();
        return;
      }
      const name = trimmed.length > 0 ? trimmed : t("track.menu.newPlaylist");
      handle.send.Create({ name, trackIds: [...ids] });
    };

    const cancelLabel = t("ui.confirm.cancel");
    const subtitle = props.title ?? "";

    return h.div(
      { class: "confirm-dialog-host" },
      h.div({
        bind: dialog.backdrop,
        class: `confirm-dialog-backdrop ${ui.dialogBackdrop}`,
      }),
      h.div(
        {
          bind: dialog.content,
          class: `confirm-dialog-popup ${ui.dialogContent}`,
        },
        h.h2(
          { bind: dialog.title, class: `confirm-dialog-title ${styles.title}` },
          t("track.menu.addToPlaylist"),
        ),
        subtitle.length > 0
          ? h.p(
              {
                bind: dialog.description,
                class: `confirm-dialog-description ${styles.description}`,
              },
              subtitle,
            )
          : null,
        Show({
          when: () => playlists().length > 0,
          children: h.div(
            h.input({
              class: `input ${ui.input}`,
              type: "search",
              placeholder: t("track.menu.filterPlaylists"),
              "aria-label": t("track.menu.filterPlaylists"),
              value: filter,
              onInput: (event) => handle.send.SetFilter({ filter: event.currentTarget.value }),
            }),
            h.div(
              { class: `playlist-picker-list ${styles.list}` },
              Show({
                when: () => filtered().length > 0,
                fallback: h.p(
                  { class: `muted small ${ui.muted}` },
                  t("track.menu.noPlaylistMatch"),
                ),
                children: For({
                  each: filtered,
                  key: (playlist) => playlist.id,
                  children: (playlist) =>
                    h.button(
                      {
                        type: "button",
                        class: `row row-button ${styles.rowButton}`,
                        onClick: () => onPickPlaylist(playlist),
                      },
                      playlist.name,
                    ),
                }),
              }),
            ),
          ),
        }),
        h.form(
          { class: `inline-form ${styles.form}`, onSubmit: onSubmitNew },
          h.input({
            class: `input ${ui.input}`,
            placeholder: t("track.menu.newPlaylist"),
            "aria-label": t("track.menu.newPlaylist"),
            value: newPlaylistName,
            onInput: (event) => handle.send.SetNewName({ name: event.currentTarget.value }),
          }),
          h.button(
            {
              type: "submit",
              class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
            },
            t("track.menu.newPlaylist"),
          ),
        ),
        h.div(
          { class: `confirm-dialog-actions ${styles.actions}` },
          h.button(
            {
              type: "button",
              bind: () => ({ ...dialog.closeTrigger(), label: cancelLabel }),
              class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
            },
            cancelLabel,
          ),
        ),
      ),
    );
  }),
);
