import { Effect, FiberSet, Predicate, type Stream } from "effect";
import { h } from "sigil/dom";
import { For, component } from "sigil/render";
import { fromStream, type Accessor } from "sigil/signal";
import {
  claimOffer,
  dismissOffer,
  exitRemoteMode,
  handoff,
  publishOffer,
  refreshOffers,
  refreshPlayers,
  sendRemoteCommand,
  sendToPlayer,
  takeOverFrom,
  type HandoffState,
} from "../lib/handoff.ts";
import { css } from "../design.ts";
import { ui } from "./page-kit.ts";
import { panelHead, panelStyles } from "./player-panel.ts";
import { t } from "../lib/locale.ts";

const note = { margin: "0", fontSize: "sm" } as const;

const styles = {
  actions: css.class({ display: "flex", flexWrap: "wrap", gap: "2" }),
  list: css.class({
    display: "grid",
    gap: "2",
    margin: "0",
    padding: "0",
    listStyle: "none",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "2",
    padding: "2",
    borderRadius: "md",
    background: "surface2",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
  }),
  source: css.class({
    fontWeight: "medium",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  device: css.class({ display: "grid", minWidth: "0" }),
  deviceStatus: css.class({
    color: "fgMuted",
    fontSize: "xs",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  remote: css.class({
    display: "grid",
    gap: "2",
    padding: "3",
    borderRadius: "md",
    background: "surface2",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "accentSoft",
  }),
  remoteTitle: css.class({ margin: "0", fontWeight: "semibold" }),
  body: css.class({ display: "grid", gap: "2" }),
  sectionTitle: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "2xs",
    fontWeight: "semibold",
    letterSpacing: "0.06em",
    textTransform: "uppercase",
  }),
  refresh: css.class({ justifySelf: "start" }),
  notice: css.class(note, { color: "fg" }),
  muted: css.class(note, { color: "fgMuted" }),
  error: css.class(note, { color: "danger" }),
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

const errorTextOf = (error: string): string => {
  if (error === "empty_queue") return t("player.devicesErrorEmptyQueue");
  if (error === "track_unavailable") return t("player.devicesErrorTrackUnavailable");
  return t("player.devicesError");
};

const publishLabelOf = (phase: HandoffState["phase"]): string => {
  if (phase === "offering") return t("player.devicesPublishing");
  if (phase === "confirming") return t("player.devicesConfirming");
  return t("player.devicesPublish");
};

const isBusy = (phase: HandoffState["phase"]): boolean =>
  phase === "offering" || phase === "confirming" || phase === "claiming";

const visibleOffersOf = (state: HandoffState): HandoffState["offers"] =>
  state.offers.filter((offer) => !state.dismissedOfferIds.includes(offer.offerId));

type ConnectedPlayer = HandoffState["players"][number];

const playersWithoutOfferOf = (state: HandoffState): HandoffState["players"] => {
  const offering = new Set(visibleOffersOf(state).map((offer) => offer.sourcePlayerId));
  return state.players.filter((connected) => !offering.has(connected.playerId));
};

const playerStatusOf = (connected: ConnectedPlayer): string => {
  if (connected.trackTitle === null) return t("player.devicesConnected");
  return connected.playing
    ? t("player.devicesPlaying", { title: connected.trackTitle })
    : t("player.devicesPaused", { title: connected.trackTitle });
};

export interface HandoffController {
  readonly state: () => HandoffState;
  readonly changes: () => Stream.Stream<HandoffState>;
  readonly refreshOffers: () => Promise<void>;
  readonly publishOffer: () => Promise<void>;
  readonly claimOffer: (offer: HandoffState["offers"][number]) => Promise<void>;
  readonly sendRemoteCommand: (action: "play" | "pause" | "next" | "previous") => Promise<void>;
  readonly takeOverFrom: (playerId: string) => Promise<void>;
  readonly sendToPlayer: (playerId: string) => Promise<void>;
  readonly exitRemoteMode: () => void;
  readonly dismissOffer: (offerId: string) => void;
}

const defaultController: HandoffController = {
  state: () => handoff.state(),
  changes: () => handoff.changes(),
  refreshOffers: async () => {
    await Promise.all([refreshOffers(), refreshPlayers()]);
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
  takeOverFrom,
  sendToPlayer,
  exitRemoteMode,
  dismissOffer,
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

    const offerRow = (offer: HandoffState["offers"][number]) =>
      h.li(
        { class: `handoff-row ${styles.row}` },
        h.span(
          { class: `handoff-source ${styles.source}` },
          t("player.devicesOfferFrom", { device: offer.sourceName }),
        ),
        h.button(
          {
            type: "button",
            class: `btn primary ${ui.btnPrimary} ${ui.btnSm}`,
            disabled: () => state().phase === "claiming",
            onClick: () => runClaim(offer),
          },
          t("player.devicesTakeOver"),
        ),
      );

    const playerRow = (listed: ConnectedPlayer) => {
      const connected = () =>
        state().players.find((candidate) => candidate.playerId === listed.playerId) ?? listed;
      return h.li(
        { class: `handoff-row ${styles.row}` },
        h.div(
          { class: styles.device },
          h.span({ class: `handoff-source ${styles.source}` }, listed.name),
          h.span({ class: styles.deviceStatus }, () => playerStatusOf(connected())),
        ),
        h.div({ class: styles.actions }, () => [
          connected().trackTitle === null
            ? null
            : h.button(
                {
                  type: "button",
                  class: `btn primary ${ui.btnPrimary} ${ui.btnSm}`,
                  "aria-label": t("player.devicesTakeOverFrom", { device: listed.name }),
                  disabled: () => isBusy(state().phase),
                  onClick: () => {
                    void run(Effect.promise(() => controller.takeOverFrom(listed.playerId)));
                  },
                },
                t("player.devicesTakeOver"),
              ),
          read(props.canPublish) && state().phase !== "remote"
            ? h.button(
                {
                  type: "button",
                  class: `btn btn-secondary ${ui.btnSecondary} ${ui.btnSm}`,
                  "aria-label": t("player.devicesSendTo", { device: listed.name }),
                  disabled: () => isBusy(state().phase),
                  onClick: () => {
                    void run(Effect.promise(() => controller.sendToPlayer(listed.playerId)));
                  },
                },
                t("player.devicesSend"),
              )
            : null,
        ]),
      );
    };

    const playerList = () =>
      playersWithoutOfferOf(state()).length === 0
        ? null
        : h.div(
            { class: `handoff-players ${styles.body}` },
            h.p({ class: styles.sectionTitle }, t("player.devicesConnectedTitle")),
            h.ul(
              { class: `handoff-list ${styles.list}` },
              For({
                each: () => playersWithoutOfferOf(state()),
                key: (connected) => connected.playerId,
                children: playerRow,
              }),
            ),
          );

    const remoteCard = () =>
      h.div(
        { class: `handoff-remote ${styles.remote}` },
        h.p({ class: `handoff-remote-title ${styles.remoteTitle}` }, () =>
          t("player.devicesRemoteTitle", { device: state().remoteDestinationName ?? "Sonar" }),
        ),
        h.p({ class: `handoff-remote-hint ${styles.muted}` }, t("player.devicesRemoteHint")),
        h.div(
          { class: `handoff-remote-controls ${styles.actions}` },
          ...(
            [
              ["previous", t("player.previous")],
              ["play", t("player.play")],
              ["pause", t("player.pause")],
              ["next", t("player.next")],
            ] as const
          ).map(([action, label]) =>
            h.button(
              {
                type: "button",
                class: `btn btn-secondary ${ui.btnSecondary} ${ui.btnSm}`,
                onClick: () => runRemote(action),
              },
              label,
            ),
          ),
        ),
        h.button(
          {
            type: "button",
            class: `btn btn-secondary ${ui.btnSecondary} ${ui.btnSm}`,
            onClick: () => {
              controller.exitRemoteMode();
            },
          },
          t("player.devicesRemoteExit"),
        ),
      );

    const handoffBody = () => {
      const offers = visibleOffersOf(state());
      const phase = state().phase;
      const isAlone = offers.length === 0 && state().players.length === 0;
      return h.div(
        { class: `handoff-body ${styles.body}` },
        offers.length === 0
          ? null
          : h.div(
              { class: `handoff-offers ${styles.body}` },
              h.p(
                { class: `handoff-offers-title ${styles.sectionTitle}` },
                t("player.devicesOffersTitle"),
              ),
              h.ul(
                { class: `handoff-list ${styles.list}` },
                For({
                  each: () => visibleOffersOf(state()),
                  key: (offer) => offer.offerId,
                  children: offerRow,
                }),
              ),
            ),
        read(props.canPublish)
          ? h.div(
              { class: `handoff-actions ${styles.actions}` },
              h.button(
                {
                  type: "button",
                  class: isAlone
                    ? `btn primary ${ui.btnPrimary} ${ui.btnSm}`
                    : `btn btn-secondary ${ui.btnSecondary} ${ui.btnSm}`,
                  disabled: () => isBusy(state().phase),
                  onClick: runPublish,
                },
                () => publishLabelOf(state().phase),
              ),
            )
          : null,
        phase === "offering" && state().players.length === 0
          ? h.p({ class: `handoff-hint ${styles.muted}` }, t("player.devicesPublishingHint"))
          : null,
        phase === "claiming"
          ? h.p(
              { class: `handoff-hint ${styles.muted}`, role: "status" },
              t("player.devicesClaiming"),
            )
          : null,
        isAlone && phase !== "offering"
          ? h.p({ class: `player-panel-empty ${panelStyles.empty}` }, t("player.devicesEmpty"))
          : null,
        isAlone && phase !== "offering"
          ? h.p({ class: `handoff-howto ${styles.muted}` }, t("player.devicesHowTo"))
          : null,
        h.button(
          {
            type: "button",
            class: `btn ghost ${ui.btnGhost} ${ui.btnSm} ${styles.refresh}`,
            onClick: runRefresh,
          },
          t("player.devicesRefresh"),
        ),
      );
    };

    return h.aside(
      {
        class: `player-panel handoff-panel ${panelStyles.devices}`,
        role: "region",
        "aria-label": t("player.devicesTitle"),
      },
      panelHead({ title: t("player.devicesTitle"), onClose: () => props.onClose?.() }),
      h.p({ class: `player-panel-summary ${panelStyles.summary}` }, () =>
        t("player.devicesThisDevice", { device: state().playerName }),
      ),
      () => {
        const notice = noticeTextOf(state());
        return notice === null
          ? null
          : h.p({ class: `handoff-notice ${styles.notice}`, role: "status" }, notice);
      },
      () => {
        const error = state().error;
        return error === null
          ? null
          : h.p({ class: `handoff-error ${styles.error}`, role: "alert" }, errorTextOf(error));
      },
      () => (state().phase === "remote" ? remoteCard() : null),
      playerList,
      () => (state().phase === "remote" ? null : handoffBody()),
    );
  }),
);

const promptStyles = {
  card: css.class({
    position: "absolute",
    right: "12px",
    bottom: "calc(100% + 8px)",
    zIndex: "var(--z-popover)",
    display: "grid",
    gap: "2",
    width: "min(340px, calc(100vw - 28px))",
    padding: "3",
    borderRadius: "lg",
    background: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "accentSoft",
    boxShadow: "var(--shadow-pop)",
    transformOrigin: "bottom right",
    animation: {
      motionSafe: "sonarPanelIn var(--dur-panel) var(--ease-out)",
      reducedMotion: "sonarFadeIn var(--dur-panel) var(--ease-out)",
    },
    mobile: {
      position: "fixed",
      right: "8px",
      left: "8px",
      bottom: "calc(56px + var(--player-height) + 16px + var(--safe-bottom))",
      width: "auto",
      transformOrigin: "bottom center",
    },
  }),
  title: css.class({ margin: "0", fontWeight: "semibold", fontSize: "sm" }),
};

export interface HandoffPromptProps {
  readonly hidden: Accessor<boolean>;
  readonly controller?: HandoffController | undefined;
}

export const HandoffPrompt = component((props: HandoffPromptProps) =>
  Effect.gen(function* () {
    const controller = props.controller ?? defaultController;
    const state = yield* fromStream(controller.changes(), controller.state());
    const run = yield* FiberSet.makeRuntime();

    return () => {
      const phase = state().phase;
      const offer = visibleOffersOf(state())[0];
      if (props.hidden() || offer === undefined) return null;
      if (phase !== "idle" && phase !== "claiming") return null;
      return h.div(
        {
          class: `handoff-prompt ${promptStyles.card}`,
          role: "region",
          "aria-label": t("player.devicesTitle"),
        },
        h.p(
          { class: `handoff-prompt-title ${promptStyles.title}` },
          t("player.devicesOfferFrom", { device: offer.sourceName }),
        ),
        h.div(
          { class: styles.actions },
          h.button(
            {
              type: "button",
              class: `btn primary ${ui.btnPrimary} ${ui.btnSm}`,
              disabled: phase === "claiming",
              onClick: () => {
                void run(Effect.promise(() => controller.claimOffer(offer)));
              },
            },
            phase === "claiming" ? t("player.devicesClaiming") : t("player.devicesTakeOver"),
          ),
          h.button(
            {
              type: "button",
              class: `btn btn-secondary ${ui.btnSecondary} ${ui.btnSm}`,
              disabled: phase === "claiming",
              onClick: () => controller.dismissOffer(offer.offerId),
            },
            t("player.devicesDismiss"),
          ),
        ),
      );
    };
  }),
);
