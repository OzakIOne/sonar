import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import type { PluginContext } from "../../../packages/contract/src/plugin.ts";
import { failure, scanWhenDownloaded, type DownloadOutcome } from "./download-outcome.ts";

const done: DownloadOutcome = { url: "u", status: "done", files: ["a.flac"], error: null };

const recordingContext = (requestLibraryScan: () => Promise<void>) => {
  const logs: Array<string> = [];
  const context: PluginContext = {
    storage: { read: async () => null, write: async () => undefined },
    log: (message) => logs.push(message),
    userId: "test",
    username: "test",
    role: "owner",
    requestLibraryScan,
    inboxDir: "/srv/sonar/inbox",
  };
  return { context, logs };
};

describe("scanWhenDownloaded", () => {
  it("requests one scan when a download is done", async () => {
    let scans = 0;
    const { context } = recordingContext(async () => {
      scans += 1;
    });
    await Effect.runPromise(
      scanWhenDownloaded({ context, outcomes: [done, failure("v", "nope"), done] }),
    );
    expect(scans).toBe(1);
  });

  it("requests nothing when every download failed or was skipped", async () => {
    let scans = 0;
    const { context } = recordingContext(async () => {
      scans += 1;
    });
    const skipped: DownloadOutcome = { ...done, status: "skipped" };
    await Effect.runPromise(
      scanWhenDownloaded({ context, outcomes: [failure("v", "nope"), skipped] }),
    );
    expect(scans).toBe(0);
  });

  it("logs a refused scan request instead of failing the download", async () => {
    const { context, logs } = recordingContext(async () => {
      throw new Error("server busy");
    });
    await Effect.runPromise(scanWhenDownloaded({ context, outcomes: [done] }));
    expect(logs).toEqual(["Library scan request failed: server busy"]);
  });
});
