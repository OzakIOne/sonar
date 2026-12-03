import { HttpServerResponse } from "effect/http";
import { Effect } from "effect";
import { parseRange } from "./ranges.ts";

const etagMatches = (header: string | undefined, etag: string): boolean => {
  if (header === undefined) return false;
  return header
    .split(",")
    .map((value) => value.trim().replace(/^W\//, ""))
    .some((value) => value === etag || value === "*");
};

export interface ServeFileOptions {
  readonly method: string;
  readonly path: string;
  readonly size: number;
  readonly etag: string;
  readonly contentType: string;
  readonly rangeHeader: string | undefined;
  readonly ifNoneMatch: string | undefined;
  readonly cacheControl?: string;
  readonly disposition?: string;
}

export const serveFile = (options: ServeFileOptions) =>
  Effect.gen(function* () {
    const baseHeaders: Record<string, string> = {
      etag: options.etag,
      "accept-ranges": "bytes",
      "cache-control": options.cacheControl ?? "private, max-age=0, must-revalidate",
    };
    if (options.disposition !== undefined) baseHeaders["content-disposition"] = options.disposition;

    if (etagMatches(options.ifNoneMatch, options.etag)) {
      return HttpServerResponse.empty({ status: 304, headers: baseHeaders });
    }

    const range = parseRange(options.rangeHeader, options.size);
    switch (range.kind) {
      case "unsatisfiable":
        return HttpServerResponse.empty({
          status: 416,
          headers: { ...baseHeaders, "content-range": `bytes */${options.size}` },
        });
      case "partial": {
        const length = range.end - range.start + 1;
        const headers = {
          ...baseHeaders,
          "content-range": `bytes ${range.start}-${range.end}/${options.size}`,
          "content-length": String(length),
        };
        if (options.method === "HEAD") {
          return HttpServerResponse.empty({
            status: 206,
            headers: { ...headers, "content-type": options.contentType },
          });
        }
        const partialResponse = yield* HttpServerResponse.file(options.path, {
          offset: range.start,
          bytesToRead: length,
          contentType: options.contentType,
          status: 206,
          headers,
        });
        return HttpServerResponse.setHeader(partialResponse, "etag", options.etag);
      }
      case "full": {
        const fullHeaders = { ...baseHeaders, "content-length": String(options.size) };
        if (options.method === "HEAD") {
          return HttpServerResponse.empty({
            status: 200,
            headers: { ...fullHeaders, "content-type": options.contentType },
          });
        }
        const fullResponse = yield* HttpServerResponse.file(options.path, {
          offset: 0,
          bytesToRead: options.size,
          contentType: options.contentType,
          headers: fullHeaders,
        });
        return HttpServerResponse.setHeader(fullResponse, "etag", options.etag);
      }
      default: {
        const _exhaustive: never = range;
        return _exhaustive;
      }
    }
  });
