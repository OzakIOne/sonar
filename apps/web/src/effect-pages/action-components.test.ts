// @vitest-environment happy-dom
import type { Annotation } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { QueryClient } from "sigil/query";
import { component } from "sigil/render";
import { role, Scene, text } from "sigil/test";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "../lib/client.ts";
import { offline, type OfflineTrack } from "../lib/offline.ts";
import { signIn } from "../lib/session.ts";
import { toastsLayer } from "../lib/toast.ts";
import { AnnotationControls } from "./annotation-controls.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { DownloadButton } from "./download-button.ts";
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

const annotation: Annotation = {
  targetType: "album",
  targetId: "al-1",
  favorite: false,
  rating: null,
};

const albumControls = () =>
  h.div(
    AnnotationControls({ targetType: "album", targetId: "al-1", withFavorite: true }),
    ToastRegion(),
  );

test("AnnotationControls: saves the heart and the rating apart", async () => {
  let stored: Annotation = annotation;
  vi.spyOn(api.library, "annotation").mockImplementation(() => Promise.resolve(stored));
  const annotate = vi.spyOn(api.library, "annotate").mockImplementation(({ change }) => {
    stored = { ...stored, ...change };
    return Promise.resolve(stored);
  });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(albumControls(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        const heart = role("button", { name: t("player.favorite") });
        const star = (n: number) => role("button", { name: t("annotation.stars", { rating: n }) });
        yield* scene.expect(heart).toHaveAttribute("aria-pressed", "false");
        yield* scene.expect(star(1)).toHaveAttribute("data-filled", "false");

        yield* scene.click(heart);
        expect(annotate).toHaveBeenLastCalledWith({
          targetType: "album",
          targetId: "al-1",
          change: { favorite: true },
        });
        yield* scene.expect(heart).toHaveAttribute("aria-pressed", "true");

        yield* scene.click(star(4));
        expect(annotate).toHaveBeenLastCalledWith({
          targetType: "album",
          targetId: "al-1",
          change: { rating: 4 },
        });
        yield* scene.expect(star(4)).toHaveAttribute("aria-pressed", "true");
        yield* scene.expect(star(4)).toHaveAttribute("data-filled", "true");
        yield* scene.expect(star(5)).toHaveAttribute("data-filled", "false");
        yield* scene.expect(heart).toHaveAttribute("aria-pressed", "true");

        yield* scene.click(star(4));
        expect(annotate).toHaveBeenLastCalledWith({
          targetType: "album",
          targetId: "al-1",
          change: { rating: null },
        });
        yield* scene.expect(star(4)).toHaveAttribute("aria-pressed", "false");
        yield* scene.expect(star(1)).toHaveAttribute("data-filled", "false");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("AnnotationControls: another account signing in never sees the previous account's note", async () => {
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
  vi.spyOn(api.auth, "login").mockImplementation(({ username }) =>
    Promise.resolve({
      user: {
        id: username,
        username,
        displayName: username,
        role: "member",
        createdAt: "2026-01-01T00:00:00Z",
        lastSeenAt: null,
        scrobbling: { lastfmConnected: false, listenbrainzConnected: false },
      },
      csrfToken: "x",
    }),
  );
  await signIn({ username: "alice", password: "pw" });
  const read = vi
    .spyOn(api.library, "annotation")
    .mockResolvedValue({ ...annotation, favorite: true, rating: 5 });

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(albumControls(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        const heart = role("button", { name: t("player.favorite") });
        const star5 = role("button", { name: t("annotation.stars", { rating: 5 }) });
        yield* scene.expect(star5).toHaveAttribute("aria-pressed", "true");

        read.mockResolvedValue(annotation);
        yield* scene.run(Effect.promise(() => signIn({ username: "bob", password: "pw" })));
        yield* scene.expect(heart).toHaveAttribute("aria-pressed", "false");
        yield* scene.expect(star5).toHaveAttribute("aria-pressed", "false");
        yield* scene.expect(star5).toHaveAttribute("data-filled", "false");
      }),
    ).pipe(Effect.provide(TestClock.layer())),
  );
});

test("AnnotationControls: a failed save restores both controls and says so", async () => {
  vi.spyOn(api.library, "annotation").mockResolvedValue({ ...annotation, rating: 2 });
  vi.spyOn(api.library, "annotate").mockRejectedValue(new Error("offline"));

  await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* Scene.make(albumControls(), {
          layers: [QueryClient.layer, toastsLayer],
        });
        const heart = role("button", { name: t("player.favorite") });
        const star2 = role("button", { name: t("annotation.stars", { rating: 2 }) });
        const star5 = role("button", { name: t("annotation.stars", { rating: 5 }) });

        yield* scene.click(star5);
        yield* scene.expect(star2).toHaveAttribute("aria-pressed", "true");
        yield* scene.expect(star5).toHaveAttribute("data-filled", "false");
        yield* scene.expect(text(t("annotation.failed"))).toBeVisible;

        yield* scene.click(heart);
        yield* scene.expect(heart).toHaveAttribute("aria-pressed", "false");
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
