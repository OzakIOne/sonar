import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Predicate, type Stream } from "effect";
import { h } from "sigil/dom";
import { For, component } from "sigil/render";
import { fromStream, type Accessor } from "sigil/signal";
import { css } from "../design.ts";
import {
  claimOffer,
  exitRemoteMode,
  handoff,
  publishOffer,
  refreshOffers,
  sendRemoteCommand,
  type HandoffState,
} from "../lib/handoff.ts";
import { SvgIcon, ui } from "./page-kit.ts";

const t = createTranslator("fr");

const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

const styles = {
  panel: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderRadius: "md",
    padding: "4",
    boxShadow: "pop",
  }),
  head: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    fontWeight: "semibold",
    fontSize: "sm",
  }),
  close: css.class({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: "controlSm",
    height: "controlSm",
    borderRadius: "sm",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fgMuted",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2", color: "fg" },
  }),
  summary: css.class({
    margin: "0",
    fontSize: "xs",
    color: "fgMuted",
  }),
  notice: css.class({
    margin: "0",
    fontSize: "xs",
    color: "accent",
  }),
  error: css.class({
    margin: "0",
    fontSize: "xs",
    color: "danger",
  }),
  remote: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  remoteTitle: css.class({
    margin: "0",
    fontSize: "sm",
    fontWeight: "semibold",
  }),
  remoteHint: css.class({
    margin: "0",
    fontSize: "xs",
    color: "fgMuted",
  }),
  controls: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  list: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    paddingBlock: "1.5",
  }),
  source: css.class({
    fontSize: "sm",
    color: "fg",
  }),
  empty: css.class({
    margin: "0",
    fontSize: "sm",
    color: "fgMuted",
  }),
};

const read = <Value>(value: Value | Accessor<Value>): Value =>
  Predicate.isFunction(value) ? value() : value;

const noticeTextOf = (state: HandoffState): string | null => {
  if (state.lastNotice === "granted") return t("player.devicesNoticeGranted");
  if (state.lastNotice === "transferred" && state.remoteDestinationName !== null) {
    return t("player.devicesNoticeTransferred", { device: state.remoteDestinationName });
  }
  if (state.lastNotice === "expired") return t("player.devicesNoticeExpired");
  return null;
};

const publishLabelOf = (phase: HandoffState["phase"]): string => {
  if (phase === "offering") return t("player.devicesPublishing");
  if (phase === "confirming") return t("player.devicesConfirming");
  if (phase === "claiming") return t("player.devicesClaiming");
  return t("player.devicesPublish");
};

export interface HandoffController {
  readonly state: () => HandoffState;
  readonly changes: () => Stream.Stream<HandoffState>;
  readonly refreshOffers: () => Promise<void>;
  readonly publishOffer: () => Promise<void>;
  readonly claimOffer: (offer: HandoffState["offers"][number]) => Promise<void>;
  readonly sendRemoteCommand: (action: "play" | "pause" | "next" | "previous") => Promise<void>;
  readonly exitRemoteMode: () => void;
}

const defaultController: HandoffController = {
  state: () => handoff.state(),
  changes: () => handoff.changes(),
  refreshOffers: async () => {
    await refreshOffers();
  },
  publishOffer: async () => {
    await publishOffer();
  },
  claimOffer: async (offer) => {
    await claimOffer(offer);
  },
  sendRemoteCommand: async (action) => {
    await sendRemoteCommand(action);
  },
  exitRemoteMode,
};

export interface HandoffPanelProps {
  readonly canPublish: boolean | Accessor<boolean>;
  readonly onClose?: (() => void) | undefined;
  readonly controller?: HandoffController | undefined;
}

