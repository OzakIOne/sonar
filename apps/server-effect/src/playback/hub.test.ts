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
  subscribePlaybackEvents(
    "member",
    "member-session",
    "member-player",
    () => received.push("member"),
    () => closed.push("member"),
  );
  const unsubscribeOwner = subscribePlaybackEvents(
    "owner",
    "owner-session",
    "owner-player",
    () => received.push("owner"),
    () => closed.push("owner"),
  );

  disconnectPlaybackUser("member");
  disconnectPlaybackUser("unknown");
  const event = {
    type: "offer.updated",
    offerId: "offer",
    state: "offered",
    sourcePlayerId: "player",
  } satisfies Parameters<typeof publishPlaybackEvent>[1];
  publishPlaybackEvent("member", event);
  publishPlaybackEvent("owner", event);

  expect(closed).toEqual(["member"]);
  expect(received).toEqual(["owner"]);
  unsubscribeOwner();
});

test("a password change closes the other sessions of the account and keeps the current one", () => {
  const closed: Array<string> = [];
  const subscribe = (input: { readonly userId: string; readonly sessionId: string }) =>
    subscribePlaybackEvents(
      input.userId,
      input.sessionId,
      `${input.sessionId}-player`,
      () => undefined,
      () => closed.push(`${input.userId}/${input.sessionId}`),
    );
  const unsubscribeCurrent = subscribe({ userId: "lea", sessionId: "current" });
  subscribe({ userId: "lea", sessionId: "stolen" });
  const unsubscribeOwner = subscribe({ userId: "owner", sessionId: "owner-session" });
  disconnectOtherPlaybackSessions({ userId: "lea", keepSessionId: "current" });
  expect(closed).toEqual(["lea/stolen"]);
  unsubscribeCurrent();
  unsubscribeOwner();
});
