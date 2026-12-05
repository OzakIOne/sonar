import { expect, test } from "vitest";
import { disconnectPlaybackUser, publishPlaybackEvent, subscribePlaybackEvents } from "./hub.ts";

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
