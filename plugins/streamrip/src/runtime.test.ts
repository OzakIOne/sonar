import { describe, expect, it } from "vitest";
import { Effect, Schema } from "effect";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DownloadDb } from "./database.ts";
import { withRuntime } from "./runtime.ts";
import { defaultConfig, type StreamripConfig } from "./types.ts";

class Boom extends Schema.TaggedError<Boom, { readonly brand: unique symbol }>()("Test/Boom", {
  message: Schema.String,
}) {}

const configFor = (folder: string): StreamripConfig => ({
  ...defaultConfig(folder),
  database: { downloadsEnabled: false, failedDownloadsEnabled: false, path: "" },
});

const withFolder = async <A>(body: (folder: string) => Promise<A>): Promise<A> => {
  const folder = await mkdtemp(join(tmpdir(), "streamrip-runtime-"));
  try {
    return await body(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
};

describe("streamrip runtime", () => {
  it("runs one program and releases its scope before the promise resolves", async () => {
    await withFolder(async (folder) => {
      const events: string[] = [];
      const program = Effect.gen(function* () {
        yield* Effect.acquireRelease(
          Effect.sync(() => "handle"),
          () =>
            Effect.sync(() => {
              events.push("release");
            }),
        );
        const db = yield* DownloadDb;
        const failed = yield* db.listFailed;
        events.push("body");
        return failed;
      });

      const failed = await Effect.runPromise(
        withRuntime({ config: configFor(folder), dbPath: join(folder, "downloads.db"), program }),
      );

      expect(failed).toEqual([]);
      expect(events).toEqual(["body", "release"]);
    });
  });

  it("releases the scope and keeps the program's error when it fails", async () => {
    await withFolder(async (folder) => {
      const events: string[] = [];
      const program = Effect.gen(function* () {
        yield* Effect.acquireRelease(Effect.succeed("handle"), () =>
          Effect.sync(() => {
            events.push("release");
          }),
        );
        return yield* Effect.fail(new Boom({ message: "body failed" }));
      });

      await expect(
        Effect.runPromise(
          withRuntime({ config: configFor(folder), dbPath: join(folder, "downloads.db"), program }),
        ),
      ).rejects.toMatchObject({ message: "body failed" });
      expect(events).toEqual(["release"]);
    });
  });

  it("reports a runtime that cannot build its services instead of throwing", async () => {
    await withFolder(async (folder) => {
      const error = await Effect.runPromise(
        Effect.flip(
          withRuntime({
            config: {
              ...defaultConfig(folder),
              database: { downloadsEnabled: true, failedDownloadsEnabled: true, path: "" },
            },
            dbPath: join(folder, "missing\u0000dir", "downloads.db"),
            program: Effect.succeed("unreachable"),
          }),
        ),
      );

      expect(error).toMatchObject({ _tag: "streamrip/RuntimeFailure" });
    });
  });
});
