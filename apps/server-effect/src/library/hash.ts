import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { Effect } from "effect";

export class HashError extends Error {}

export const hashFile = (path: string): Effect.Effect<string, HashError> =>
  Effect.tryPromise({
    try: () =>
      new Promise<string>((resolve, reject) => {
        const hash = createHash("sha256");
        const stream = createReadStream(path);
        stream.on("error", (error) => reject(new HashError(error.message)));
        stream.on("data", (chunk) => hash.update(chunk));
        stream.on("end", () => resolve(hash.digest("hex")));
      }),
    catch: (cause) => new HashError(cause instanceof Error ? cause.message : "hash failed"),
  });
