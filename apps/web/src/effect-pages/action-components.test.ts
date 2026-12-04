import { Command, Component, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { HtmlLocator, HtmlPlay, HtmlScene } from "@effect/ui/html/testing";
import { Locator, Story, TestHost } from "@effect/ui/testing";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { expect, test } from "vitest";
import { OfflineTrack } from "../lib/offline.ts";
import { ShowToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { DownloadButton } from "./download-button.ts";
import { FavoriteButton } from "./favorite-button.ts";
import { ApiFailure } from "./queries.ts";
import { ShareTargetType } from "./schemas.ts";
import { ShareButton } from "./share-button.ts";

const t = createTranslator("fr");

type ShareButtonMsg = Component.Message<typeof ShareButton>;
type DownloadButtonMsg = Component.Message<typeof DownloadButton>;

const CreateShareCommand = Command.make(
  "shareButton/CreateShare",
  { args: { targetType: ShareTargetType, targetId: Schema.String } },
  (): Effect.Effect<ShareButtonMsg> =>
    Effect.succeed({ _tag: "CompletedShare", message: "", tone: "success" }),
);

const ToggleDownloadCommand = Command.make(
  "ToggleDownload",
  { args: { track: OfflineTrack, remove: Schema.Boolean } },
  (): Effect.Effect<DownloadButtonMsg> => Effect.succeed({ _tag: "CompletedDownload" }),
);

const sampleTrack: typeof OfflineTrack.Type = {
  id: "00000000-0000-7000-8000-000000000101",
  title: "Nuit Blanche",
  albumId: "00000000-0000-7000-8000-000000000201",
  albumTitle: "Nocturne",
  coverId: null,
  artists: [{ id: "00000000-0000-7000-8000-000000000301", name: "QB9" }],
  durationMs: 210_000,
};

const downloadSubscriptionKey = `download:${JSON.stringify(sampleTrack.id)}`;

test("ShareButton: clicks create share, disables while running, and shows success toast", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ShareButton, {
          targetType: "track",
          targetId: "tr-1",
        });
        const button = HtmlLocator.role("button", { name: t("track.menu.share") });
        const sharedMessage = t("track.toast.shared", { url: "https://sonar.test/s/abc" });

        s.expect(button)
          .toExist()
          .expect(button)
          .toBeDisabled(false)
          .click(button)
          .expect(button)
          .toBeDisabled(true)
          .expectExact(CreateShareCommand.make({ targetType: "track", targetId: "tr-1" }))
          .resolve(CreateShareCommand, {
            _tag: "CompletedShare",
            message: sharedMessage,
            tone: "success",
          })
          .expect(button)
          .toBeDisabled(false)
          .expectExact(ShowToast.make({ message: sharedMessage, tone: "success" }))
          .resolve(ShowToast, Component.noop)
          .expectNone();
      }),
    ),
  );
});

test("ShareButton: story handles album target and danger toast on share failure", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(ShareButton, {
          targetType: "album",
          targetId: "al-42",
        });
        const failedMessage = t("track.toast.shareFailed");

        s.send({ _tag: "ClickedShare" })
          .expectExact(CreateShareCommand.make({ targetType: "album", targetId: "al-42" }))
          .resolve(CreateShareCommand, {
            _tag: "CompletedShare",
            message: failedMessage,
            tone: "danger",
          })
          .expectExact(ShowToast.make({ message: failedMessage, tone: "danger" }))
          .resolve(ShowToast, Component.noop)
          .expectNone();
      }),
    ),
  );
});

test("FavoriteButton: disables while loading, toggles favorite on click, and emits Toggled", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(FavoriteButton, {
          userId: "u1",
          trackId: "t1",
          saving: false,
        });
        const button = HtmlLocator.role("button", { name: t("player.favorite") });
        s.expect(button)
          .toHaveAttribute("aria-disabled", "true")
          .expect(button)
          .toHaveAttribute("aria-pressed", false)
          .keepPending("favorite")
          .click(button)
          .expectIgnored();

        s.loaded("favorite", false)
          .expect(button)
          .toHaveAttribute("aria-pressed", "false")
          .expect(button)
          .toHaveAttribute("aria-disabled", false)
          .click(button)
          .emitted({ _tag: "Toggled", userId: "u1", trackId: "t1", favorite: true });

        s.loaded("favorite", true)
          .expect(button)
          .toHaveAttribute("aria-pressed", "true")
          .expect(button)
          .toHaveAttribute("class", /active/)
          .click(button)
          .emitted({ _tag: "Toggled", userId: "u1", trackId: "t1", favorite: false });
      }),
    ),
  );
});

