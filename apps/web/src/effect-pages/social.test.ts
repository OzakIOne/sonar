import { Component, Router } from "@effect/ui";
import { HtmlLocator, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story } from "@effect/ui/testing";
import { createTranslator } from "@sonar/i18n";
import { Cause, Effect, type Scope } from "effect";
import { AsyncResult } from "effect/reactivity";
import { expect, test } from "vitest";
import { AcceptTasteBlend, BlendMessage, BlendPage } from "./blend-detail.ts";
import { PlayerBar, PlayerBarMessage } from "./player-bar.ts";
import { ApiFailure } from "./queries.ts";
import {
  EditRoomQueue,
  ForgetRoom,
  PlayRoomQueue,
  RoomPage,
  RoomPageMessage,
} from "./room-detail.ts";
import { RoomInvitationMessage, RoomInvitationPage } from "./room-invitation.ts";
import type { MyRooms, MyTasteBlends, Room } from "./schemas.ts";
import { pollWhileReachable } from "./social-queries.ts";

const t = createTranslator("fr");

const hostId = "01a24381-0000-7000-8000-000000000001";
const guestId = "01a24381-0000-7000-8000-000000000002";
const roomId = "01a24381-0000-7000-8000-0000000000a1";
const invitationId = "01a24381-0000-7000-8000-0000000000b1";
const blendId = "01a24381-0000-7000-8000-0000000000c1";
const trackId = "01a24381-0000-7000-8000-0000000000d1";
const firstEntry = "01a24381-0000-7000-8000-0000000000e1";
const secondEntry = "01a24381-0000-7000-8000-0000000000e2";

const room: typeof Room.Type = {
  roomId,
  host: { id: hostId, displayName: "Camille" },
  guest: { id: guestId, displayName: "Sam" },
  queueVersion: 4,
  queue: [
    { entryId: firstEntry, trackId },
    { entryId: secondEntry, trackId },
  ],
};

const myRooms = (items: (typeof MyRooms.Type)["items"]): typeof MyRooms.Type => ({
  items,
  total: items.length,
  limit: 100,
  offset: 0,
});

const myBlends = (items: (typeof MyTasteBlends.Type)["items"]): typeof MyTasteBlends.Type => ({
  items,
  total: items.length,
  limit: 100,
  offset: 0,
});

const notFound = new ApiFailure({ code: "not_found", detail: "gone", status: 404 });
const lostResponse = new ApiFailure({ code: "unexpected", detail: "offline", status: 0 });
const stale = new ApiFailure({ code: "room_queue_stale", detail: "stale", status: 409 });

const idlePlayback = { roomId: null, phase: "idle" as const, trackTitle: null };
const guestRooms = myRooms([{ kind: "guest", roomId, invitationId }]);

const run = (story: Effect.Effect<void, never, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(story));

test("polling continues while the social record is reachable and stops once access is lost", () => {
  expect(pollWhileReachable(AsyncResult.success(room))).toBe("3 seconds");
  expect(pollWhileReachable(AsyncResult.failure(Cause.fail(lostResponse)))).toBe("3 seconds");
  expect(pollWhileReachable(AsyncResult.failure(Cause.fail(notFound)))).toBeUndefined();
  expect(pollWhileReachable(AsyncResult.failure(Cause.fail(stale)))).toBeUndefined();
  expect(pollWhileReachable(AsyncResult.initial())).toBeUndefined();
});

test("RoomPage: an edit targets the confirmed version and a stale answer is not replayed", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(RoomPage, { roomId, viewerId: guestId });
      s.loaded("rooms", guestRooms)
        .loaded("playback", idlePlayback)
        .loaded("room", { room, tracks: [] });
      const move = { kind: "move" as const, entryId: firstEntry, beforeEntryId: null };
      s.send(RoomPageMessage.ClickedMoveDown({ entryId: firstEntry }))
        .expectExact(
          EditRoomQueue.make({
            viewerId: guestId,
            roomId,
            expectedVersion: 4,
            edit: move,
            key: null,
          }),
        )
        .resolve(
          EditRoomQueue,
          RoomPageMessage.FailedEditRoomQueue({
            intention: { key: "k1", expectedVersion: 4, edit: move },
            kind: "stale",
          }),
        );
      expect(s.model.notice).toBe("stale");
      expect(s.model.retry).toBeNull();
      s.send(RoomPageMessage.ClickedRetry());
      expect(s.pending).toEqual([]);
    }),
  ));

