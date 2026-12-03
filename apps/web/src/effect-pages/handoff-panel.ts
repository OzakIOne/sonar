import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import {
  claimOffer,
  exitRemoteMode,
  handoff,
  publishOffer,
  refreshOffers,
  sendRemoteCommand,
  type HandoffState,
} from "../lib/handoff.ts";

const t = createTranslator("fr");

const HandoffOfferModel = Schema.Struct({
  offerId: Schema.String,
  sourcePlayerId: Schema.String,
  sourceName: Schema.String,
  controlVersion: Schema.Number,
  expiresAt: Schema.String,
});

const HandoffPanelModel = Schema.Struct({
  playerName: Schema.String,
  phase: Schema.Literals(["idle", "offering", "confirming", "claiming", "remote"]),
  activeOfferId: Schema.NullOr(Schema.String),
  offers: Schema.Array(HandoffOfferModel),
  remoteDestinationName: Schema.NullOr(Schema.String),
  lastNotice: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
});

type HandoffPanelModelType = typeof HandoffPanelModel.Type;

const toModel = (state: HandoffState): HandoffPanelModelType => ({
  playerName: state.playerName,
  phase: state.phase,
  activeOfferId: state.activeOffer?.offerId ?? null,
  offers: state.offers.map((offer) => ({
    offerId: offer.offerId,
    sourcePlayerId: offer.sourcePlayerId,
    sourceName: offer.sourceName,
    controlVersion: offer.controlVersion,
    expiresAt: offer.expiresAt,
  })),
  remoteDestinationName: state.remoteDestinationName,
  lastNotice: state.lastNotice,
  error: state.error,
});

const HandoffPanelMessage = UiSchema.TaggedEnum({
  SyncedState: { next: HandoffPanelModel },
  ClickedClose: {},
  ClickedPublish: {},
  ClickedRefresh: {},
  ClickedClaim: { offer: HandoffOfferModel },
  ClickedRemote: { action: Schema.Literals(["play", "pause", "next", "previous"]) },
  ClickedExitRemote: {},
});

const HandoffPanelEmits = UiSchema.TaggedEnum({
  RequestedClose: {},
});

const HandoffPanelProps = Schema.Struct({
  canPublish: Schema.Boolean,
});

const RefreshOffersCommand = Command.make("handoff/RefreshOffers", {}, () =>
  Effect.promise(() => refreshOffers()).pipe(Effect.as(Component.noop)),
);

const PublishOfferCommand = Command.make("handoff/PublishOffer", {}, () =>
  Effect.promise(() => publishOffer()).pipe(Effect.as(Component.noop)),
);

const ClaimOfferCommand = Command.make(
  "handoff/ClaimOffer",
  { args: { offer: HandoffOfferModel } },
  ({ offer }) =>
    Effect.promise(() =>
      claimOffer({
        state: "offered",
        offerId: offer.offerId,
        sourcePlayerId: offer.sourcePlayerId,
        sourceName: offer.sourceName,
        controlVersion: offer.controlVersion,
        expiresAt: offer.expiresAt,
      }),
    ).pipe(Effect.as(Component.noop)),
);

const RemoteControlCommand = Command.make(
  "handoff/RemoteControl",
  { args: { action: Schema.Literals(["play", "pause", "next", "previous"]) } },
  ({ action }) => Effect.promise(() => sendRemoteCommand(action)).pipe(Effect.as(Component.noop)),
);

const ExitRemoteCommand = Command.make("handoff/ExitRemote", {}, () =>
  Effect.sync(() => exitRemoteMode()).pipe(Effect.as(Component.noop)),
);

const closeIcon = ["m18 6-12 12", "m6 6 12 12"];

