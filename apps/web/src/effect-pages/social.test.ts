// @vitest-environment happy-dom
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, type Scope } from "effect";
import { Reactivity } from "effect/reactivity";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { QueryClient } from "sigil/query";
import { Route, Router, RouterView } from "sigil/router";
import { Scene, role, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import {
  blendRoute,
  blendsRoute,
  roomInvitationRoute,
  roomRoute,
  roomsRoute,
  rootRoute,
} from "../app-route.ts";
import { api } from "../lib/client.ts";
import { toastsLayer } from "../lib/toast.ts";
import { BlendPage } from "./blend-detail.ts";
import { BlendsPage } from "./blends.ts";
import { sonarKeys } from "./queries.ts";
import { RoomPage } from "./room-detail.ts";
import { RoomInvitationPage } from "./room-invitation.ts";
import { RoomsPage } from "./rooms.ts";
import type { MyRooms, MyTasteBlends, Room } from "./schemas.ts";

const t = createTranslator("fr");

afterEach(() => {
  vi.restoreAllMocks();
});

const run = <E>(effect: Effect.Effect<void, E, Scope.Scope>) =>
  Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestClock.layer())));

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

const sampleTrack = {
  id: trackId,
  title: "Nuit Blanche",
  albumId: "a1",
  albumTitle: "NB",
  coverId: null,
  artists: [{ id: "ar1", name: "QB9" }],
  trackNo: 1,
  discNo: null,
  durationMs: 180_000,
  addedAt: "",
  releaseDate: null,
  isrc: null,
  mbid: null,
  path: "/x.flac",
  format: "flac" as const,
  bitRate: null,
  sampleRate: null,
  channels: null,
  sizeBytes: 1024,
  explicit: false,
  favorite: false,
  playCount: 0,
  lastPlayedAt: null,
  tags: [],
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

const guestRooms = myRooms([{ kind: "guest", roomId, invitationId }]);

test("RoomPage: an edit targets the confirmed version and a stale answer is not replayed", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.social.rooms, "list").mockResolvedValue(guestRooms);
      vi.spyOn(api.social.rooms, "get").mockResolvedValue(room);
      vi.spyOn(api.library, "track").mockResolvedValue(sampleTrack);
      const mutateSpy = vi.spyOn(api.social.rooms, "mutateQueue").mockRejectedValueOnce(
        new SonarApiError({
          status: 409,
          code: "room_queue_stale",
          detail: "stale",
          problem: { code: "room_queue_stale" },
        }),
      );

      const scene = yield* Scene.make(RoomPage({ roomId, viewerId: guestId }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.click(
        role("button", { name: t("room.moveDown", { title: "Nuit Blanche", position: 1 }) }),
      );
      expect(mutateSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          roomId,
          body: {
            expectedVersion: 4,
            edit: { kind: "move", entryId: firstEntry, beforeEntryId: null },
          },
        }),
      );
      yield* scene.expect(text(t("room.stale"))).toBeVisible;
      yield* scene.expect(role("button", { name: t("room.retry") })).toBeAbsent;
    }),
  ));

test("RoomPage: a lost response is retried with the same idempotency key", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.social.rooms, "list").mockResolvedValue(guestRooms);
      vi.spyOn(api.social.rooms, "get").mockResolvedValue(room);
      vi.spyOn(api.library, "track").mockResolvedValue(sampleTrack);
      const mutateSpy = vi
        .spyOn(api.social.rooms, "mutateQueue")
        .mockRejectedValueOnce(new Error("offline"))
        .mockRejectedValueOnce(new Error("offline"))
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce(undefined);

      const scene = yield* Scene.make(RoomPage({ roomId, viewerId: guestId }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.click(
        role("button", { name: t("room.remove", { title: "Nuit Blanche", position: 2 }) }),
      );
      yield* scene.expect(text(t("room.transient"))).toBeVisible;
      const firstKey = mutateSpy.mock.calls[0]?.[0]?.idempotencyKey;
      expect(firstKey).toBeTruthy();

      yield* scene.click(role("button", { name: t("room.retry") }));
      const retryKey = mutateSpy.mock.calls[mutateSpy.mock.calls.length - 1]?.[0]?.idempotencyKey;
      expect(retryKey).toBe(firstKey);
      yield* scene.expect(text(t("room.transient"))).toBeAbsent;
    }),
  ));

