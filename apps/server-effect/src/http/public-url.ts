import { Option } from "effect";
import { HttpServerRequest } from "effect/http";
import type { ServerConfigShape } from "../auth/server-config.ts";

export const publicUrlOf = (input: {
  readonly request: HttpServerRequest.HttpServerRequest;
  readonly config: Pick<ServerConfigShape, "publicOrigin">;
  readonly path: string;
}): string => {
  if (input.config.publicOrigin !== undefined) return `${input.config.publicOrigin}${input.path}`;
  if (input.request.headers["host"] === undefined) return input.path;
  return Option.match(HttpServerRequest.toURL(input.request), {
    onNone: () => input.path,
    onSome: (url) => `${url.origin}${input.path}`,
  });
};