test("RoomPage: a lost response is retried with the same idempotency key", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(RoomPage, { roomId, viewerId: guestId });
      s.loaded("rooms", guestRooms)
        .loaded("playback", idlePlayback)
        .loaded("room", { room, tracks: [] });
      const remove = { kind: "remove" as const, entryId: secondEntry };
      const intention = { key: "k2", expectedVersion: 4, edit: remove };
      s.send(RoomPageMessage.ClickedRemove({ entryId: secondEntry }))
        .expectExact(
          EditRoomQueue.make({
            viewerId: guestId,
            roomId,
            expectedVersion: 4,
            edit: remove,
            key: null,
          }),
        )
        .resolve(
          EditRoomQueue,
          RoomPageMessage.FailedEditRoomQueue({ intention, kind: "transient" }),
        )
        .send(RoomPageMessage.ClickedRetry())
        .expectExact(
          EditRoomQueue.make({
            viewerId: guestId,
            roomId,
            expectedVersion: 4,
            edit: remove,
            key: "k2",
          }),
        )
        .resolve(EditRoomQueue, RoomPageMessage.SucceededEditRoomQueue({ edit: remove }));
      expect(s.model.notice).toBeNull();
      expect(s.model.retry).toBeNull();
    }),
  ));

test("RoomPage: only the host can start the room audio", () =>
  run(
    Effect.gen(function* () {
      const guest = yield* Story.make(RoomPage, { roomId, viewerId: guestId });
      guest
        .loaded("rooms", guestRooms)
        .loaded("playback", idlePlayback)
        .loaded("room", { room, tracks: [] })
        .send(RoomPageMessage.ClickedPlay());
      expect(guest.pending).toEqual([]);

      const host = yield* Story.make(RoomPage, { roomId, viewerId: hostId });
      host
        .loaded("rooms", myRooms([{ kind: "hosted", roomId, invitationId }]))
        .loaded("playback", idlePlayback)
        .loaded("room", { room, tracks: [] })
        .send(RoomPageMessage.ClickedPlay())
        .expectExact(PlayRoomQueue.make({ roomId }))
        .resolve(PlayRoomQueue, Component.noop);
    }),
  ));

test("scene: RoomPage gives a guest no audio control", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RoomPage, { roomId, viewerId: guestId });
      s.loaded("rooms", guestRooms)
        .loaded("playback", idlePlayback)
        .loaded("room", { room, tracks: [] })
        .expect(Locator.text(t("room.audioGuest", { name: "Camille" })))
        .toExist()
        .expect(HtmlLocator.role("button", { name: t("room.play") }))
        .toBeAbsent();
    }),
  ));

test("scene: RoomPage removes the queue and offers a way back when access is revoked", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(RoomPage, { roomId, viewerId: guestId });
      s.loaded("rooms", guestRooms)
        .loaded("playback", idlePlayback)
        .loaded("room", { room, tracks: [] })
        .expect(HtmlLocator.role("heading", { name: t("room.queueTitle") }))
        .toExist()
        .loadFailed("room", notFound)
        .expectExact(ForgetRoom.make({ roomId }))
        .resolve(ForgetRoom, Component.noop)
        .expect(HtmlLocator.role("heading", { name: t("room.lostTitle") }))
        .toExist()
        .expect(HtmlLocator.role("heading", { name: t("room.queueTitle") }))
        .toBeAbsent()
        .expect(HtmlLocator.role("link", { name: t("social.backToRooms") }))
        .toHaveAttribute("href", "/rooms");
    }),
  ));

test("BlendPage: the recipient's consent is a separate explicit action", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(BlendPage, { blendId, viewerId: guestId });
      s.loaded(
        "blends",
        myBlends([
          {
            kind: "pending_received",
            blendId,
            inviter: { id: hostId, displayName: "Camille" },
            expiresAt: "2026-12-05T16:00:00Z",
          },
        ]),
      ).send(BlendMessage.SubmittedConsent());
      expect(s.pending).toEqual([]);
      s.send(BlendMessage.ToggledConsent({ checked: true }))
        .send(BlendMessage.SubmittedConsent())
        .expectExact(AcceptTasteBlend.make({ blendId }))
        .resolve(AcceptTasteBlend, BlendMessage.SucceededAcceptTasteBlend());
      expect(s.model.accepting).toBe(false);
    }),
  ));