test("FavoriteButton: blocks interaction when saving, waiting, or failed", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(FavoriteButton, {
          userId: "u1",
          trackId: "t1",
          saving: true,
        });
        const button = HtmlLocator.role("button", { name: t("player.favorite") });
        s.loaded("favorite", false)
          .expect(button)
          .toHaveAttribute("aria-busy", "true")
          .expect(button)
          .toHaveAttribute("aria-disabled", "true")
          .click(button)
          .expectIgnored();

        s.props({ userId: "u1", trackId: "t1", saving: false })
          .loaded("favorite", false, { waiting: true })
          .expect(button)
          .toHaveAttribute("aria-busy", "true")
          .expect(button)
          .toHaveAttribute("aria-disabled", "true")
          .click(button)
          .expectIgnored();

        s.loadFailed(
          "favorite",
          new ApiFailure({ code: "network_error", detail: "offline", status: 0 }),
        )
          .expect(button)
          .toHaveAttribute("aria-disabled", "true")
          .expect(button)
          .toHaveAttribute("aria-description", t("player.favoriteUnavailable"))
          .expect(button)
          .toHaveAttribute("title", t("player.favoriteUnavailable"))
          .click(button)
          .expectIgnored();
      }),
    ),
  );
});

test("FavoriteButton: story guards ClickedFavorite against saving and failed states", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(FavoriteButton, {
          userId: "u1",
          trackId: "t9",
          saving: false,
        });
        s.loaded("favorite", true)
          .send({ _tag: "ClickedFavorite" })
          .emitted({ _tag: "Toggled", userId: "u1", trackId: "t9", favorite: false });

        s.props({ userId: "u1", trackId: "t9", saving: true })
          .send({ _tag: "ClickedFavorite" })
          .expectNone();
        expect(s.current.emitted).toEqual([]);
      }),
    ),
  );
});

test("DownloadButton: reflects subscription state, disables during toggle, and shows errors", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(DownloadButton, { track: sampleTrack });
        const keepButton = HtmlLocator.role("button", { name: t("track.menu.keepOffline") });
        const removeButton = HtmlLocator.role("button", { name: t("track.menu.removeOffline") });

        s.expect(keepButton)
          .toHaveText("⤓")
          .expect(keepButton)
          .toBeDisabled(false)
          .click(keepButton)
          .expect(keepButton)
          .toBeDisabled(true)
          .expectExact(ToggleDownloadCommand.make({ track: sampleTrack, remove: false }))
          .resolve(ToggleDownloadCommand, { _tag: "FailedDownload" })
          .expect(keepButton)
          .toBeDisabled(false)
          .expect(keepButton)
          .toHaveText("!")
          .expect(keepButton)
          .toHaveAttribute("title", t("track.toast.offlineFailed"));

        s.click(keepButton)
          .expectExact(ToggleDownloadCommand.make({ track: sampleTrack, remove: false }))
          .resolve(ToggleDownloadCommand, { _tag: "CompletedDownload" })
          .expect(keepButton)
          .toHaveText("⤓")
          .expect(keepButton)
          .toHaveAttribute("title", false);

        s.subscription(downloadSubscriptionKey, { _tag: "ChangedDownload", downloaded: true })
          .expect(removeButton)
          .toHaveText("✓")
          .click(removeButton)
          .expectExact(ToggleDownloadCommand.make({ track: sampleTrack, remove: true }))
          .resolve(ToggleDownloadCommand, { _tag: "CompletedDownload" })
          .expectNone();
      }),
    ),
  );
});

test("DownloadButton: story tracks downloaded and failed model flags", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* Story.make(DownloadButton, { track: sampleTrack });
        expect(s.model).toEqual({ downloaded: false, failed: false });

        s.send({ _tag: "ClickedToggle" })
          .expectExact(ToggleDownloadCommand.make({ track: sampleTrack, remove: false }))
          .resolve(ToggleDownloadCommand, { _tag: "FailedDownload" });
        expect(s.model).toEqual({ downloaded: false, failed: true });

        s.send({ _tag: "ChangedDownload", downloaded: true });
        expect(s.model).toEqual({ downloaded: true, failed: true });

        s.send({ _tag: "ClickedToggle" });
        expect(s.model).toEqual({ downloaded: true, failed: false });
        s.expectExact(ToggleDownloadCommand.make({ track: sampleTrack, remove: true }))
          .resolve(ToggleDownloadCommand, { _tag: "CompletedDownload" })
          .expectNone();
      }),
    ),
  );
});

