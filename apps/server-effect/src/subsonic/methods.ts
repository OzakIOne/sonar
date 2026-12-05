import { Effect } from "effect";
import type { HttpServerRequest, HttpServerResponse } from "effect/http";
import type { SqlClient } from "effect/sql";
import type { ServerConfigShape } from "../auth/server-config.ts";
import type { UserRow } from "../repositories/users.ts";
import type { SubsonicObject, SubsonicParams } from "./model.ts";

export interface SubsonicMethodContext {
  readonly params: SubsonicParams;
  readonly user: UserRow;
  readonly config: ServerConfigShape;
  readonly request: HttpServerRequest.HttpServerRequest;
}

type SubsonicRequirements = SqlClient.SqlClient;

type SubsonicMethod = (
  context: SubsonicMethodContext,
) => Effect.Effect<
  SubsonicObject | HttpServerResponse.HttpServerResponse,
  unknown,
  SubsonicRequirements
>;

export const OPEN_SUBSONIC_EXTENSIONS = [
  { name: "formPost", versions: [1] },
  { name: "apiKeyAuthentication", versions: [1] },
  { name: "songLyrics", versions: [1] },
];

export const publicSubsonicMethods = {
  getOpenSubsonicExtensions: () =>
    Effect.succeed({ openSubsonicExtensions: OPEN_SUBSONIC_EXTENSIONS }),
};

export const subsonicMethods: Readonly<Record<string, SubsonicMethod>> = {
  ping: () => Effect.succeed({}),
  getLicense: () => Effect.succeed({ license: { valid: true } }),
};
