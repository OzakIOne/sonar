import { Effect } from "effect";
import { HttpMiddleware, HttpRouter } from "effect/http";
import type { IpNetwork } from "effect/net";
import { ServerConfig } from "../auth/server-config.ts";

export const forwardedClientAddress = (trustedProxies: ReadonlyArray<IpNetwork.IpNetwork>) =>
  HttpMiddleware.xForwardedHeaders({ trustedProxies });

export const trustedProxiesLayer = HttpRouter.middleware(
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    const resolveClient = forwardedClientAddress(config.trustedProxies);
    return (effect) => resolveClient(effect);
  }),
  { global: true },
);
