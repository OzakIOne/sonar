// @vitest-environment happy-dom
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { component } from "sigil/render";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { offline, type OfflineTrack } from "../lib/offline.ts";
import { toastsLayer } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { DownloadButton } from "./download-button.ts";
import { FavoriteButton } from "./favorite-button.ts";
import { ShareButton } from "./share-button.ts";
import { ToastRegion } from "./toast-region.ts";

const t = createTranslator("fr");

const sampleTrack: typeof OfflineTrack.Type = {
  id: "00000000-0000-7000-8000-000000000101",
  title: "Nuit Blanche",
  albumId: "00000000-0000-7000-8000-000000000201",
  albumTitle: "Nocturne",
  coverId: null,
  artists: [{ id: "00000000-0000-7000-8000-000000000301", name: "QB9" }],
  durationMs: 210_000,
};

afterEach(() => {
  vi.restoreAllMocks();
});

test("ShareButton: clicks create share and shows success toast", async () => {
  const createSpy = vi.spyOn(api.library.shares, "create").mockResolvedValue({
    id: "sh-1",
    token: "abc",
    targetType: "track",
    targetId: "tr-1",
    path: "/s/abc",
    createdAt: "",
    expiresAt: null,
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(
          h.div(ShareButton({ kind: "track", targetId: "tr-1" }), ToastRegion()),
          { layers: [toastsLayer] },
        );
        const button = role("button", { name: t("track.menu.share") });

        yield* scene.expect(button).toBeEnabled;
        yield* scene.click(button);
        expect(createSpy).toHaveBeenCalledWith({ targetType: "track", targetId: "tr-1" });
        yield* scene.expect(text(/\/s\/abc/)).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("ShareButton: handles album target and danger toast on share failure", async () => {
  vi.spyOn(api.library.shares, "create").mockRejectedValueOnce(new Error("boom"));

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(
          h.div(ShareButton({ kind: "album", targetId: "al-42" }), ToastRegion()),
          { layers: [toastsLayer] },
        );
        yield* scene.click(role("button", { name: t("track.menu.share") }));
        yield* scene.expect(text(t("track.toast.shareFailed"))).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("FavoriteButton: toggles favorite on click and calls onToggled", async () => {
  const favSpy = vi.spyOn(api.library, "setFavorite").mockResolvedValue(undefined);
  const toggled: Array<boolean> = [];

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(
          FavoriteButton({
            trackId: "t1",
            favorited: false,
            onToggled: (next) => toggled.push(next),
          }),
        );
        const button = role("button", { name: t("player.favorite") });
        yield* scene.expect(button).toHaveAttribute("aria-pressed", "false");

        yield* scene.click(button);
        expect(favSpy).toHaveBeenCalledWith({ trackId: "t1", favorite: true });
        expect(toggled).toEqual([true]);
        yield* scene.expect(button).toHaveAttribute("aria-pressed", "true");

        yield* scene.click(button);
        expect(favSpy).toHaveBeenCalledWith({ trackId: "t1", favorite: false });
        expect(toggled).toEqual([true, false]);
        yield* scene.expect(button).toHaveAttribute("aria-pressed", "false");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("FavoriteButton: rolls back and shows unavailable hint when save fails", async () => {
  vi.spyOn(api.library, "setFavorite").mockRejectedValueOnce(new Error("offline"));

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(FavoriteButton({ trackId: "t1", favorited: false }));
        const button = role("button", { name: t("player.favorite") });

        yield* scene.click(button);
        yield* scene.expect(button).toHaveAttribute("aria-pressed", "false");
        yield* scene.expect(button).toHaveAttribute("title", t("player.favoriteUnavailable"));
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("DownloadButton: triggers download and shows error indicator on failure", async () => {
  const downloadSpy = vi
    .spyOn(offline, "download")
    .mockRejectedValueOnce(new Error("fail"))
    .mockResolvedValueOnce(undefined);

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(DownloadButton({ track: sampleTrack }));
        const keepButton = role("button", { name: t("track.menu.keepOffline") });

        yield* scene.expect(keepButton).toHaveText("⤓");
        yield* scene.click(keepButton);
        expect(downloadSpy).toHaveBeenCalledTimes(1);
        yield* scene.expect(keepButton).toHaveText("!");
        yield* scene.expect(keepButton).toHaveAttribute("title", t("track.toast.offlineFailed"));

        yield* scene.click(keepButton);
        expect(downloadSpy).toHaveBeenCalledTimes(2);
        yield* scene.expect(keepButton).toHaveText("⤓");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

const ConfirmHostState = Schema.Struct({
  open: Schema.Boolean,
  confirmed: Schema.Number,
  cancelled: Schema.Number,
});

const confirmHostMachine = valueMachine({
  name: "confirm-host",
  schema: ConfirmHostState,
  initial: { open: false, confirmed: 0, cancelled: 0 },
  events: {
    Open: {},
    Confirm: {},
    Cancel: {},
  },
  on: {
    Open: (state) => ({ ...state, open: true }),
    Confirm: (state) => ({ ...state, open: false, confirmed: state.confirmed + 1 }),
    Cancel: (state) => ({ ...state, open: false, cancelled: state.cancelled + 1 }),
  },
});

const ConfirmHost = component(
  (props: { readonly danger?: boolean | undefined; readonly cancelLabel?: string | undefined }) =>
    Effect.gen(function* () {
      const host = yield* useMachine(confirmHostMachine);
      return h.div(
        h.button({ type: "button", onClick: () => host.send.Open() }, "Ouvrir"),
        h.p(
          { "data-testid": "counts" },
          () => `${host.value().confirmed}:${host.value().cancelled}`,
        ),
        ConfirmDialog({
          open: () => host.value().open,
          title: "Supprimer la playlist",
          message: "Cette action est définitive.",
          confirmLabel: "Supprimer",
          ...(props.cancelLabel === undefined ? {} : { cancelLabel: props.cancelLabel }),
          ...(props.danger === undefined ? {} : { danger: props.danger }),
          onConfirm: () => host.send.Confirm(),
          onCancel: () => host.send.Cancel(),
        }),
      );
    }),
);

test("ConfirmDialog: hidden by default, shows danger tone and confirms", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ConfirmHost({ danger: true }));
        const alertDialog = role("alertdialog", { name: "Supprimer la playlist" });

        yield* scene.expect(alertDialog).toBeHidden;
        yield* scene.click(role("button", { name: "Ouvrir" }));
        yield* scene.expect(alertDialog).toBeVisible;
        yield* scene.expect(alertDialog).toHaveAttribute("data-tone", "danger");
        yield* scene.expect(role("button", { name: t("ui.confirm.cancel") })).toBeVisible;

        yield* scene.click(role("button", { name: "Supprimer" }));
        yield* scene.expect(alertDialog).toBeHidden;
        yield* scene.expect(text("1:0")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("ConfirmDialog: supports custom cancel label and full cancel/confirm lifecycle", async () => {
  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(ConfirmHost({ danger: true, cancelLabel: "Rester" }));
        const alertDialog = role("alertdialog", { name: "Supprimer la playlist" });

        yield* scene.click(role("button", { name: "Ouvrir" }));
        yield* scene.expect(alertDialog).toBeVisible;

        yield* scene.click(role("button", { name: "Rester" }));
        yield* scene.expect(alertDialog).toBeHidden;
        yield* scene.expect(text("0:1")).toBeVisible;

        yield* scene.click(role("button", { name: "Ouvrir" }));
        yield* scene.click(role("button", { name: "Supprimer" }));
        yield* scene.expect(alertDialog).toBeHidden;
        yield* scene.expect(text("1:1")).toBeVisible;
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});