export const HandoffPanel = Html.component({
  name: "HandoffPanel",
  props: HandoffPanelProps,
  model: HandoffPanelModel,
  message: HandoffPanelMessage,
  events: HandoffPanelEmits,
  restore: false,
}).make({
  init: ($) => $.set(toModel(handoff.state())).run(RefreshOffersCommand.make()),
  subscriptions: () => [
    Subscription.make(
      "handoff-state",
      handoff
        .changes()
        .pipe(Stream.map((state) => HandoffPanelMessage.SyncedState({ next: toModel(state) }))),
    ),
  ],
  update: ($, message) =>
    HandoffPanelMessage.match(message, {
      SyncedState: ({ next }) => $.set(next),
      ClickedClose: () => $.emit(HandoffPanelEmits.RequestedClose()),
      ClickedPublish: () => $.run(PublishOfferCommand.make()),
      ClickedRefresh: () => $.run(RefreshOffersCommand.make()),
      ClickedClaim: ({ offer }) => $.run(ClaimOfferCommand.make({ offer })),
      ClickedRemote: ({ action }) => $.run(RemoteControlCommand.make({ action })),
      ClickedExitRemote: () => $.run(ExitRemoteCommand.make()),
    }),
  view: (h, model) => {
    const noticeText =
      model.lastNotice === "granted"
        ? t("player.devicesNoticeGranted")
        : model.lastNotice === "transferred" && model.remoteDestinationName !== null
          ? t("player.devicesNoticeTransferred", { device: model.remoteDestinationName })
          : model.lastNotice === "expired"
            ? t("player.devicesNoticeExpired")
            : null;
    return h.aside
      .class("player-panel handoff-panel")
      .attr("role", "region")
      .attr("aria-label", t("player.devicesTitle"))
      .children(
        h.div.class("player-panel-head").children(
          h.span.children(t("player.devicesTitle")),
          h.button
            .attr("type", "button")
            .class("player-panel-close")
            .attr("aria-label", t("player.closePanel"))
            .on("click", HandoffPanelMessage.ClickedClose())
            .children(
              h.svg
                .class("icon")
                .attr("viewBox", "0 0 24 24")
                .attr("aria-hidden", "true")
                .children(closeIcon.map((d) => h.path.attr("d", d))),
            ),
        ),
        h.p.class("player-panel-summary").children(model.playerName),
        noticeText !== null
          ? h.p.class("handoff-notice").attr("role", "status").children(noticeText)
          : h.span.attr("hidden", ""),
        model.error !== null
          ? h.p.class("handoff-error").attr("role", "alert").children(t("player.devicesError"))
          : h.span.attr("hidden", ""),
        model.phase === "remote"
          ? h.div.class("handoff-remote").children(
              h.p.class("handoff-remote-title").children(
                t("player.devicesRemoteTitle", {
                  device: model.remoteDestinationName ?? "Sonar",
                }),
              ),
              h.p.class("handoff-remote-hint").children(t("player.devicesRemoteHint")),
              h.div.class("handoff-remote-controls").children(
                h.button
                  .attr("type", "button")
                  .class("btn")
                  .on("click", HandoffPanelMessage.ClickedRemote({ action: "previous" }))
                  .children(t("player.previous")),
                h.button
                  .attr("type", "button")
                  .class("btn")
                  .on("click", HandoffPanelMessage.ClickedRemote({ action: "play" }))
                  .children(t("player.play")),
                h.button
                  .attr("type", "button")
                  .class("btn")
                  .on("click", HandoffPanelMessage.ClickedRemote({ action: "pause" }))
                  .children(t("player.pause")),
                h.button
                  .attr("type", "button")
                  .class("btn")
                  .on("click", HandoffPanelMessage.ClickedRemote({ action: "next" }))
                  .children(t("player.next")),
              ),
              h.button
                .attr("type", "button")
                .class("btn")
                .on("click", HandoffPanelMessage.ClickedExitRemote())
                .children(t("player.devicesRemoteExit")),
            )
          : h.div.class("handoff-actions").children(
              h.button
                .attr("type", "button")
                .class("btn primary")
                .attr(
                  "disabled",
                  !h.props.canPublish ||
                    model.phase === "offering" ||
                    model.phase === "confirming" ||
                    model.phase === "claiming"
                    ? ""
                    : undefined,
                )
                .on("click", HandoffPanelMessage.ClickedPublish())
                .children(
                  model.phase === "offering"
                    ? t("player.devicesPublishing")
                    : model.phase === "confirming"
                      ? t("player.devicesConfirming")
                      : model.phase === "claiming"
                        ? t("player.devicesClaiming")
                        : t("player.devicesPublish"),
                ),
              h.button
                .attr("type", "button")
                .class("btn")
                .on("click", HandoffPanelMessage.ClickedRefresh())
                .children(t("player.devicesRefresh")),
            ),
        model.offers.length === 0
          ? h.p.class("player-panel-empty").children(t("player.devicesEmpty"))
          : h.ul.class("handoff-list").children(
              model.offers.map((offer) =>
                h.li
                  .key(offer.offerId)
                  .class("handoff-row")
                  .children(
                    h.span.class("handoff-source").children(offer.sourceName),
                    h.button
                      .attr("type", "button")
                      .class("btn")
                      .attr("disabled", model.phase === "claiming" ? "" : undefined)
                      .on("click", HandoffPanelMessage.ClickedClaim({ offer }))
                      .children(t("player.devicesTakeOver")),
                  ),
              ),
            ),
      );
  },
});
