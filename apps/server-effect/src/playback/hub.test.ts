import { expect, test } from "vitest";
import {
  disconnectOtherPlaybackSessions,
  disconnectPlaybackUser,
  publishPlaybackEvent,
  subscribePlaybackEvents,
} from "./hub.ts";

test("disconnecting an account closes only its playback event streams", () => {
  const closed: Array<string> = [];
  const received: Array<string> = [];
  subscribePlaybackEvents({
    userId: "member",
    sessionId: "member-session",
    playerId: "member-player",
    send: () => received.push("member"),
    close: () => closed.push("member"),
  });
  const unsubscribeOwner = subscribePlaybackEvents({
    userId: "owner",
    sessionId: "owner-session",
    playerId: "owner-player",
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
