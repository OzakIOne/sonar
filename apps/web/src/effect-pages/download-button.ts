import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { css } from "../design.ts";
import { compactTrack, type PlayableTrack } from "../lib/compact-track.ts";
import { offline, OfflineTrack, toOfflineError, type OfflineError } from "../lib/offline.ts";

const t = createTranslator("fr");

export const toggleOffline = (options: {
  readonly track: typeof OfflineTrack.Type;
  readonly remove: boolean;
}): Effect.Effect<void, OfflineError> =>
  Effect.tryPromise({
    try: () =>
      options.remove ? offline.remove(options.track.id) : offline.download(options.track),
    catch: toOfflineError,
  });

export interface DownloadButtonProps {
  readonly track: PlayableTrack;
}

const DownloadState = State({
  Idle: { failed: Schema.Boolean },
  Running: {},
});

const DownloadEvent = Event({
  Toggle: {},
  $Completed: {},
  $Failed: {},
});

const styles = {
  btn: css.class({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "controlSm",
    height: "controlSm",
    padding: "0",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    backgroundColor: "transparent",
    color: "fgMuted",
    fontSize: "sm",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2", color: "fg" },
    _disabled: { opacity: 0.5, cursor: "not-allowed" },
  }),
};

export const DownloadButton = component((props: DownloadButtonProps) =>
  Effect.gen(function* () {
    const entries = yield* fromStream(offline.entries(), offline.list());
    const downloaded = computed(() => entries().some((entry) => entry.trackId === props.track.id));

    const machine = Machine.make({
      name: "download-button",
      state: DownloadState,
      event: DownloadEvent,
      initial: () => DownloadState.Idle({ failed: false }),
    })
      .on(DownloadState.Idle, DownloadEvent.Toggle, () => DownloadState.Running)
      .task(DownloadState.Running, () =>
        toggleOffline({ track: compactTrack(props.track), remove: downloaded() }).pipe(
          Effect.match({
            onSuccess: () => DownloadEvent.$Completed,
            onFailure: () => DownloadEvent.$Failed,
          }),
        ),
      )
      .on(DownloadState.Running, DownloadEvent.$Completed, () =>
        DownloadState.Idle({ failed: false }),
      )
      .on(DownloadState.Running, DownloadEvent.$Failed, () => DownloadState.Idle({ failed: true }));

    const handle = yield* useMachine(machine);
    const failed = handle.select((state) => state._tag === "Idle" && state.failed);
    const running = () => handle.matches("Running");

    return h.button(
      {
        type: "button",
        class: `download ${styles.btn}`,
        "aria-label": () => t(downloaded() ? "track.menu.removeOffline" : "track.menu.keepOffline"),
        title: () => (failed() ? t("track.toast.offlineFailed") : undefined),
        disabled: running,
        onClick: () => handle.send.Toggle(),
      },
      () => (failed() ? "!" : downloaded() ? "✓" : "⤓"),
    );
  }),
);
