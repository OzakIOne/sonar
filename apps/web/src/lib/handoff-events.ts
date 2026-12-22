import * as Schema from "effect/Schema";

const OfferUpdatedEvent = Schema.Struct({
  type: Schema.Literal("offer.updated"),
  offerId: Schema.String,
  state: Schema.Literals(["offered", "pending", "granted", "expired"]),
  sourcePlayerId: Schema.String,
  destinationPlayerId: Schema.optional(Schema.String),
});

const RemoteCommandEvent = Schema.Struct({
  type: Schema.Literal("remote.command"),
  offerId: Schema.String,
  action: Schema.Literals(["play", "pause", "next", "previous", "seek"]),
  positionMs: Schema.optional(Schema.Number),
});

export type OfferUpdated = typeof OfferUpdatedEvent.Type;

export const decodeOfferUpdated = Schema.decodeUnknownSync(
  Schema.fromJsonString(OfferUpdatedEvent),
);

export const decodeRemoteCommand = Schema.decodeUnknownSync(
  Schema.fromJsonString(RemoteCommandEvent),
);