export const HandoffPanel = component((props: HandoffPanelProps) =>
  Effect.gen(function* () {
    const controller = props.controller ?? defaultController;
    const state = yield* fromStream(controller.changes(), controller.state());
    const run = yield* FiberSet.makeRuntime();

    yield* Effect.forkScoped(Effect.promise(() => controller.refreshOffers()));

    const runRefresh = () => {
      void run(Effect.promise(() => controller.refreshOffers()));
    };

    const runPublish = () => {
      void run(Effect.promise(() => controller.publishOffer()));
    };

    const runRemote = (action: "play" | "pause" | "next" | "previous") => {
      void run(Effect.promise(() => controller.sendRemoteCommand(action)));
    };

    const runClaim = (offer: HandoffState["offers"][number]) => {
      void run(Effect.promise(() => controller.claimOffer(offer)));
    };

    return h.aside(
      {
        class: `player-panel handoff-panel ${styles.panel}`,
        role: "region",
        "aria-label": t("player.devicesTitle"),
      },
      h.div(
        { class: `player-panel-head ${styles.head}` },
        h.span(t("player.devicesTitle")),
        h.button(
          {
            type: "button",
            class: `player-panel-close ${styles.close}`,
            "aria-label": t("player.closePanel"),
            onClick: () => {
              props.onClose?.();
            },
          },
          SvgIcon(closeIcon),
        ),
      ),
      h.p({ class: `player-panel-summary ${styles.summary}` }, () => state().playerName),
      () => {
        const notice = noticeTextOf(state());
        return notice === null
          ? null
          : h.p({ class: `handoff-notice ${styles.notice}`, role: "status" }, notice);
      },
      () =>
        state().error === null
          ? null
          : h.p(
              { class: `handoff-error ${styles.error}`, role: "alert" },
              t("player.devicesError"),
            ),
      () =>
        state().phase === "remote"
          ? h.div(
              { class: `handoff-remote ${styles.remote}` },
              h.p({ class: `handoff-remote-title ${styles.remoteTitle}` }, () =>
                t("player.devicesRemoteTitle", {
                  device: state().remoteDestinationName ?? "Sonar",
                }),
              ),
              h.p(
                { class: `handoff-remote-hint ${styles.remoteHint}` },
                t("player.devicesRemoteHint"),
              ),
              h.div(
                { class: `handoff-remote-controls ${styles.controls}` },
                h.button(
                  {
                    type: "button",
                    class: `btn ${ui.btn} ${ui.btnSm}`,
                    onClick: () => runRemote("previous"),
                  },
                  t("player.previous"),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn ${ui.btn} ${ui.btnSm}`,
                    onClick: () => runRemote("play"),
                  },
                  t("player.play"),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn ${ui.btn} ${ui.btnSm}`,
                    onClick: () => runRemote("pause"),
                  },
                  t("player.pause"),
                ),
                h.button(
                  {
                    type: "button",
                    class: `btn ${ui.btn} ${ui.btnSm}`,
                    onClick: () => runRemote("next"),
                  },
                  t("player.next"),
                ),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn ${ui.btn} ${ui.btnSm}`,
                  onClick: () => {
                    controller.exitRemoteMode();
                  },
                },
                t("player.devicesRemoteExit"),
              ),
            )
          : h.div(
              { class: `handoff-actions ${styles.actions}` },
              h.button(
                {
                  type: "button",
                  class: `btn primary ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                  disabled: () => {
                    const phase = state().phase;
                    return (
                      !read(props.canPublish) ||
                      phase === "offering" ||
                      phase === "confirming" ||
                      phase === "claiming"
                    );
                  },
                  onClick: runPublish,
                },
                () => publishLabelOf(state().phase),
              ),
              h.button(
                {
                  type: "button",
                  class: `btn ${ui.btn} ${ui.btnSm}`,
                  onClick: runRefresh,
                },
                t("player.devicesRefresh"),
              ),
            ),
      () =>
        state().offers.length === 0
          ? h.p({ class: `player-panel-empty ${styles.empty}` }, t("player.devicesEmpty"))
          : h.ul(
              { class: `handoff-list ${styles.list}` },
              For({
                each: () => state().offers,
                key: (offer) => offer.offerId,
                children: (offer) =>
                  h.li(
                    { class: `handoff-row ${styles.row}` },
                    h.span({ class: `handoff-source ${styles.source}` }, offer.sourceName),
                    h.button(
                      {
                        type: "button",
                        class: `btn ${ui.btn} ${ui.btnSm}`,
                        disabled: () => state().phase === "claiming",
                        onClick: () => runClaim(offer),
                      },
                      t("player.devicesTakeOver"),
                    ),
                  ),
              }),
            ),
    );
  }),
);