const ConfirmHostMessage = UiSchema.TaggedEnum({
  ClickedOpen: {},
  Confirmed: {},
  Cancelled: {},
});

const ConfirmHost = Html.component({
  name: "ConfirmHost",
  props: Schema.Struct({
    tone: Schema.optionalKey(Schema.Literals(["neutral", "danger"])),
    cancelLabel: Schema.optionalKey(Schema.String),
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    confirmed: Schema.Number,
    cancelled: Schema.Number,
  }),
  message: ConfirmHostMessage,
  restore: false,
}).make({
  init: () => ({ open: false, confirmed: 0, cancelled: 0 }),
  update: {
    ClickedOpen: ($) => $.evolve({ open: true }),
    Confirmed: ($) => $.evolve({ open: false, confirmed: $.model.confirmed + 1 }),
    Cancelled: ($) => $.evolve({ open: false, cancelled: $.model.cancelled + 1 }),
  },
  view: (h, model) =>
    h.div(
      h.button
        .attr("type", "button")
        .on("click", ConfirmHostMessage.ClickedOpen())
        .children("Ouvrir"),
      h.p.attr("data-testid", "counts").children(`${model.confirmed}:${model.cancelled}`),
      ConfirmDialog(h, {
        open: model.open,
        title: "Supprimer la playlist",
        description: "Cette action est définitive.",
        confirmLabel: "Supprimer",
        ...(h.props.cancelLabel === undefined ? {} : { cancelLabel: h.props.cancelLabel }),
        ...(h.props.tone === undefined ? {} : { tone: h.props.tone }),
        onConfirm: ConfirmHostMessage.Confirmed(),
        onCancel: ConfirmHostMessage.Cancelled(),
      }),
    ),
});

test("ConfirmDialog: renders closed by default, shows danger tone and default cancel when open", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ConfirmHost, { tone: "danger" });
        s.expect(Locator.text("Supprimer la playlist")).toBeAbsent();

        s.click(HtmlLocator.role("button", { name: "Ouvrir" }))
          .expect(Locator.text("Supprimer la playlist"))
          .toExist()
          .expect(Locator.text("Cette action est définitive."))
          .toExist()
          .expect(Locator.attr("data-tone", "danger"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: t("ui.confirm.cancel") }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Supprimer" }))
          .toHaveAttribute("class", /btn-danger/);

        s.click(HtmlLocator.role("button", { name: "Supprimer" }))
          .expect(Locator.attr("data-testid", "counts"))
          .toHaveText("1:0")
          .expect(Locator.text("Supprimer la playlist"))
          .toBeAbsent();
      }),
    ),
  );
});

test("ConfirmDialog: renders neutral tone and custom cancel label by default", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* HtmlScene.make(ConfirmHost, { cancelLabel: "Garder" });
        s.click(HtmlLocator.role("button", { name: "Ouvrir" }))
          .expect(Locator.attr("data-tone", "neutral"))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Garder" }))
          .toExist()
          .expect(HtmlLocator.role("button", { name: "Supprimer" }))
          .toHaveAttribute("class", /btn-primary/);
      }),
    ),
  );
});

test("ConfirmDialog: HtmlPlay cancel and confirm buttons drive full AlertDialog lifecycle", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const play = yield* HtmlPlay.make(ConfirmHost, { tone: "danger", cancelLabel: "Rester" });
      const alertDialog = HtmlLocator.role("alertdialog", { name: "Supprimer la playlist" });

      yield* play.click(HtmlLocator.role("button", { name: "Ouvrir" }));
      yield* TestHost.settle;
      yield* play.expect(alertDialog).toExist();

      yield* play.click(HtmlLocator.role("button", { name: "Rester" }));
      yield* TestHost.settle;
      yield* play.expect(alertDialog).toBeAbsent();
      yield* play.expect(Locator.attr("data-testid", "counts")).toHaveText("0:1");

      yield* play.click(HtmlLocator.role("button", { name: "Ouvrir" }));
      yield* TestHost.settle;
      yield* play.click(HtmlLocator.role("button", { name: "Supprimer" }));
      yield* TestHost.settle;
      yield* play.expect(alertDialog).toBeAbsent();
      yield* play.expect(Locator.attr("data-testid", "counts")).toHaveText("1:1");
    }).pipe(Effect.scoped, Effect.provide(TestHost.layer())),
  );
});
