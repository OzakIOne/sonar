import type { HttpServerRequest } from "effect/http";

export const bearerToken = (request: HttpServerRequest.HttpServerRequest): string | undefined => {
  const header = request.headers["authorization"];
  if (header === undefined) return undefined;
  const separator = header.indexOf(" ");
  if (separator < 1) return undefined;
  if (header.slice(0, separator).toLowerCase() !== "bearer") return undefined;
  const token = header.slice(separator + 1);
  return token.length === 0 ? undefined : token;
};