test("RoomPage: gives a guest no audio control while host gets play button", async () => {
  await run(
    Effect.gen(function* () {
      vi.spyOn(api.social.rooms, "list").mockResolvedValue(guestRooms);
      vi.spyOn(api.social.rooms, "get").mockResolvedValue(room);
      vi.spyOn(api.library, "track").mockResolvedValue(sampleTrack);

      const guest = yield* Scene.make(RoomPage({ roomId, viewerId: guestId }), {
        layers: [QueryClient.layer, toastsLayer],
      });
      yield* guest.expect(text(t("room.audioGuest", { name: "Camille" }))).toBeVisible;
      yield* guest.expect(role("button", { name: t("room.play") })).toBeAbsent;
    }),
  );

  await run(
    Effect.gen(function* () {
      vi.spyOn(api.social.rooms, "list").mockResolvedValue(
        myRooms([{ kind: "hosted", roomId, invitationId }]),
      );
      vi.spyOn(api.social.rooms, "get").mockResolvedValue(room);
      vi.spyOn(api.library, "track").mockResolvedValue(sampleTrack);

      const host = yield* Scene.make(RoomPage({ roomId, viewerId: hostId }), {
        layers: [QueryClient.layer, toastsLayer],
      });
      yield* host.expect(role("button", { name: t("room.play") })).toBeVisible;
    }),
  );
});

test("RoomPage removes the queue and offers a way back when access is revoked", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.social.rooms, "list").mockResolvedValue(guestRooms);
      vi.spyOn(api.social.rooms, "get").mockRejectedValue(
        new SonarApiError({ status: 404, code: "not_found", detail: "gone", problem: {} }),
      );

      const scene = yield* Scene.make(RoomPage({ roomId, viewerId: guestId }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      yield* scene.expect(role("heading", { name: t("room.lostTitle") })).toBeVisible;
      yield* scene.expect(role("heading", { name: t("room.queueTitle") })).toBeAbsent;
      yield* scene
        .expect(role("link", { name: t("social.backToRooms") }))
        .toHaveAttribute("href", "/rooms");
    }),
  ));

test("BlendPage: recipient consent is a separate explicit action and score appears only when active", () =>
  run(
    Effect.gen(function* () {
      let currentBlends = myBlends([
        {
          kind: "pending_received",
          blendId,
          inviter: { id: hostId, displayName: "Camille" },
          expiresAt: "2026-12-05T16:00:00Z",
        },
      ]);
      vi.spyOn(api.social.tasteBlends, "list").mockImplementation(() =>
        Promise.resolve(currentBlends),
      );
      const acceptSpy = vi.spyOn(api.social.tasteBlends, "accept").mockImplementation(() => {
        currentBlends = myBlends([
          { kind: "active", blendId, peer: { id: hostId, displayName: "Camille" } },
        ]);
        return Promise.resolve(undefined);
      });
      vi.spyOn(api.social.tasteBlends, "result").mockResolvedValue({
        state: "ready",
        basis: "favorites",
        scorePercent: 38,
        trackIds: [],
      });

      const scene = yield* Scene.make(BlendPage({ blendId, viewerId: guestId }), {
        layers: [QueryClient.layer, toastsLayer],
      });

      const score = text(t("blend.score", { score: 38 }));
      yield* scene.expect(text(t("blends.consentBody"))).toBeVisible;
      yield* scene.expect(score).toBeAbsent;

      yield* scene.click(role("button", { name: t("blend.accept") }));
      expect(acceptSpy).not.toHaveBeenCalled();

      yield* scene.click(role("checkbox", { name: t("blends.consentCheck") }));
      yield* scene.click(role("button", { name: t("blend.accept") }));
      expect(acceptSpy).toHaveBeenCalledWith(blendId);
      yield* scene.expect(score).toBeVisible;

      currentBlends = myBlends([]);
      yield* scene.run(
        Effect.flatMap(Reactivity.Reactivity, (r) => r.invalidate([sonarKeys("blends")])),
      );
      yield* scene.expect(score).toBeAbsent;
      yield* scene.expect(role("heading", { name: t("blend.goneTitle") })).toBeVisible;
      yield* scene
        .expect(role("link", { name: t("social.backToBlends") }))
        .toHaveAttribute("href", "/blends");
    }),
  ));

