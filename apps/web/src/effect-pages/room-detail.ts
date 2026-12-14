import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component, Show } from "sigil/render";
import { Router } from "sigil/router";
import { type Accessor, fromStream, watch } from "sigil/signal";
import { roomsRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { formatDuration } from "../lib/format.ts";
import {
  forgetRoomPlayback,
  roomPlayback,
  startRoomPlayback,
  stopRoomPlayback,
  type RoomPlaybackState,
} from "../lib/room-playback.ts";
import {
  appendEdit,
  isTransientRoomFailure,
  moveEdit,
  removeEdit,
  roomFailureKind,
  RoomFailureKind,
  RoomIntention,
} from "../lib/room-queue.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { fetchFailure, sonarKeys } from "./queries.ts";
import { invitationPath } from "./rooms.ts";
import type { RoomQueueEdit } from "./schemas.ts";
import { InvitationShare } from "./social-kit.ts";
import { MyRoomsQuery, RoomQuery, SearchRoomTracksQuery } from "./social-queries.ts";

const t = createTranslator("fr");

const searchId = "room-search";
const sameKeyRetries = 2;

const styles = {
  layout: css.class({
    display: "grid",
    gridTemplateColumns: "minmax(0, 2fr) minmax(260px, 1fr)",
    gap: "5",
    alignItems: "start",
  }),
  queueRow: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    padding: "2",
    borderRadius: "sm",
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
  }),
  trackCol: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  notice: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    padding: "3",
    borderRadius: "sm",
    backgroundColor: "surface2",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
  }),
  noticeWarning: css.class({
    backgroundColor: "dangerSoft",
    borderColor: "danger",
  }),
  searchRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    padding: "2",
    borderRadius: "sm",
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
  }),
};

const RoomNotice = Schema.Union([RoomFailureKind, Schema.Literal("added")]);
const RoomEnding = Schema.Literals(["close", "removeGuest", "leave"]);

const noticeKey: Record<typeof RoomNotice.Type, MessageKey> = {
  added: "room.added",
  lostAccess: "room.lostBody",
  forbidden: "room.forbidden",
  stale: "room.stale",
  keyReused: "room.keyReused",
  full: "room.full",
  exhausted: "room.exhausted",
  unavailable: "room.unavailable",
  invalidEntry: "room.invalidEntry",
  transient: "room.transient",
  failed: "room.failed",
};

const playbackText = (playback: RoomPlaybackState): string => {
  switch (playback.phase) {
    case "idle":
      return t("room.playbackIdle");
    case "claiming":
      return t("room.playbackClaiming");
    case "playing":
      return t("room.playbackPlaying", { title: playback.trackTitle ?? "" });
    case "empty":
      return t("room.playbackEmpty");
    case "conflict":
      return t("room.playbackConflict");
    case "lost":
      return t("room.playbackLost");
    case "failed":
      return t("room.playbackFailed");
  }
};

const endingCopy: Record<
  typeof RoomEnding.Type,
  { readonly title: MessageKey; readonly body: MessageKey; readonly confirm: MessageKey }
> = {
  close: { title: "room.closeTitle", body: "room.closeBody", confirm: "room.close" },
  removeGuest: {
    title: "room.removeGuestTitle",
    body: "room.removeGuestBody",
    confirm: "room.removeGuest",
  },
  leave: { title: "room.leaveTitle", body: "room.leaveBody", confirm: "room.leave" },
};

const RoomPageState = Schema.Struct({
  search: Schema.String,
  editing: Schema.Boolean,
  notice: Schema.NullOr(RoomNotice),
  retry: Schema.NullOr(RoomIntention),
  confirm: Schema.NullOr(RoomEnding),
  ending: Schema.Boolean,
  endFailed: Schema.Boolean,
});

