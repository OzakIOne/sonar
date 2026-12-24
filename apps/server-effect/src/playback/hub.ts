import type { OnlinePlaybackPlayer, PlaybackActivity, PlaybackSseEvent } from "./types.ts";

interface EventSubscriber {
  readonly sessionId: string;
  readonly playerId: string;
  readonly name: string;
  readonly send: (event: PlaybackSseEvent) => void;
  readonly close: () => void;
}

const subscribersByUser = new Map<string, Set<EventSubscriber>>();
const activityByPlayer = new Map<string, PlaybackActivity>();

const IDLE: PlaybackActivity = { trackTitle: null, playing: false };

export const isPlaybackPlayerOnline = (input: {
  readonly userId: string;
  readonly playerId: string;
}): boolean =>
  [...(subscribersByUser.get(input.userId) ?? [])].some(
    (subscriber) => subscriber.playerId === input.playerId,
  );

export const isPlaybackPlayerPlaying = (playerId: string): boolean =>
  activityByPlayer.get(playerId)?.playing ?? false;

export const listOnlinePlaybackPlayers = (input: {
  readonly userId: string;
  readonly exceptPlayerId: string;
}): ReadonlyArray<OnlinePlaybackPlayer> => {
  const players = new Map<string, OnlinePlaybackPlayer>();
  for (const subscriber of subscribersByUser.get(input.userId) ?? []) {
    if (subscriber.playerId === input.exceptPlayerId) continue;
    const activity = activityByPlayer.get(subscriber.playerId) ?? IDLE;
    players.set(subscriber.playerId, {
      playerId: subscriber.playerId,
      name: subscriber.name,
      trackTitle: activity.trackTitle,
      playing: activity.playing,
    });
  }
  return [...players.values()];
};

const announceToPeers = (input: { readonly userId: string; readonly playerId: string }): void => {
  for (const subscriber of subscribersByUser.get(input.userId) ?? []) {
    if (subscriber.playerId !== input.playerId) subscriber.send({ type: "players.updated" });
  }
};

const removeSubscriber = (input: {
  readonly userId: string;
  readonly subscriber: EventSubscriber;
}): void => {
  const bucket = subscribersByUser.get(input.userId);
  if (bucket === undefined || !bucket.delete(input.subscriber)) return;
  if (bucket.size === 0) subscribersByUser.delete(input.userId);
  const player = { userId: input.userId, playerId: input.subscriber.playerId };
  if (isPlaybackPlayerOnline(player)) return;
  activityByPlayer.delete(player.playerId);
  announceToPeers(player);
};

export const setPlaybackActivity = (input: {
  readonly userId: string;
  readonly playerId: string;
  readonly activity: PlaybackActivity;
}): void => {
  if (!isPlaybackPlayerOnline(input)) return;
  activityByPlayer.set(input.playerId, input.activity);
  announceToPeers(input);
};

export const subscribePlaybackEvents = (
  input: EventSubscriber & { readonly userId: string },
): (() => void) => {
  const subscriber: EventSubscriber = {
    sessionId: input.sessionId,
    playerId: input.playerId,
    name: input.name,
    send: input.send,
    close: input.close,
  };
  const wasOnline = isPlaybackPlayerOnline(input);
  const bucket = subscribersByUser.get(input.userId) ?? new Set();
  subscribersByUser.set(input.userId, bucket);
  bucket.add(subscriber);
  if (!wasOnline) announceToPeers(input);
  return () => removeSubscriber({ userId: input.userId, subscriber });
};

const disconnectMatching = (input: {
  readonly userId: string;
  readonly matches: (subscriber: EventSubscriber) => boolean;
}): void => {
  const closing = [...(subscribersByUser.get(input.userId) ?? [])].filter(input.matches);
  for (const subscriber of closing) {
    removeSubscriber({ userId: input.userId, subscriber });
    subscriber.close();
  }
};

export const disconnectPlaybackSession = (sessionId: string): void => {
  for (const userId of subscribersByUser.keys()) {
    disconnectMatching({ userId, matches: (subscriber) => subscriber.sessionId === sessionId });
  }
};

export const disconnectPlaybackUser = (userId: string): void => {
  disconnectMatching({ userId, matches: () => true });
};

export const disconnectOtherPlaybackSessions = (input: {
  readonly userId: string;
  readonly keepSessionId: string | null;
}): void => {
  disconnectMatching({
    userId: input.userId,
    matches: (subscriber) => subscriber.sessionId !== input.keepSessionId,
  });
};

export const publishPlaybackEvent = (input: {
  readonly userId: string;
  readonly event: PlaybackSseEvent;
  readonly targetPlayerIds?: ReadonlySet<string>;
}): void => {
  const bucket = subscribersByUser.get(input.userId);
  if (bucket === undefined) return;
  for (const subscriber of bucket) {
    if (input.targetPlayerIds !== undefined && !input.targetPlayerIds.has(subscriber.playerId)) {
      continue;
    }
    subscriber.send(input.event);
  }
};
