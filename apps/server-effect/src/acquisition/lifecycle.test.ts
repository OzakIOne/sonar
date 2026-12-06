import type { AcquisitionStatus } from "@sonar/contract/domain";
import { MachineTest } from "@typeonce/effect-machine/testing";
import { Effect, Exit, Option } from "effect";
import { SqlClient } from "effect/sql";
import { describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { nowIso, uuidv7 } from "../ids.ts";
import * as acquisitions from "../repositories/acquisitions.ts";
import { startJob } from "../repositories/jobs.ts";
import {
  AcquisitionLifecycleMachine,
  InvalidAcquisitionTransitionError,
  isTerminalAcquisitionStatus,
  planAcquisitionTransition,
} from "./lifecycle.ts";

const seedRequest = Effect.gen(function* () {
  yield* runMigrations;
  const sql = yield* SqlClient.SqlClient;
  const userId = uuidv7();
  const now = nowIso();
  yield* sql`
    INSERT INTO users (id, username, display_name, password_hash, role, created_at)
    VALUES (${userId}, 'owner', 'Owner', 'hash', 'owner', ${now})`;
  const jobId = yield* startJob("acquire");
  const requestId = yield* acquisitions.insertRequest({
    userId,
    provider: "local",
    providerId: "prov-1",
    query: "test",
    title: "Track",
    artist: "Artist",
    album: "Album",
    jobId,
  });
  return { requestId };
});

describe("AcquisitionLifecycleMachine (S17-003)", () => {
  test("passes MachineTest.check topology and determinism verification", async () => {
    const report = await Effect.runPromise(MachineTest.check(AcquisitionLifecycleMachine));
    expect(report.ok, MachineTest.formatCheckReport(report)).toBe(true);
  });

  test("allows the full happy path and keeps progress monotonic", async () => {
    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const { requestId } = yield* seedRequest;
        yield* acquisitions.transitionRequest(requestId, { status: "resolving", progress: 0.2 });
        yield* acquisitions.transitionRequest(requestId, { status: "downloading", progress: 0.1 });
        const duringDownload = yield* acquisitions.getRequest(requestId);
        yield* acquisitions.transitionRequest(requestId, { status: "importing", progress: 0.6 });
        yield* acquisitions.transitionRequest(requestId, { status: "done", progress: 1 });
        const finished = yield* acquisitions.getRequest(requestId);
        return { duringDownload, finished };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );

    expect(Option.isSome(result.duringDownload)).toBe(true);
    if (Option.isSome(result.duringDownload)) {
      expect(result.duringDownload.value.status).toBe("downloading");
      expect(result.duringDownload.value.progress).toBe(0.2);
    }
    expect(Option.isSome(result.finished)).toBe(true);
    if (Option.isSome(result.finished)) {
      expect(result.finished.value.status).toBe("done");
      expect(result.finished.value.progress).toBe(1);
    }
  });

  test("rejects illegal transitions such as done -> downloading without modifying the DB row", async () => {
    const outcome = await Effect.runPromise(
      Effect.gen(function* () {
        const { requestId } = yield* seedRequest;
        yield* acquisitions.transitionRequest(requestId, { status: "resolving", progress: 0.1 });
        yield* acquisitions.transitionRequest(requestId, { status: "downloading", progress: 0.3 });
        yield* acquisitions.transitionRequest(requestId, { status: "importing", progress: 0.6 });
        yield* acquisitions.transitionRequest(requestId, { status: "done", progress: 1 });

        const before = yield* acquisitions.getRequest(requestId);
        const exit = yield* Effect.exit(
          acquisitions.transitionRequest(requestId, { status: "downloading", progress: 0.3 }),
        );
        const after = yield* acquisitions.getRequest(requestId);
        return { before, exit, after };
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );

    expect(Exit.isFailure(outcome.exit)).toBe(true);
    if (Exit.isFailure(outcome.exit)) {
      const failure = outcome.exit.cause.reasons.find((reason) => reason._tag === "Fail");
      expect(failure?.error).toBeInstanceOf(InvalidAcquisitionTransitionError);
      if (failure?.error instanceof InvalidAcquisitionTransitionError) {
        expect(failure.error.from).toBe("done");
        expect(failure.error.to).toBe("downloading");
      }
    }
    expect(outcome.after).toEqual(outcome.before);
  });

  test("permits cancellation from every non-terminal state and refuses it from every terminal state", async () => {
    const nonTerminal: ReadonlyArray<AcquisitionStatus> = [
      "queued",
      "resolving",
      "downloading",
      "importing",
    ];
    const terminal: ReadonlyArray<AcquisitionStatus> = ["done", "failed", "canceled"];

    for (const status of nonTerminal) {
      expect(isTerminalAcquisitionStatus(status)).toBe(false);
      const next = await Effect.runPromise(
        planAcquisitionTransition({ from: status, to: "canceled", currentProgress: 0.2 }),
      );
      expect(next.status).toBe("canceled");
    }

    for (const status of terminal) {
      expect(isTerminalAcquisitionStatus(status)).toBe(true);
      const exit = await Effect.runPromise(
        Effect.exit(
          planAcquisitionTransition({ from: status, to: "canceled", currentProgress: 0.5 }),
        ),
      );
      expect(Exit.isFailure(exit)).toBe(true);
    }
  });

  test("retains the SQLite CHECK constraint on acquisition_requests.status as a second barrier", async () => {
    const exit = await Effect.runPromise(
      Effect.gen(function* () {
        const { requestId } = yield* seedRequest;
        const sql = yield* SqlClient.SqlClient;
        return yield* Effect.exit(
          sql`UPDATE acquisition_requests SET status = 'bogus' WHERE id = ${requestId}`,
        );
      }).pipe(Effect.provide(databaseLayer({ filename: ":memory:" }))),
    );
    expect(Exit.isFailure(exit)).toBe(true);
  });
});