const roomPageMachine = valueMachine({
  name: "room-page",
  schema: RoomPageState,
  initial: {
    search: "",
    editing: false,
    notice: null,
    retry: null,
    confirm: null,
    ending: false,
    endFailed: false,
  },
  events: {
    LostAccess: {},
    UpdatedSearch: { value: Schema.String },
    StartedEdit: {},
    SucceededEdit: { added: Schema.Boolean },
    FailedEdit: { intention: RoomIntention, kind: RoomFailureKind },
    ClickedEnd: { ending: RoomEnding },
    CancelledEnd: {},
    StartedEnd: {},
    SucceededEnd: {},
    FailedEnd: {},
  },
  on: {
    LostAccess: (state) => ({ ...state, notice: null, retry: null, confirm: null }),
    UpdatedSearch: (state, { value }) => ({ ...state, search: value }),
    StartedEdit: (state) => ({ ...state, editing: true, notice: null, retry: null }),
    SucceededEdit: (state, { added }) => ({
      ...state,
      editing: false,
      notice: added ? "added" : null,
      retry: null,
    }),
    FailedEdit: (state, { intention, kind }) => ({
      ...state,
      editing: false,
      notice: kind,
      retry: kind === "transient" ? intention : null,
    }),
    ClickedEnd: (state, { ending }) => ({ ...state, confirm: ending, endFailed: false }),
    CancelledEnd: (state) => ({ ...state, confirm: null }),
    StartedEnd: (state) => ({ ...state, ending: true, endFailed: false }),
    SucceededEnd: (state) => ({ ...state, ending: false, confirm: null }),
    FailedEnd: (state) => ({ ...state, ending: false, endFailed: true }),
  },
});

const RoomSearchResults = component(
  (props: {
    readonly query: Accessor<string>;
    readonly editing: Accessor<boolean>;
    readonly onAdd: (trackId: string) => void;
  }) =>
    Effect.gen(function* () {
      const searchResult = yield* SearchRoomTracksQuery.use(() => ({ q: props.query() }));

      return () =>
        AsyncResult.match(searchResult(), {
          onInitial: () => null,
          onFailure: () => h.p({ class: `error ${ui.error}` }, t("room.searchFailed")),
          onSuccess: ({ value: found }) =>
            found.length === 0
              ? h.p({ class: `muted ${ui.muted}` }, t("room.searchEmpty"))
              : h.ul(
                  { class: `social-list ${ui.list}` },
                  ...found.map((track) =>
                    h.li(
                      { class: `social-row ${styles.searchRow}` },
                      h.div(
                        { class: `room-queue-track ${styles.trackCol}` },
                        h.strong({ class: `truncate ${ui.truncate}` }, track.title),
                        h.span(
                          { class: `muted truncate ${ui.muted} ${ui.truncate}` },
                          track.artists.map((artist) => artist.name).join(", "),
                        ),
                      ),
                      h.button(
                        {
                          type: "button",
                          class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                          "aria-label": t("room.add", { title: track.title }),
                          disabled: props.editing,
                          onClick: () => props.onAdd(track.id),
                        },
                        "+",
                      ),
                    ),
                  ),
                ),
        });
    }),
);

