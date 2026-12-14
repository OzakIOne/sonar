import type { PlaybackSseEvent } from "./types.ts";

interface EventSubscriber {
  readonly sessionId: string;
  readonly playerId: string;
  readonly send: (event: PlaybackSseEvent) => void;
  readonly close: () => void;
}

const subscribersByUser = new Map<string, Set<EventSubscriber>>();

export const subscribePlaybackEvents = (
  input: EventSubscriber & { readonly userId: string },
): (() => void) => {
  const entry: EventSubscriber = {
    sessionId: input.sessionId,
    playerId: input.playerId,
    send: input.send,
    close: input.close,
  };
  let bucket = subscribersByUser.get(input.userId);
  if (bucket === undefined) {
    bucket = new Set();
    subscribersByUser.set(input.userId, bucket);
  }
  bucket.add(entry);
  return () => {
    const current = subscribersByUser.get(input.userId);
    if (current === undefined) return;
    current.delete(entry);
    if (current.size === 0) subscribersByUser.delete(input.userId);
  };
};

export const disconnectPlaybackSession = (sessionId: string): void => {
  for (const [userId, bucket] of subscribersByUser) {
    for (const subscriber of bucket) {
      if (subscriber.sessionId !== sessionId) continue;
      bucket.delete(subscriber);
      subscriber.close();
    }
    if (bucket.size === 0) subscribersByUser.delete(userId);
  }
};

export const disconnectPlaybackUser = (userId: string): void => {
  const bucket = subscribersByUser.get(userId);
  if (bucket === undefined) return;
  subscribersByUser.delete(userId);
  for (const subscriber of bucket) subscriber.close();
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

export const disconnectOtherPlaybackSessions = (input: {
  readonly userId: string;
  readonly keepSessionId: string;
}): void => {
  const bucket = subscribersByUser.get(input.userId);
  if (bucket === undefined) return;
  for (const subscriber of bucket) {
    if (subscriber.sessionId === input.keepSessionId) continue;
    bucket.delete(subscriber);
    subscriber.close();
  }
  if (bucket.size === 0) subscribersByUser.delete(input.userId);
};
