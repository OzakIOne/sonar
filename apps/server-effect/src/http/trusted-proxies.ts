import { HttpMiddleware } from "effect/http";
import type { IpNetwork } from "effect/net";

export const forwardedClientAddress = (trustedProxies: ReadonlyArray<IpNetwork.IpNetwork>) =>
  HttpMiddleware.xForwardedHeaders({ trustedProxies });
