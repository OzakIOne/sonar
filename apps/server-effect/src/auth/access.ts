import * as Policy from "@slayers/policy";
import { Effect, Schema } from "effect";

export const UserActorSchema = Schema.Struct({
  kind: Schema.Literal("user"),
  userId: Schema.String,
  username: Schema.String,
  role: Schema.Literals(["owner", "member"]),
  csrfVerified: Schema.Boolean,
});

export const ApiTokenActorSchema = Schema.Struct({
  kind: Schema.Literal("api-token"),
});

export const FederationActorSchema = Schema.Struct({
  kind: Schema.Literal("federation"),
  grantValid: Schema.Boolean,
});

export const AnonymousActorSchema = Schema.Struct({
  kind: Schema.Literal("anonymous"),
});

export const SonarActorSchema = Schema.Union([
  UserActorSchema,
  ApiTokenActorSchema,
  FederationActorSchema,
  AnonymousActorSchema,
]);

export type SonarActor = typeof SonarActorSchema.Type;
export type SonarRole = "user" | "owner" | "member" | "csrf" | "api-token" | "federation";

const rolesOfActor = (actor: SonarActor): ReadonlyArray<SonarRole> => {
  switch (actor.kind) {
    case "user":
      return actor.csrfVerified ? ["user", actor.role, "csrf"] : ["user", actor.role];
    case "api-token":
      return ["owner", "api-token", "csrf"];
    case "federation":
      return actor.grantValid ? ["federation"] : [];
    case "anonymous":
      return [];
  }
};

export const Access = Policy.make({
  actor: SonarActorSchema,
  key: "sonar/Access",
  roles: rolesOfActor,
});

export { Required as PolicyRequired, Forbidden as PolicyForbidden } from "@slayers/policy";

export const SonarPolicy = {
  authenticatedUser: Access.policy("user.authenticated", Access.currentActor.hasRole("user")),
  ownerRead: Access.policy("owner.read", Access.currentActor.hasRole("owner")),
  csrfVerified: Access.policy("session.csrf", Access.currentActor.hasRole("csrf")),
  userMutation: Access.policy(
    "user.mutation",
    Effect.all([Access.currentActor.hasRole("user"), Access.currentActor.hasRole("csrf")]).pipe(
      Effect.map(([isUser, hasCsrf]) => isUser && hasCsrf),
    ),
  ),
  ownerSession: Access.policy(
    "owner.session",
    Effect.all([
      Access.currentActor.hasRole("user"),
      Access.currentActor.hasRole("owner"),
      Access.currentActor.hasRole("csrf"),
    ]).pipe(Effect.map(([isUser, isOwner, hasCsrf]) => isUser && isOwner && hasCsrf)),
  ),
  ownerMutation: Access.policy(
    "owner.mutation",
    Effect.all([Access.currentActor.hasRole("owner"), Access.currentActor.hasRole("csrf")]).pipe(
      Effect.map(([isOwner, hasCsrf]) => isOwner && hasCsrf),
    ),
  ),
  federationRead: Access.policy("federation.read", Access.currentActor.hasRole("federation")),
  ownAccount: (targetUserId: string) =>
    Access.policy(
      "account.own",
      Access.currentActor.pipe(
        Effect.map((actor) => actor.kind === "user" && actor.userId === targetUserId),
      ),
    ),
};
