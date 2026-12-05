import { Effect, Option } from "effect";
import {
  findPeers,
  findUserIdByExactUsername,
  type PeerRow,
} from "../repositories/social-accounts.ts";

export const INVITATION_TTL_MS = 60 * 60 * 1000;

export interface SocialPeer {
  readonly id: string;
  readonly displayName: string;
}

export const timestampAt = (epochMs: number): string =>
  new Date(Math.floor(epochMs / 1000) * 1000).toISOString().replace(".000Z", "Z");

export const isBefore = (timestamp: string, epochMs: number): boolean =>
  Date.parse(timestamp) > epochMs;

const toPeer = (row: PeerRow): SocialPeer => ({
  id: row.id,
  displayName:
    row.display_name === null || row.display_name.length === 0 ? row.username : row.display_name,
});

export const loadPeers = Effect.fn("Social.loadPeers")(function* (userIds: ReadonlyArray<string>) {
  const rows = yield* findPeers([...new Set(userIds)]);
  return new Map(rows.map((row) => [row.id, toPeer(row)]));
});

export const resolveRecipient = Effect.fn("Social.resolveRecipient")(function* (input: {
  readonly senderId: string;
  readonly recipientUsername: string;
}) {
  const found = yield* findUserIdByExactUsername(input.recipientUsername);
  return Option.isSome(found) && found.value !== input.senderId ? found.value : null;
});
