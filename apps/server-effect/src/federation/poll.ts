import { Duration, Effect, Layer } from "effect";
import { BackgroundRuntime } from "../background/runtime.ts";
import { nowIso } from "../ids.ts";
import {
  listActivePeerIds,
  recomputeFederationAvailability,
  resetPeersAtStartup,
} from "../repositories/federation-peers.ts";
import { resetPeerFailureCounts, syncFederationPeerIfIdle } from "./sync.ts";

const POLL_INTERVAL = Duration.seconds(30);

export const startPollRound = Effect.gen(function* () {
  const peerIds = yield* listActivePeerIds();
  yield* Effect.forEach(
    peerIds,
    (peerId) =>
      syncFederationPeerIfIdle(peerId).pipe(
        Effect.catchCause((cause) => Effect.logError("federation.peer_check_failed", cause)),
        Effect.forkChild,
      ),
    { discard: true },
  );
});

const initialize = Effect.gen(function* () {
  resetPeerFailureCounts();
  yield* resetPeersAtStartup(nowIso());
  yield* recomputeFederationAvailability();
});

export const federationPollingLoop = Effect.gen(function* () {
  yield* initialize.pipe(
    Effect.catchCause((cause) => Effect.logError("federation.startup_failed", cause)),
  );
  return yield* Effect.forever(
    startPollRound.pipe(
      Effect.catchCause((cause) => Effect.logError("federation.poll_failed", cause)),
      Effect.andThen(Effect.sleep(POLL_INTERVAL)),
    ),
  );
});

export const federationPollingLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const background = yield* BackgroundRuntime;
    yield* background.spawn(federationPollingLoop);
  }),
);
