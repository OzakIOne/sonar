import { Effect } from "effect";
import type { ServerConfigShape } from "../auth/server-config.ts";
import { normalizePeerUrl } from "../federation/peer-url.ts";
import { httpError } from "../http/problem.ts";
import type { ScrobblerHost, ScrobblerInfo } from "../plugins/scrobbler-host.ts";
import type { PluginScrobblerField } from "../plugins/types.ts";
import {
  listOwnerAddresses,
  listScrobbleConnections,
  ownerAddress,
  removeScrobbleConnection,
  saveScrobbleConnection,
  type ScrobbleConnection,
} from "../repositories/scrobble-connections.ts";
import { encryptSecret } from "./crypto.ts";

export interface ScrobblerView {
  readonly pluginId: string;
  readonly scrobblerId: string;
  readonly name: string;
  readonly description: string;
  readonly fields: ReadonlyArray<PluginScrobblerField>;
  readonly selfHosted: boolean;
  readonly address: string | null;
  readonly available: boolean;
  readonly connected: boolean;
  readonly username: string | null;
  readonly pendingScrobbles: number;
  readonly lastError: string | null;
}

export interface ScrobblerCredentialsInput {
  readonly address?: string | undefined;
  readonly username?: string | undefined;
  readonly password?: string | undefined;
  readonly token?: string | undefined;
}

const installedView = (input: {
  readonly info: ScrobblerInfo;
  readonly connection: ScrobbleConnection | undefined;
  readonly sharedAddress: string | null;
}): ScrobblerView => ({
  pluginId: input.info.pluginId,
  scrobblerId: input.info.scrobblerId,
  name: input.info.name,
  description: input.info.description,
  fields: input.info.fields,
  selfHosted: input.info.selfHosted,
  address: input.connection?.address ?? input.sharedAddress,
  available: true,
  connected: input.connection !== undefined,
  username: input.connection?.username ?? null,
  pendingScrobbles: input.connection?.pendingScrobbles ?? 0,
  lastError: input.connection?.lastError ?? null,
});

const missingView = (connection: ScrobbleConnection): ScrobblerView => {
  const [pluginId = "", scrobblerId = ""] = connection.service.split("/");
  return {
    pluginId,
    scrobblerId,
    name: scrobblerId,
    description: "",
    fields: [],
    selfHosted: connection.address !== null,
    address: connection.address,
    available: false,
    connected: true,
    username: connection.username,
    pendingScrobbles: connection.pendingScrobbles,
    lastError: connection.lastError,
  };
};

export const listScrobblers = Effect.fn("Scrobble.listScrobblers")(function* (input: {
  readonly userId: string;
  readonly scrobblers: ScrobblerHost;
}) {
  const connections = yield* listScrobbleConnections(input.userId);
  const addresses = yield* listOwnerAddresses();
  const byService = new Map(connections.map((entry) => [entry.service, entry]));
  const installed = input.scrobblers.list();
  const known = new Set(installed.map((info) => info.service));
  return [
    ...installed.map((info) =>
      installedView({
        info,
        connection: byService.get(info.service),
        sharedAddress: addresses.get(info.service) ?? null,
      }),
    ),
    ...connections.filter((entry) => !known.has(entry.service)).map(missingView),
  ];
});

const unknownScrobbler = () =>
  httpError({ status: 404, code: "not_found", detail: "Unknown scrobbler" });

const resolveAddress = Effect.fn("Scrobble.resolveAddress")(function* (input: {
  readonly userId: string;
  readonly info: ScrobblerInfo;
  readonly isOwner: boolean;
  readonly requested: string | undefined;
}) {
  if (!input.info.selfHosted) {
    if (input.requested === undefined) return null;
    return yield* Effect.fail(
      httpError({ status: 422, code: "invalid_body", detail: "This service has a fixed address" }),
    );
  }
  if (input.requested === undefined) {
    const shared = yield* ownerAddress(input.info.service);
    if (shared !== null) return shared;
    const own = (yield* listScrobbleConnections(input.userId)).find(
      (entry) => entry.service === input.info.service,
    );
    if (own !== undefined && own.address !== null) return own.address;
    return yield* Effect.fail(
      httpError({
        status: 422,
        code: "scrobbler_address_required",
        detail: "The server owner must set the address of this service",
      }),
    );
  }
  if (!input.isOwner) {
    return yield* Effect.fail(
      httpError({
        status: 403,
        code: "address_owner_only",
        detail: "Only the server owner can set the address",
      }),
    );
  }
  const address = normalizePeerUrl(input.requested);
  if (address === null) {
    return yield* Effect.fail(
      httpError({ status: 422, code: "invalid_address", detail: "Address is not allowed" }),
    );
  }
  return address;
});

const ALL_CREDENTIAL_FIELDS: ReadonlyArray<PluginScrobblerField> = [
  "username",
  "password",
  "token",
];

export const connectScrobbler = Effect.fn("Scrobble.connectScrobbler")(function* (input: {
  readonly userId: string;
  readonly isOwner: boolean;
  readonly service: string;
  readonly body: ScrobblerCredentialsInput;
  readonly config: ServerConfigShape;
  readonly scrobblers: ScrobblerHost;
}) {
  const info = input.scrobblers.list().find((entry) => entry.service === input.service);
  if (info === undefined) return yield* Effect.fail(unknownScrobbler());
  for (const field of ALL_CREDENTIAL_FIELDS) {
    if (input.body[field] !== undefined && !info.fields.includes(field)) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_body", detail: `Unexpected field: ${field}` }),
      );
    }
  }
  const fields: Partial<Record<PluginScrobblerField, string>> = {};
  for (const field of info.fields) {
    const value = input.body[field];
    if (value === undefined || value.trim().length === 0) {
      return yield* Effect.fail(
        httpError({ status: 422, code: "invalid_body", detail: `Missing field: ${field}` }),
      );
    }
    fields[field] = field === "password" ? value : value.trim();
  }
  const address = yield* resolveAddress({
    userId: input.userId,
    info,
    isOwner: input.isOwner,
    requested: input.body.address,
  });
  const result = yield* input.scrobblers
    .connect({ service: info.service, fields, address, version: input.config.version })
    .pipe(
      Effect.mapError(() =>
        httpError({
          status: 422,
          code: "scrobbler_unreachable",
          detail: "The service did not answer as expected",
        }),
      ),
    );
  if (result.status === "refused") {
    return yield* Effect.fail(
      httpError({
        status: 422,
        code: "scrobbler_refused",
        detail: "The service refused these credentials",
      }),
    );
  }
  yield* saveScrobbleConnection({
    userId: input.userId,
    service: info.service,
    credentialsEnc: encryptSecret(input.config.secret, JSON.stringify(result.credentials)),
    username: result.username,
    address,
  });
  const connection = (yield* listScrobbleConnections(input.userId)).find(
    (entry) => entry.service === info.service,
  );
  return installedView({ info, connection, sharedAddress: address });
});

export const disconnectScrobbler = Effect.fn("Scrobble.disconnectScrobbler")(function* (input: {
  readonly userId: string;
  readonly service: string;
}) {
  const removed = yield* removeScrobbleConnection(input);
  if (!removed) return yield* Effect.fail(unknownScrobbler());
});
