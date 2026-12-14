import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { Effect, Schema } from "effect";

export class HashError extends Schema.TaggedError<HashError, { readonly brand: unique symbol }>()(
  "HashError",
  {
    message: Schema.String,
  },
) {}

const HASH_STREAM_HIGH_WATER_MARK = 512 * 1024;

export const hashBuffer = (buffer: Uint8Array): string =>
  createHash("sha256").update(buffer).digest("hex");

export const hashFile = (path: string): Effect.Effect<string, HashError> =>
  Effect.tryPromise({
    try: () =>
      new Promise<string>((resolve, reject) => {
        const hash = createHash("sha256");
        const stream = createReadStream(path, { highWaterMark: HASH_STREAM_HIGH_WATER_MARK });
        stream.on("error", (error) => reject(new HashError({ message: error.message })));
        stream.on("data", (chunk) => hash.update(chunk));
        stream.on("end", () => resolve(hash.digest("hex")));
      }),
    catch: (cause) =>
      cause instanceof HashError
        ? cause
        : new HashError({ message: cause instanceof Error ? cause.message : "hash failed" }),
  });