test("RoomInvitationPage: ignoring an invitation accepts nothing and returns to the rooms", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.social.rooms, "invitation").mockResolvedValue({
        inviter: { id: hostId, displayName: "Camille" },
        expiresAt: "2026-12-05T16:00:00Z",
      });
      const acceptSpy = vi.spyOn(api.social.rooms, "accept").mockResolvedValue({ roomId });

      const routerLayer = Router.layer({
        root: rootRoute,
        pages: [
          Route.page(roomInvitationRoute, (match) =>
            RoomInvitationPage({ invitationId: match.params.invitationId, viewerId: guestId }),
          ),
          Route.page(roomsRoute, () => h.div("Rooms Index")),
          Route.page(roomRoute, () => h.div("Room Detail")),
        ],
      });

      const scene = yield* Scene.make(RouterView(), {
        url: `/rooms/invitations/${invitationId}`,
        layers: [QueryClient.layer, toastsLayer, routerLayer],
      });

      yield* scene.click(role("button", { name: t("invitation.decline") }));
      expect(acceptSpy).not.toHaveBeenCalled();
      yield* scene.expectUrl("/rooms");
    }),
  ));

test("BlendPage: ignoring a blend request records no consent and returns to the blends", () =>
  run(
    Effect.gen(function* () {
      vi.spyOn(api.social.tasteBlends, "list").mockResolvedValue(
        myBlends([
          {
            kind: "pending_received",
            blendId,
            inviter: { id: hostId, displayName: "Camille" },
            expiresAt: "2026-12-05T16:00:00Z",
          },
        ]),
      );
      const acceptSpy = vi.spyOn(api.social.tasteBlends, "accept").mockResolvedValue(undefined);

      const routerLayer = Router.layer({
        root: rootRoute,
        pages: [
          Route.page(blendRoute, (match) =>
            BlendPage({ blendId: match.params.blendId, viewerId: guestId }),
          ),
          Route.page(blendsRoute, () => h.div("Blends Index")),
        ],
      });

      const scene = yield* Scene.make(RouterView(), {
        url: `/blends/${blendId}`,
        layers: [QueryClient.layer, toastsLayer, routerLayer],
      });

      yield* scene.click(role("checkbox", { name: t("blends.consentCheck") }));
      yield* scene.click(role("button", { name: t("blend.decline") }));
      expect(acceptSpy).not.toHaveBeenCalled();
      yield* scene.expectUrl("/blends");
    }),
  ));

test("RoomsPage and BlendsPage render signed-out and empty states", async () => {
  await run(
    Effect.gen(function* () {
      const signedOutRooms = yield* Scene.make(RoomsPage({ viewerId: null }), {
        layers: [QueryClient.layer, toastsLayer],
      });
      yield* signedOutRooms.expect(text(t("social.signedOut"))).toBeVisible;
    }),
  );

  await run(
    Effect.gen(function* () {
      vi.spyOn(api.social.tasteBlends, "list").mockResolvedValue(myBlends([]));
      const emptyBlends = yield* Scene.make(BlendsPage({ viewerId: hostId }), {
        layers: [QueryClient.layer, toastsLayer],
      });
      yield* emptyBlends.expect(text(t("blends.emptyTitle"))).toBeVisible;
    }),
  );
});