test("scene: BlendPage shows no score before consent and hides the result once revoked", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(BlendPage, { blendId, viewerId: guestId });
      const score = Locator.text(t("blend.score", { score: 38 }));
      s.loaded(
        "blends",
        myBlends([
          {
            kind: "pending_received",
            blendId,
            inviter: { id: hostId, displayName: "Camille" },
            expiresAt: "2026-12-05T16:00:00Z",
          },
        ]),
      )
        .expect(Locator.text(t("blends.consentBody")))
        .toExist()
        .expect(score)
        .toBeAbsent()
        .loaded(
          "blends",
          myBlends([{ kind: "active", blendId, peer: { id: hostId, displayName: "Camille" } }]),
        )
        .loaded("result", {
          result: { state: "ready", basis: "favorites", scorePercent: 38, trackIds: [] },
          tracks: [],
        })
        .expect(score)
        .toExist()
        .loaded("blends", myBlends([]))
        .expect(score)
        .toBeAbsent()
        .expect(HtmlLocator.role("heading", { name: t("blend.goneTitle") }))
        .toExist()
        .expect(HtmlLocator.role("link", { name: t("social.backToBlends") }))
        .toHaveAttribute("href", "/blends");
    }),
  ));

test("scene: the player badge claims the room queue only while the host browser plays it", () =>
  run(
    Effect.gen(function* () {
      const s = yield* HtmlScene.make(PlayerBar, {});
      const badge = HtmlLocator.role("link", { name: t("room.playerBadge") });
      const playback = (phase: "claiming" | "playing" | "empty" | "conflict" | "lost" | "failed") =>
        PlayerBarMessage.ChangedRoomPlayback({
          playback: { roomId, phase, trackTitle: null },
        });
      s.subscription(
        "player",
        PlayerBarMessage.ReadPlayer({
          track: {
            trackId,
            title: "Nuit Blanche",
            artists: [],
            albumId: null,
            albumTitle: null,
            coverId: null,
            durationMs: 3_000,
          },
          playing: true,
          status: "ready",
          position: 0,
          buffered: 0,
          volume: 1,
          volumeBoost: false,
          muted: false,
          rate: 1,
          shuffle: false,
          repeat: "off",
          upNext: [],
          queueLength: 1,
          currentIndex: 0,
          queueRemainingMs: 3_000,
          nextTitle: null,
        }),
      )
        .expect(badge)
        .toBeAbsent()
        .subscription("player-room", playback("playing"))
        .expect(badge)
        .toHaveAttribute("href", `/rooms/${roomId}`)
        .subscription("player-room", playback("empty"))
        .expect(badge)
        .toBeAbsent()
        .subscription("player-room", playback("claiming"))
        .expect(badge)
        .toExist();
      for (const phase of ["conflict", "lost", "failed"] as const) {
        s.subscription("player-room", playback(phase)).expect(badge).toBeAbsent();
      }
    }),
  ));

test("RoomInvitationPage: ignoring an invitation accepts nothing and returns to the rooms", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(RoomInvitationPage, { invitationId, viewerId: guestId });
      s.loaded("invitation", {
        inviter: { id: hostId, displayName: "Camille" },
        expiresAt: "2026-12-05T16:00:00Z",
      })
        .send(RoomInvitationMessage.ClickedDecline())
        .expectExact(Router.Push)
        .resolve(Router.Push, "navigated");
      expect(s.pending).toEqual([]);
      expect(s.model.accepting).toBe(false);
    }),
  ));

test("BlendPage: ignoring a blend request records no consent and returns to the blends", () =>
  run(
    Effect.gen(function* () {
      const s = yield* Story.make(BlendPage, { blendId, viewerId: guestId });
      s.loaded(
        "blends",
        myBlends([
          {
            kind: "pending_received",
            blendId,
            inviter: { id: hostId, displayName: "Camille" },
            expiresAt: "2026-12-05T16:00:00Z",
          },
        ]),
      )
        .send(BlendMessage.ToggledConsent({ checked: true }))
        .send(BlendMessage.ClickedDecline())
        .expectExact(Router.Push)
        .resolve(Router.Push, "navigated");
      expect(s.pending).toEqual([]);
      expect(s.model.accepting).toBe(false);
    }),
  ));
