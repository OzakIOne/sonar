import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { component } from "sigil/render";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { ui } from "./page-kit.ts";
import { fetchFailure } from "./queries.ts";

const t = createTranslator("fr");

export interface ShareButtonProps {
  readonly kind: "track" | "album" | "playlist";
  readonly targetId: string;
  readonly label?: string | undefined;
}

const ShareState = State({
  Idle: {},
  Sharing: {},
});

const ShareEvent = Event({
  Share: {},
  $Done: {},
});

export const ShareButton = component((props: ShareButtonProps) =>
  Effect.gen(function* () {
    const machine = Machine.make({
      name: "share-button",
      state: ShareState,
      event: ShareEvent,
      initial: () => ShareState.Idle,
    })
      .on(ShareState.Idle, ShareEvent.Share, () => ShareState.Sharing)
      .task(ShareState.Sharing, () =>
        fetchFailure(() =>
          api.library.shares.create({ targetType: props.kind, targetId: props.targetId }),
        ).pipe(
          Effect.matchEffect({
            onSuccess: (link) => {
              const origin = globalThis.window?.location?.origin ?? "";
              const fullUrl = `${origin}${link.path}`;
              const clipboard = globalThis.navigator?.clipboard;
              if (clipboard !== undefined) {
                void clipboard.writeText(fullUrl).catch(() => undefined);
              }
              return showToast({
                message: t("track.toast.shared", { url: fullUrl }),
                tone: "success",
              }).pipe(Effect.as(ShareEvent.$Done));
            },
            onFailure: () =>
              showToast({
                message: t("track.toast.shareFailed"),
                tone: "danger",
              }).pipe(Effect.as(ShareEvent.$Done)),
          }),
        ),
      )
      .on(ShareState.Sharing, ShareEvent.$Done, () => ShareState.Idle);

    const handle = yield* useMachine(machine);

    return h.button(
      {
        type: "button",
        class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
        disabled: () => handle.matches("Sharing"),
        onClick: () => handle.send.Share(),
      },
      props.label ?? t("track.menu.share"),
    );
  }),
);
