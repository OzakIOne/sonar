import { expect, test } from "vitest";
import {
  disconnectOtherPlaybackSessions,
  disconnectPlaybackUser,
  listOnlinePlaybackPlayers,
  publishPlaybackEvent,
  setPlaybackActivity,
  subscribePlaybackEvents,
} from "./hub.ts";

test("disconnecting an account closes only its playback event streams", () => {
  const closed: Array<string> = [];
  const received: Array<string> = [];
  subscribePlaybackEvents({
    userId: "member",
    sessionId: "member-session",
    playerId: "member-player",
    name: "Member",
    send: () => received.push("member"),
    close: () => closed.push("member"),
  });
  const unsubscribeOwner = subscribePlaybackEvents({
    userId: "owner",
    sessionId: "owner-session",
    playerId: "owner-player",
    name: "Owner",
    send: () => received.push("owner"),
    close: () => closed.push("owner"),
  });

  disconnectPlaybackUser("member");
  disconnectPlaybackUser("unknown");
  const event = {
    type: "offer.updated",
    offerId: "offer",
    state: "offered",
    sourcePlayerId: "player",
  } satisfies Parameters<typeof publishPlaybackEvent>[0]["event"];
  publishPlaybackEvent({ userId: "member", event });
  publishPlaybackEvent({ userId: "owner", event });

  expect(closed).toEqual(["member"]);
  expect(received).toEqual(["owner"]);
  unsubscribeOwner();
});

test("a password change closes the other sessions of the account and keeps the current one", () => {
  const closed: Array<string> = [];
  const subscribe = (input: { readonly userId: string; readonly sessionId: string }) =>
    subscribePlaybackEvents({
      userId: input.userId,
      sessionId: input.sessionId,
      playerId: `${input.sessionId}-player`,
      name: input.sessionId,
      send: () => undefined,
      close: () => closed.push(`${input.userId}/${input.sessionId}`),
    });
  const unsubscribeCurrent = subscribe({ userId: "lea", sessionId: "current" });
  subscribe({ userId: "lea", sessionId: "stolen" });
  const unsubscribeOwner = subscribe({ userId: "owner", sessionId: "owner-session" });
  disconnectOtherPlaybackSessions({ userId: "lea", keepSessionId: "current" });
  expect(closed).toEqual(["lea/stolen"]);
  unsubscribeCurrent();
  unsubscribeOwner();
});

test("a player stays online until its last stream closes, and only its peers hear about it", () => {
  const heard: Array<string> = [];
  const subscribe = (playerId: string) =>
    subscribePlaybackEvents({
      userId: "nina",
      sessionId: `${playerId}-session`,
      playerId,
      name: playerId,
      send: (event) => heard.push(`${playerId}:${event.type}`),
      close: () => undefined,
    });
  const onlineBesidesPhone = () =>
    listOnlinePlaybackPlayers({ userId: "nina", exceptPlayerId: "phone" });

  const closePhone = subscribe("phone");
  const closeStaleLaptop = subscribe("laptop");
  const closeLaptop = subscribe("laptop");
  setPlaybackActivity({
    userId: "nina",
    playerId: "laptop",
    activity: { trackTitle: "Dael", playing: true },
  });
  expect(onlineBesidesPhone()).toEqual([
    { playerId: "laptop", name: "laptop", trackTitle: "Dael", playing: true },
  ]);
  expect(listOnlinePlaybackPlayers({ userId: "someone-else", exceptPlayerId: "phone" })).toEqual(
    [],
  );

  closeStaleLaptop();
  expect(onlineBesidesPhone()).toHaveLength(1);
  closeLaptop();
  closeLaptop();
  expect(onlineBesidesPhone()).toEqual([]);
  expect(heard).toEqual([
    "phone:players.updated",
    "phone:players.updated",
    "phone:players.updated",
  ]);
  closePhone();
});
