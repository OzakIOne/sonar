import { NodeRuntime } from "@effect/platform-node";
import { Cause, Effect } from "effect";

const reportFailure = <E>(cause: Cause.Cause<E>) =>
  Effect.sync(() => {
    process.stderr.write(`${String(Cause.squash(cause))}\n`);
    process.exitCode = 1;
  });

export const runCli = <A, E>(program: Effect.Effect<A, E>): void => {
  NodeRuntime.runMain(program.pipe(Effect.catchCause(reportFailure)), {
    disableErrorReporting: true,
  });
};