const RoomSignedIn = component((props: { readonly roomId: string; readonly viewerId: string }) =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const router = yield* Effect.serviceOption(Router);
    const run = yield* FiberSet.makeRuntime();
    const state = yield* useMachine(roomPageMachine);

    const roomResult = yield* RoomQuery.use(() => ({
      viewerId: props.viewerId,
      roomId: props.roomId,
    }));
    const roomsResult = yield* MyRoomsQuery.use(() => ({ viewerId: props.viewerId }));
    const playback = yield* fromStream(roomPlayback.changes(), roomPlayback.current());

    watch(() => {
      const current = playback();
      if (current.roomId !== props.roomId) return;
      if (
        current.phase === "playing" ||
        current.phase === "empty" ||
        current.phase === "failed" ||
        current.phase === "conflict"
      ) {
        void run(reactivity.invalidate([sonarKeys("rooms")]));
      }
    });

    watch(() => {
      const current = roomResult();
      const lost = Option.match(AsyncResult.error(current), {
        onNone: () => false,
        onSome: (failure) => roomFailureKind(failure) === "lostAccess",
      });
      if (lost) {
        forgetRoomPlayback(props.roomId);
        state.send.LostAccess();
      }
    });

    const invitationIdOf = (): string | null => {
      const rooms = roomsResult();
      if (!AsyncResult.isSuccess(rooms)) return null;
      const record = rooms.value.items.find(
        (item) => item.kind !== "pending_invitation" && item.roomId === props.roomId,
      );
      return record === undefined || record.kind === "pending_invitation"
        ? null
        : record.invitationId;
    };

    const runEdit = (input: {
      readonly expectedVersion: number;
      readonly edit: typeof RoomQueueEdit.Type;
      readonly key: string | null;
    }): void => {
      state.send.StartedEdit();
      void run(
        Effect.gen(function* () {
          const key = input.key ?? (yield* Effect.sync(() => crypto.randomUUID()));
          const intention = {
            key,
            expectedVersion: input.expectedVersion,
            edit: input.edit,
          };
          yield* fetchFailure(() =>
            api.social.rooms.mutateQueue({
              roomId: props.roomId,
              idempotencyKey: key,
              body: { expectedVersion: input.expectedVersion, edit: input.edit },
            }),
          ).pipe(
            Effect.retry({ times: sameKeyRetries, while: isTransientRoomFailure }),
            Effect.matchEffect({
              onSuccess: () =>
                Effect.gen(function* () {
                  state.send.SucceededEdit({ added: input.edit.kind === "append" });
                  yield* reactivity.invalidate([sonarKeys("rooms")]);
                }),
              onFailure: (failure) =>
                Effect.gen(function* () {
                  state.send.FailedEdit({ intention, kind: roomFailureKind(failure) });
                  yield* reactivity.invalidate([sonarKeys("rooms")]);
                }),
            }),
          );
        }),
      );
    };

    const sendEdit = (edit: typeof RoomQueueEdit.Type | null): void => {
      const current = roomResult();
      if (edit === null || !AsyncResult.isSuccess(current)) return;
      runEdit({
        expectedVersion: current.value.room.queueVersion,
        edit,
        key: null,
      });
    };

    const retryEdit = (): void => {
      const retry = state.value().retry;
      if (retry === null) return;
      runEdit({
        expectedVersion: retry.expectedVersion,
        edit: retry.edit,
        key: retry.key,
      });
    };

    const confirmEnd = (): void => {
      const current = state.value();
      const ending = current.confirm;
      if (ending === null || current.ending) return;
      const invitationId = invitationIdOf();
      state.send.StartedEnd();
      void run(
        fetchFailure(() =>
          ending === "close" || invitationId === null
            ? api.social.rooms.close(props.roomId)
            : api.social.rooms.endInvitation(invitationId),
        ).pipe(
          Effect.matchEffect({
            onSuccess: () =>
              Effect.gen(function* () {
                state.send.SucceededEnd();
                yield* reactivity.invalidate([sonarKeys("rooms")]);
                if (ending !== "removeGuest") {
                  forgetRoomPlayback(props.roomId);
                  if (Option.isSome(router)) {
                    yield* router.value.navigate(roomsRoute).pipe(Effect.ignore);
                  }
                }
              }),
            onFailure: () =>
              Effect.sync(() => {
                state.send.FailedEnd();
              }),
          }),
        ),
      );
    };

    const backLink = () =>
      h.a(
        {
          class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
          href: roomsRoute.href(),
        },
        t("social.backToRooms"),
      );

    return () => {
      const currentRoom = roomResult();
      return AsyncResult.match(currentRoom, {
        onInitial: () =>
          h.section(
            { class: `social-page ${ui.page}`, "aria-busy": "true" },
            PageHead({ title: t("rooms.title") }),
            SkeletonRows(4),
          ),
        onFailure: () => {
          const lost = Option.match(AsyncResult.error(currentRoom), {
            onNone: () => false,
            onSome: (failure) => roomFailureKind(failure) === "lostAccess",
          });
          return h.section(
            { class: `social-page ${ui.page}` },
            PageHead({ title: t(lost ? "room.lostTitle" : "rooms.title") }),
            lost
              ? h.div(
                  { class: `empty-state ${ui.emptyState}`, role: "alert" },
                  h.p(t("room.lostBody")),
                  backLink(),
                )
              : h.div(
                  { class: ui.section },
                  LoadError({ message: t("social.loadFailed") }),
                  backLink(),
                ),
          );
        },
        onSuccess: ({ value }) => {
          const currentState = state.value();
          const room = value.room;
          const isHost = room.host.id === props.viewerId;
          const invitationId = invitationIdOf();
          const tracks = new Map(value.tracks.map((track) => [track.id, track]));
          const currentPlayback = playback();
          const playbackHere = currentPlayback.roomId === room.roomId ? currentPlayback : null;
          const playbackBusy =
            playbackHere !== null &&
            (playbackHere.phase === "claiming" || playbackHere.phase === "playing");
          const editing = currentState.editing;

          const endings: ReadonlyArray<typeof RoomEnding.Type> = isHost
            ? invitationId === null
              ? ["close"]
              : ["removeGuest", "close"]
            : invitationId === null
              ? []
              : ["leave"];

          const endingLabel = (ending: typeof RoomEnding.Type): string =>
            ending === "removeGuest" && room.guest === null
              ? t("room.cancelInvitation")
              : t(endingCopy[ending].confirm);

          const members = h.section(
            { class: `panel ${ui.card} ${ui.stack}`, "aria-labelledby": "room-members" },
            h.h2({ id: "room-members", class: ui.sectionTitle }, t("room.membersTitle")),
            h.ul(
              { class: `social-members ${ui.list}` },
              h.li(t("room.hostRole", { name: room.host.displayName })),
              h.li(
                room.guest === null
                  ? t("room.noGuest")
                  : t("room.guestRole", { name: room.guest.displayName }),
              ),
            ),
            isHost && invitationId !== null && room.guest === null
              ? h.div(
                  { class: `social-invitation ${ui.stack}` },
                  h.h3(t("room.invitationTitle")),
                  InvitationShare({
                    invitationId,
                    path: invitationPath(invitationId),
                    expiresAt: null,
                  }),
                )
              : null,
          );

          const audio = h.section(
            { class: `panel room-audio ${ui.card} ${ui.stack}`, "aria-labelledby": "room-audio" },
            h.h2({ id: "room-audio", class: ui.sectionTitle }, t("room.audioTitle")),
            h.p(
              isHost ? t("room.audioHost") : t("room.audioGuest", { name: room.host.displayName }),
            ),
            isHost
              ? h.div(
                  { class: `room-audio-actions ${ui.row}` },
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-primary ${ui.btn} ${ui.btnPrimary}`,
                      disabled: playbackBusy || room.queue.length === 0,
                      onClick: () => startRoomPlayback(props.roomId),
                    },
                    t("room.play"),
                  ),
                  playbackHere !== null
                    ? h.button(
                        {
                          type: "button",
                          class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
                          onClick: () => stopRoomPlayback(),
                        },
                        t("room.backToPersonal"),
                      )
                    : null,
                )
              : null,
            isHost
              ? h.p(
                  { class: `muted room-playback-status ${ui.muted}`, role: "status" },
                  playbackText(playbackHere ?? { roomId: null, phase: "idle", trackTitle: null }),
                )
              : null,
          );

          const notice =
            currentState.notice !== null
              ? h.div(
                  {
                    class:
                      currentState.notice === "added"
                        ? `room-notice ${styles.notice}`
                        : `room-notice room-notice--warning ${styles.notice} ${styles.noticeWarning}`,
                    role: currentState.notice === "added" ? "status" : "alert",
                  },
                  h.p(t(noticeKey[currentState.notice])),
                  currentState.retry !== null
                    ? h.button(
                        {
                          type: "button",
                          class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                          disabled: editing,
                          onClick: retryEdit,
                        },
                        t("room.retry"),
                      )
                    : null,
                )
              : null;

          const queue = h.section(
            { class: `panel ${ui.card} ${ui.stack}`, "aria-labelledby": "room-queue" },
            h.h2({ id: "room-queue", class: ui.sectionTitle }, t("room.queueTitle")),
            room.queue.length === 0
              ? h.p({ class: `muted ${ui.muted}` }, t("room.queueEmpty"))
              : h.ol(
                  { class: `room-queue ${ui.list}` },
                  ...room.queue.map((entry, index) => {
                    const track = tracks.get(entry.trackId);
                    const title = track?.title ?? t("room.trackMissing");
                    const position = index + 1;
                    return h.li(
                      {
                        class: `room-queue-row ${styles.queueRow}`,
                        "data-entry-id": entry.entryId,
                      },
                      h.span(
                        { class: "room-queue-position", "aria-hidden": "true" },
                        String(position),
                      ),
                      h.div(
                        { class: `room-queue-track ${styles.trackCol}` },
                        h.strong({ class: `truncate ${ui.truncate}` }, title),
                        track !== undefined
                          ? h.span(
                              { class: `muted truncate ${ui.muted} ${ui.truncate}` },
                              [
                                track.artists.map((artist) => artist.name).join(", "),
                                formatDuration(track.durationMs / 1000),
                              ].join(" · "),
                            )
                          : null,
                      ),
                      h.div(
                        { class: `room-queue-actions ${ui.row}` },
                        h.button(
                          {
                            type: "button",
                            class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                            "aria-label": t("room.moveUp", { title, position }),
                            disabled: editing || index === 0,
                            onClick: () =>
                              sendEdit(
                                moveEdit({
                                  queue: room.queue,
                                  entryId: entry.entryId,
                                  direction: "up",
                                }),
                              ),
                          },
                          "↑",
                        ),
                        h.button(
                          {
                            type: "button",
                            class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                            "aria-label": t("room.moveDown", { title, position }),
                            disabled: editing || index === room.queue.length - 1,
                            onClick: () =>
                              sendEdit(
                                moveEdit({
                                  queue: room.queue,
                                  entryId: entry.entryId,
                                  direction: "down",
                                }),
                              ),
                          },
                          "↓",
                        ),
                        h.button(
                          {
                            type: "button",
                            class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                            "aria-label": t("room.remove", { title, position }),
                            disabled: editing,
                            onClick: () => sendEdit(removeEdit(entry.entryId)),
                          },
                          "×",
                        ),
                      ),
                    );
                  }),
                ),
          );

          const add = h.section(
            { class: `panel ${ui.card} ${ui.stack}`, "aria-labelledby": "room-add" },
            h.h2({ id: "room-add", class: ui.sectionTitle }, t("room.addTitle")),
            h.label({ for: searchId, class: ui.label }, t("room.searchLabel")),
            h.input({
              id: searchId,
              type: "search",
              class: `input ${ui.input}`,
              autocomplete: "off",
              placeholder: t("room.searchPlaceholder"),
              value: () => state.value().search,
              onInput: (event) => state.send.UpdatedSearch({ value: event.currentTarget.value }),
            }),
            Show({
              when: () => state.value().search.trim().length >= 2,
              children: RoomSearchResults({
                query: () => state.value().search,
                editing: () => state.value().editing,
                onAdd: (trackId) => sendEdit(appendEdit(trackId)),
              }),
            }),
          );

          return h.section(
            { class: `social-page room-page ${ui.page}` },
            PageHead({
              title: t("room.title", { name: room.host.displayName }),
              meta: t(isHost ? "room.metaHost" : "room.metaGuest"),
              actions: h.div(
                { class: ui.pageActions },
                ...endings.map((ending) =>
                  h.button(
                    {
                      type: "button",
                      class:
                        ending === "removeGuest"
                          ? `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`
                          : `btn btn-danger ${ui.btn} ${ui.btnDanger}`,
                      disabled: currentState.ending,
                      onClick: () => state.send.ClickedEnd({ ending }),
                    },
                    endingLabel(ending),
                  ),
                ),
              ),
            }),
            currentState.endFailed
              ? h.p({ class: `error ${ui.error}`, role: "alert" }, t("room.endFailed"))
              : null,
            notice,
            h.div(
              { class: `room-layout ${styles.layout}` },
              h.div({ class: `room-main ${ui.section}` }, queue, add),
              h.div({ class: `room-side ${ui.section}` }, members, audio),
            ),
            Show({
              when: () => state.value().confirm,
              children: (confirm) =>
                ConfirmDialog({
                  open: true,
                  title: t(endingCopy[confirm()].title),
                  message: t(endingCopy[confirm()].body),
                  confirmLabel: endingLabel(confirm()),
                  danger: true,
                  onConfirm: confirmEnd,
                  onCancel: () => state.send.CancelledEnd(),
                }),
            }),
          );
        },
      });
    };
  }),
);

export const RoomPage = component(
  (props: { readonly roomId: string; readonly viewerId: string | null }) =>
    props.viewerId === null
      ? h.section(
          { class: `social-page ${ui.page}` },
          PageHead({ title: t("rooms.title") }),
          h.p({ class: `muted ${ui.muted}` }, t("social.signedOut")),
        )
      : RoomSignedIn({ roomId: props.roomId, viewerId: props.viewerId }),
);
