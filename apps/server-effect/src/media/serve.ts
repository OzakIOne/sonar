import { FileSystem } from "effect";
import { HttpServerResponse } from "effect/http";
import { Effect } from "effect";
import { parseRange } from "./ranges.ts";

const STREAM_CHUNK_SIZE = 256 * 1024;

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
    const fs = yield* FileSystem.FileSystem;
    const baseHeaders: Record<string, string> = {
      etag: options.etag,
      "accept-ranges": "bytes",
      "cache-control": options.cacheControl ?? "private, max-age=0, must-revalidate",
      "x-content-type-options": "nosniff",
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
        return HttpServerResponse.stream(
          fs.stream(options.path, {
            offset: range.start,
            bytesToRead: length,
            chunkSize: STREAM_CHUNK_SIZE,
          }),
          {
            status: 206,
            contentType: options.contentType,
            contentLength: length,
            headers,
          },
        );
      }
      case "full": {
        const fullHeaders = { ...baseHeaders, "content-length": String(options.size) };
        if (options.method === "HEAD") {
          return HttpServerResponse.empty({
            status: 200,
            headers: { ...fullHeaders, "content-type": options.contentType },
          });
        }
        return HttpServerResponse.stream(
          fs.stream(options.path, {
            offset: 0,
            bytesToRead: options.size,
            chunkSize: STREAM_CHUNK_SIZE,
          }),
          {
            status: 200,
            contentType: options.contentType,
            contentLength: options.size,
            headers: fullHeaders,
          },
        );
      }
      default: {
        const _exhaustive: never = range;
        return _exhaustive;
      }
    }
  });
