import { Command, Component, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator, type MessageKey } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { forgetActiveRoom, setActiveRoom } from "../lib/active-room.ts";
import { api } from "../lib/client.ts";
import { formatDuration } from "../lib/format.ts";
import {
  forgetRoomPlayback,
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
import { LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { fetchFailure } from "./queries.ts";
import { RoomQueueEdit, Track } from "./schemas.ts";
import { InvitationShare } from "./social-kit.ts";
import {
  MyRoomsQuery,
  RoomPlaybackStatus,
  RoomQuery,
  roomsTag,
  SearchRoomTracks,
  type RoomView,
} from "./social-queries.ts";
import { invitationPath } from "./rooms.ts";

const t = createTranslator("fr");

const searchId = "room-search";
const sameKeyRetries = 2;

const RoomNotice = Schema.Union([RoomFailureKind, Schema.Literal("added")]);
const RoomEnding = Schema.Literals(["close", "removeGuest", "leave"]);
const RoomAccess = Schema.Literals(["ready", "lost", "other"]);

export const RoomPageMessage = UiSchema.TaggedEnum({
  ChangedRoomAccess: { access: RoomAccess, hostName: Schema.String },
  UpdatedSearch: { value: Schema.String },
  ClickedMoveUp: { entryId: Schema.String },
  ClickedMoveDown: { entryId: Schema.String },
  ClickedRemove: { entryId: Schema.String },
  ClickedAdd: { trackId: Schema.String },
  ClickedRetry: {},
  SucceededEditRoomQueue: { edit: RoomQueueEdit },
  FailedEditRoomQueue: { intention: RoomIntention, kind: RoomFailureKind },
  ClickedPlay: {},
  ClickedBackToPersonal: {},
  ClickedEnd: { ending: RoomEnding },
  ConfirmedEnd: {},
  CancelledEnd: {},
  SucceededEndRoom: {},
  FailedEndRoom: {},
});

export class EditRoomQueue extends Command.Service<EditRoomQueue>()("rooms/EditRoomQueue", {
  args: {
    viewerId: Schema.String,
    roomId: Schema.String,
    expectedVersion: Schema.Number,
    edit: RoomQueueEdit,
    key: Schema.NullOr(Schema.String),
  },
  success: RoomPageMessage,
  mode: "queue",
  invalidates: ({ viewerId, roomId }) => [RoomQuery.entry({ viewerId, roomId })],
}) {
  static readonly layer = this.toLayer(
    Effect.fn("Rooms.editQueue")(function* (args) {
      const key = args.key ?? (yield* Effect.sync(() => crypto.randomUUID()));
      const intention = { key, expectedVersion: args.expectedVersion, edit: args.edit };
      return yield* fetchFailure(() =>
        api.social.rooms.mutateQueue({
          roomId: args.roomId,
          idempotencyKey: key,
          body: { expectedVersion: args.expectedVersion, edit: args.edit },
        }),
      ).pipe(
        Effect.retry({ times: sameKeyRetries, while: isTransientRoomFailure }),
        Effect.match({
          onSuccess: () => RoomPageMessage.SucceededEditRoomQueue({ edit: args.edit }),
          onFailure: (failure) =>
            RoomPageMessage.FailedEditRoomQueue({ intention, kind: roomFailureKind(failure) }),
        }),
      );
    }),
  );
}

export class EndRoom extends Command.Service<EndRoom>()("rooms/EndRoom", {
  args: {
    ending: RoomEnding,
    roomId: Schema.String,
    invitationId: Schema.NullOr(Schema.String),
  },
  success: RoomPageMessage,
  mode: "switch",
  invalidates: () => [roomsTag],
}) {
  static readonly layer = this.toLayer(({ ending, roomId, invitationId }) =>
    fetchFailure(() =>
      ending === "close" || invitationId === null
        ? api.social.rooms.close(roomId)
        : api.social.rooms.endInvitation(invitationId),
    ).pipe(
      Effect.match({
        onSuccess: () => RoomPageMessage.SucceededEndRoom(),
        onFailure: () => RoomPageMessage.FailedEndRoom(),
      }),
    ),
  );
}

export const PlayRoomQueue = Command.make(
  "rooms/PlayRoomQueue",
  { args: { roomId: Schema.String } },
  ({ roomId }) => Effect.sync(() => startRoomPlayback(roomId)).pipe(Effect.as(Component.noop)),
);

export const ReturnToPersonalQueue = Command.make("rooms/ReturnToPersonalQueue", {}, () =>
  Effect.sync(stopRoomPlayback).pipe(Effect.as(Component.noop)),
);

export const RememberRoom = Command.make(
  "rooms/RememberRoom",
  { args: { roomId: Schema.String, viewerId: Schema.String, hostName: Schema.String } },
  (room) => Effect.sync(() => setActiveRoom(room)).pipe(Effect.as(Component.noop)),
);

export const ForgetRoom = Command.make(
  "rooms/ForgetRoom",
  { args: { roomId: Schema.String } },
  ({ roomId }) =>
    Effect.sync(() => {
      forgetActiveRoom(roomId);
      forgetRoomPlayback(roomId);
    }).pipe(Effect.as(Component.noop)),
);

const RoomPageModel = Schema.Struct({
  search: Schema.String,
  notice: Schema.NullOr(RoomNotice),
  retry: Schema.NullOr(RoomIntention),
  confirm: Schema.NullOr(RoomEnding),
  ending: Schema.Boolean,
  endFailed: Schema.Boolean,
});

const RoomPageDef = Html.component({
  name: "RoomPage",
  props: Schema.Struct({ roomId: Schema.String, viewerId: Schema.NullOr(Schema.String) }),
  model: RoomPageModel,
  message: RoomPageMessage,
  restore: (model) => ({
    ...model,
    notice: null,
    retry: null,
    confirm: null,
    ending: false,
    endFailed: false,
  }),
  queries: {
    room: {
      query: RoomQuery,
      args: ({ props }) =>
        props.viewerId === null ? undefined : { viewerId: props.viewerId, roomId: props.roomId },
      onChange: (result) =>
        AsyncResult.isSuccess(result)
          ? RoomPageMessage.ChangedRoomAccess({
              access: "ready",
              hostName: result.value.room.host.displayName,
            })
          : RoomPageMessage.ChangedRoomAccess({
              access: Option.match(AsyncResult.error(result), {
                onNone: () => "other",
                onSome: (failure) => (roomFailureKind(failure) === "lostAccess" ? "lost" : "other"),
              }),
              hostName: "",
            }),
    },
    rooms: {
      query: MyRoomsQuery,
      args: ({ props }) => (props.viewerId === null ? undefined : { viewerId: props.viewerId }),
    },
    playback: { query: RoomPlaybackStatus, args: () => ({}) },
    search: {
      query: SearchRoomTracks,
      debounce: "300 millis",
      args: ({ model }) => (model.search.trim().length < 2 ? undefined : { q: model.search }),
    },
  },
});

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

const roomsRoute = AppRoute.Rooms();

export const RoomPage = RoomPageDef.make({
  init: () => ({
    search: "",
    notice: null,
    retry: null,
    confirm: null,
    ending: false,
    endFailed: false,
  }),
  update: ($, message) => {
    const viewerId = $.props.viewerId;
    const view = AsyncResult.isSuccess($.queries.room) ? $.queries.room.value : null;
    const invitationId = (): string | null => {
      if (!AsyncResult.isSuccess($.queries.rooms)) return null;
      const record = $.queries.rooms.value.items.find(
        (item) => item.kind !== "pending_invitation" && item.roomId === $.props.roomId,
      );
      return record === undefined || record.kind === "pending_invitation"
        ? null
        : record.invitationId;
    };
    const send = (edit: typeof RoomQueueEdit.Type | null) => {
      if (edit === null || view === null || viewerId === null) return $.model;
      return $.evolve({ notice: null, retry: null }).run(
        EditRoomQueue.make({
          viewerId,
          roomId: $.props.roomId,
          expectedVersion: view.room.queueVersion,
          edit,
          key: null,
        }),
      );
    };
    const queue = view?.room.queue ?? [];
    return RoomPageMessage.match(message, {
      ChangedRoomAccess: ({ access, hostName }) => {
        if (access === "ready" && viewerId !== null) {
          return $.run(RememberRoom.make({ roomId: $.props.roomId, viewerId, hostName }));
        }
        if (access === "lost") {
          return $.evolve({ notice: null, retry: null, confirm: null }).run(
            ForgetRoom.make({ roomId: $.props.roomId }),
          );
        }
        return $.model;
      },
      UpdatedSearch: ({ value }) => $.evolve({ search: value }),
      ClickedMoveUp: ({ entryId }) => send(moveEdit({ queue, entryId, direction: "up" })),
      ClickedMoveDown: ({ entryId }) => send(moveEdit({ queue, entryId, direction: "down" })),
      ClickedRemove: ({ entryId }) => send(removeEdit(entryId)),
      ClickedAdd: ({ trackId }) => send(appendEdit(trackId)),
      ClickedRetry: () => {
        const retry = $.model.retry;
        if (retry === null || viewerId === null) return $.model;
        return $.evolve({ notice: null, retry: null }).run(
          EditRoomQueue.make({
            viewerId,
            roomId: $.props.roomId,
            expectedVersion: retry.expectedVersion,
            edit: retry.edit,
            key: retry.key,
          }),
        );
      },
      SucceededEditRoomQueue: ({ edit }) =>
        $.evolve({ notice: edit.kind === "append" ? "added" : null, retry: null }),
      FailedEditRoomQueue: ({ intention, kind }) =>
        $.evolve({ notice: kind, retry: kind === "transient" ? intention : null }),
      ClickedPlay: () => {
        if (view === null || viewerId === null || view.room.host.id !== viewerId) return $.model;
        return $.run(PlayRoomQueue.make({ roomId: $.props.roomId }));
      },
      ClickedBackToPersonal: () => $.run(ReturnToPersonalQueue.make()),
      ClickedEnd: ({ ending }) => $.evolve({ confirm: ending, endFailed: false }),
      CancelledEnd: () => $.evolve({ confirm: null }),
      ConfirmedEnd: () => {
        const ending = $.model.confirm;
        if (ending === null || $.model.ending) return $.model;
        return $.evolve({ ending: true, endFailed: false }).run(
          EndRoom.make({ ending, roomId: $.props.roomId, invitationId: invitationId() }),
        );
      },
      SucceededEndRoom: () => {
        const ending = $.model.confirm;
        const next = $.evolve({ ending: false, confirm: null });
        if (ending === "removeGuest") return next;
        return next.run(
          ForgetRoom.make({ roomId: $.props.roomId }),
          Router.push(AppRoute, roomsRoute).pipe(Command.asNoop),
        );
      },
      FailedEndRoom: () => $.evolve({ ending: false, endFailed: true }),
    });
  },
  view: (h, model) => {
    const backLink = h.a
      .class("btn btn-secondary")
      .attr("href", AppRoute.printPath(roomsRoute))
      .children(t("social.backToRooms"));
    if (h.props.viewerId === null) {
      return h.section
        .class("social-page")
        .children(
          PageHead(h, { title: t("rooms.title") }),
          h.p.class("muted").children(t("social.signedOut")),
        );
    }
    const viewerId = h.props.viewerId;
    return AsyncResult.match(h.queries.room, {
      onInitial: () =>
        h.section
          .class("social-page")
          .attr("aria-busy", "true")
          .children(PageHead(h, { title: t("rooms.title") }), SkeletonRows(h, 4)),
      onFailure: () => {
        const lost = Option.match(AsyncResult.error(h.queries.room), {
          onNone: () => false,
          onSome: (failure) => roomFailureKind(failure) === "lostAccess",
        });
        return h.section.class("social-page").children(
          PageHead(h, { title: t(lost ? "room.lostTitle" : "rooms.title") }),
          lost
            ? h.div
                .class("empty-state")
                .attr("role", "alert")
                .children(h.p(t("room.lostBody")), backLink)
            : h.div.children(LoadError(h, { message: t("social.loadFailed") }), backLink),
        );
      },
      onSuccess: ({ value }) => {
        const record = AsyncResult.isSuccess(h.queries.rooms)
          ? h.queries.rooms.value.items.find(
              (item) => item.kind !== "pending_invitation" && item.roomId === value.room.roomId,
            )
          : undefined;
        return RoomBody(h, {
          model,
          value,
          viewerId,
          editing: h.isRunning(EditRoomQueue),
          invitationId:
            record === undefined || record.kind === "pending_invitation"
              ? null
              : record.invitationId,
          playback: AsyncResult.isSuccess(h.queries.playback) ? h.queries.playback.value : null,
          search: h.queries.search,
        });
      },
    });
  },
}).pipe(
  Component.provide(
    Layer.mergeAll(
      RoomQuery.layer,
      MyRoomsQuery.layer,
      RoomPlaybackStatus.layer,
      SearchRoomTracks.layer,
      EditRoomQueue.layer,
      EndRoom.layer,
    ),
  ),
);

type RoomPageMessage = typeof RoomPageMessage.Type;

const RoomBody = (
  h: Html.H<RoomPageMessage>,
  options: {
    readonly model: typeof RoomPageModel.Type;
    readonly value: RoomView;
    readonly viewerId: string;
    readonly editing: boolean;
    readonly invitationId: string | null;
    readonly playback: RoomPlaybackState | null;
    readonly search: AsyncResult.AsyncResult<ReadonlyArray<typeof Track.Type>, unknown>;
  },
) => {
  const { model, value, viewerId, editing, invitationId } = options;
  const room = value.room;
  const isHost = room.host.id === viewerId;
  const tracks = new Map(value.tracks.map((track) => [track.id, track]));
  const playbackHere = options.playback?.roomId === room.roomId ? options.playback : null;
  const busy =
    playbackHere !== null &&
    (playbackHere.phase === "claiming" || playbackHere.phase === "playing");

  const members = h.section
    .class("panel")
    .attr("aria-labelledby", "room-members")
    .children(
      h.h2.attr("id", "room-members").children(t("room.membersTitle")),
      h.ul
        .class("social-members")
        .children(
          h.li.key("host").children(t("room.hostRole", { name: room.host.displayName })),
          h.li
            .key("guest")
            .children(
              room.guest === null
                ? t("room.noGuest")
                : t("room.guestRole", { name: room.guest.displayName }),
            ),
        ),
      isHost &&
        invitationId !== null &&
        room.guest === null &&
        h.div.class("social-invitation").children(
          h.h3(t("room.invitationTitle")),
          InvitationShare(h, {
            key: invitationId,
            props: { invitationId, path: invitationPath(invitationId), expiresAt: null },
          }),
        ),
    );

  const audio = h.section
    .class("panel room-audio")
    .attr("aria-labelledby", "room-audio")
    .children(
      h.h2.attr("id", "room-audio").children(t("room.audioTitle")),
      h.p(isHost ? t("room.audioHost") : t("room.audioGuest", { name: room.host.displayName })),
      isHost &&
        h.div.class("room-audio-actions").children(
          h.button
            .attr("type", "button")
            .class("btn btn-primary")
            .disabled(busy || room.queue.length === 0)
            .on("click", RoomPageMessage.ClickedPlay())
            .children(t("room.play")),
          playbackHere !== null &&
            h.button
              .attr("type", "button")
              .class("btn btn-secondary")
              .on("click", RoomPageMessage.ClickedBackToPersonal())
              .children(t("room.backToPersonal")),
        ),
      isHost &&
        h.p
          .class("muted room-playback-status")
          .attr("role", "status")
          .children(
            playbackText(playbackHere ?? { roomId: null, phase: "idle", trackTitle: null }),
          ),
    );

  const notice =
    model.notice !== null &&
    h.div
      .class(model.notice === "added" ? "room-notice" : "room-notice room-notice--warning")
      .attr("role", model.notice === "added" ? "status" : "alert")
      .children(
        h.p(t(noticeKey[model.notice])),
        model.retry !== null &&
          h.button
            .attr("type", "button")
            .class("btn btn-secondary btn-sm")
            .disabled(editing)
            .on("click", RoomPageMessage.ClickedRetry())
            .children(t("room.retry")),
      );

  const queue = h.section
    .class("panel")
    .attr("aria-labelledby", "room-queue")
    .children(
      h.h2.attr("id", "room-queue").children(t("room.queueTitle")),
      room.queue.length === 0
        ? h.p.class("muted").children(t("room.queueEmpty"))
        : h.ol.class("room-queue").children(
            room.queue.map((entry, index) => {
              const track = tracks.get(entry.trackId);
              const title = track?.title ?? t("room.trackMissing");
              const position = index + 1;
              return h.li
                .key(entry.entryId)
                .class("room-queue-row")
                .attr("data-entry-id", entry.entryId)
                .children(
                  h.span
                    .class("room-queue-position")
                    .attr("aria-hidden", "true")
                    .children(String(position)),
                  h.div
                    .class("room-queue-track")
                    .children(
                      h.strong.class("truncate").children(title),
                      track !== undefined &&
                        h.span
                          .class("muted truncate")
                          .children(
                            [
                              track.artists.map((artist) => artist.name).join(", "),
                              formatDuration(track.durationMs / 1000),
                            ].join(" · "),
                          ),
                    ),
                  h.div.class("room-queue-actions").children(
                    h.button
                      .attr("type", "button")
                      .class("btn btn-ghost btn-sm")
                      .attr("aria-label", t("room.moveUp", { title, position }))
                      .disabled(editing || index === 0)
                      .on("click", RoomPageMessage.ClickedMoveUp({ entryId: entry.entryId }))
                      .children("↑"),
                    h.button
                      .attr("type", "button")
                      .class("btn btn-ghost btn-sm")
                      .attr("aria-label", t("room.moveDown", { title, position }))
                      .disabled(editing || index === room.queue.length - 1)
                      .on("click", RoomPageMessage.ClickedMoveDown({ entryId: entry.entryId }))
                      .children("↓"),
                    h.button
                      .attr("type", "button")
                      .class("btn btn-ghost btn-sm")
                      .attr("aria-label", t("room.remove", { title, position }))
                      .disabled(editing)
                      .on("click", RoomPageMessage.ClickedRemove({ entryId: entry.entryId }))
                      .children("×"),
                  ),
                );
            }),
          ),
    );

  const results = AsyncResult.match(options.search, {
    onInitial: () => null,
    onFailure: () => h.p.class("error").children(t("room.searchFailed")),
    onSuccess: ({ value: found }) =>
      found.length === 0
        ? h.p.class("muted").children(t("room.searchEmpty"))
        : h.ul.class("social-list").children(
            found.map((track) =>
              h.li
                .key(track.id)
                .class("social-row")
                .children(
                  h.div
                    .class("room-queue-track")
                    .children(
                      h.strong.class("truncate").children(track.title),
                      h.span
                        .class("muted truncate")
                        .children(track.artists.map((artist) => artist.name).join(", ")),
                    ),
                  h.button
                    .attr("type", "button")
                    .class("btn btn-secondary btn-sm")
                    .attr("aria-label", t("room.add", { title: track.title }))
                    .disabled(editing)
                    .on("click", RoomPageMessage.ClickedAdd({ trackId: track.id }))
                    .children("+"),
                ),
            ),
          ),
  });

  const add = h.section
    .class("panel")
    .attr("aria-labelledby", "room-add")
    .children(
      h.h2.attr("id", "room-add").children(t("room.addTitle")),
      h.label.attr("for", searchId).children(t("room.searchLabel")),
      h.input
        .class("input")
        .attrs({
          id: searchId,
          type: "search",
          autocomplete: "off",
          placeholder: t("room.searchPlaceholder"),
        })
        .value(model.search)
        .on("input", ({ value: search }) => RoomPageMessage.UpdatedSearch({ value: search })),
      results,
    );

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
  const confirm = model.confirm;

  return h.section.class("social-page room-page").children(
    PageHead(h, {
      title: t("room.title", { name: room.host.displayName }),
      meta: t(isHost ? "room.metaHost" : "room.metaGuest"),
      actions: endings.map((ending) =>
        h.button
          .key(ending)
          .attr("type", "button")
          .class(ending === "removeGuest" ? "btn btn-secondary" : "btn btn-danger")
          .disabled(model.ending)
          .on("click", RoomPageMessage.ClickedEnd({ ending }))
          .children(endingLabel(ending)),
      ),
    }),
    model.endFailed && h.p.class("error").attr("role", "alert").children(t("room.endFailed")),
    notice,
    h.div
      .class("room-layout")
      .children(
        h.div.class("room-main").children(queue, add),
        h.div.class("room-side").children(members, audio),
      ),
    ConfirmDialog(h, {
      key: "room-end",
      open: confirm !== null,
      title: confirm === null ? "" : t(endingCopy[confirm].title),
      description: confirm === null ? "" : t(endingCopy[confirm].body),
      confirmLabel: confirm === null ? "" : endingLabel(confirm),
      tone: "danger",
      onConfirm: RoomPageMessage.ConfirmedEnd(),
      onCancel: RoomPageMessage.CancelledEnd(),
    }),
  );
};
