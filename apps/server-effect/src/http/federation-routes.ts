import { Effect, Layer, Option, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { ServerConfig } from "../auth/server-config.ts";
import { BackgroundRuntime } from "../background/runtime.ts";
import { listFederationGrants, federationServerId } from "../repositories/federation-grants.ts";
import { getActivePeerView, listActivePeers } from "../repositories/federation-peers.ts";
import { normalizePeerUrl } from "../federation/peer-url.ts";
import {
  addFederationPeerRecord,
  probePeerCatalog,
  removeFederationPeer,
  syncFederationPeer,
} from "../federation/sync.ts";
import { requireOwnerFullRead, requireServerOperator } from "./access-guards.ts";
import { httpError } from "./problem.ts";
import { readJsonOrNull } from "./request.ts";
import { respond } from "./respond.ts";

const PeerCreateRequest = Schema.Struct({
  name: Schema.Trim.check(Schema.isBetweenLength(1, 80)),
  url: Schema.String,
  token: Schema.String.check(Schema.isBetweenLength(1, 256)),
});

const peerPath = HttpRouter.schemaPathParams(Schema.Struct({ peerId: Schema.String }));

const decodePeerCreate = (request: HttpServerRequest.HttpServerRequest) =>
  Effect.gen(function* () {
    const body = yield* Schema.decodeUnknownEffect(PeerCreateRequest, {
      onExcessProperty: "error",
    })(yield* readJsonOrNull(request)).pipe(
      Effect.mapError(() =>
        httpError({ status: 400, code: "invalid_body", detail: "Invalid peer payload" }),
      ),
    );
    return body;
  });

const unreachableError = () =>
  httpError({ status: 422, code: "peer_unreachable", detail: "Peer is unreachable" });

const unauthorizedError = () =>
  httpError({ status: 422, code: "peer_unauthorized", detail: "Peer refused the token" });

const getFederationRoute = HttpRouter.add(
  "GET",
  "/api/v1/federation",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireOwnerFullRead(request, config);
      const serverId = yield* federationServerId();
      const grants = yield* listFederationGrants();
      const peers = yield* listActivePeers();
      return yield* HttpServerResponse.json({ serverId, grants, peers });
    }),
  ),
);

const addFederationPeerRoute = HttpRouter.add(
  "POST",
  "/api/v1/federation/peers",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireServerOperator(request, config);
      const body = yield* decodePeerCreate(request);
      const url = normalizePeerUrl(body.url);
      if (url === null) {
        return yield* Effect.fail(
          httpError({
            status: 422,
            code: "invalid_peer_url",
            detail: "Peer URL is not allowed",
          }),
        );
      }
      const page = yield* probePeerCatalog({ url, token: body.token }).pipe(
        Effect.catchTag("PeerUnauthorizedError", () => Effect.fail(unauthorizedError())),
        Effect.catchTag("PeerUnreachableError", () => Effect.fail(unreachableError())),
        Effect.catchTag("PeerInvalidResponseError", () => Effect.fail(unreachableError())),
      );
      const self = yield* federationServerId();
      if (page.serverId === self) {
        return yield* Effect.fail(
          httpError({ status: 409, code: "peer_is_self", detail: "This server is the peer" }),
        );
      }
      const saved = yield* addFederationPeerRecord({
        name: body.name,
        url,
        token: body.token,
        serverId: page.serverId,
        secret: config.secret,
      });
      if (saved.kind === "exists") {
        return yield* Effect.fail(
          httpError({ status: 409, code: "peer_exists", detail: "Peer is already configured" }),
        );
      }
      const view = yield* getActivePeerView(saved.id);
      const background = yield* BackgroundRuntime;
      yield* background.spawn(syncFederationPeer(saved.id));
      if (Option.isNone(view)) {
        return yield* Effect.fail(
          httpError({ status: 500, code: "internal_error", detail: "Peer was not saved" }),
        );
      }
      return yield* HttpServerResponse.json(view.value, { status: 201 });
    }),
  ),
);

const removeFederationPeerRoute = HttpRouter.add(
  "DELETE",
  "/api/v1/federation/peers/:peerId",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireServerOperator(request, config);
      const path = yield* peerPath;
      const removed = yield* removeFederationPeer(path.peerId);
      if (!removed) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "not_found", detail: "Unknown peer" }),
        );
      }
      return HttpServerResponse.empty({ status: 204 });
    }),
  ),
);

const syncFederationPeerRoute = HttpRouter.add(
  "POST",
  "/api/v1/federation/peers/:peerId/sync",
  respond(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const config = yield* ServerConfig;
      yield* requireServerOperator(request, config);
      const path = yield* peerPath;
      const view = yield* syncFederationPeer(path.peerId);
      if (Option.isNone(view)) {
        return yield* Effect.fail(
          httpError({ status: 404, code: "not_found", detail: "Unknown peer" }),
        );
      }
      return yield* HttpServerResponse.json(view.value);
    }),
  ),
);

export const federationRoutes = Layer.mergeAll(
  getFederationRoute,
  addFederationPeerRoute,
  removeFederationPeerRoute,
  syncFederationPeerRoute,
);
