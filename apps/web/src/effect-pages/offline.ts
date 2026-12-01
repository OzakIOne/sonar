import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { expandTrack } from "../lib/compact-track.ts";
import { OfflineEntry, offline } from "../lib/offline.ts";
import { offlinePlaybackLocked } from "../lib/offline-access.ts";
import { playOfflineTrack } from "../lib/player.ts";
import { ShowToast } from "../lib/toast.ts";
import { EmptyState, LinkButton, PageHead, SkeletonRows } from "./page-kit.ts";

const t = createTranslator("fr");

const OfflineMessage = UiSchema.TaggedEnum({
  ReadStorage: {
    rows: Schema.Array(OfflineEntry),
    usage: Schema.Number,
    quota: Schema.Number,
    supported: Schema.Boolean,
  },
  ClickedRemove: { trackId: Schema.String },
  ClickedPlay: { trackId: Schema.String },
  FailedPlay: { locked: Schema.Boolean },
  ClickedRefresh: {},
  FailedRefresh: {},
  FailedRemove: {},
});

const byteFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const kib = 1024;
const mib = kib * 1024;
const gib = mib * 1024;

const formatBytes = (bytes: number): string => {
  if (bytes >= gib) return t("offline.unit.gb", { value: byteFormat.format(bytes / gib) });
  if (bytes >= mib) return t("offline.unit.mb", { value: byteFormat.format(bytes / mib) });
  return t("offline.unit.kb", { value: byteFormat.format(Math.round(bytes / kib)) });
};

const supported = (): boolean => typeof caches !== "undefined";

const readInitial = () => {
  const rows = offline.list();
  return {
    rows,
    usage: 0,
    quota: 0,
    supported: supported(),
    loaded: rows.length > 0 || !supported(),
  };
};

const LoadStorage = Command.make("LoadOfflineStorage", {}, () =>
  Effect.tryPromise(() => offline.refresh()).pipe(
    Effect.match({ onSuccess: () => Component.noop, onFailure: OfflineMessage.FailedRefresh }),
  ),
);

const RemoveEntry = Command.make(
  "RemoveOfflineEntry",
  { args: { trackId: Schema.String } },
  ({ trackId }) =>
    Effect.tryPromise(() => offline.remove(trackId)).pipe(
      Effect.match({ onSuccess: () => Component.noop, onFailure: OfflineMessage.FailedRemove }),
    ),
);

const failedPlay = () => OfflineMessage.FailedPlay({ locked: offlinePlaybackLocked() });

const PlayEntry = Command.make("PlayOfflineEntry", { args: { entry: OfflineEntry } }, ({ entry }) =>
  Effect.tryPromise(() =>
    playOfflineTrack(
      expandTrack({
        id: entry.trackId,
        title: entry.title,
        albumId: entry.albumId ?? "",
        albumTitle: entry.albumTitle,
        coverId: entry.coverId ?? null,
        artists: entry.artists ?? (entry.artist === "" ? [] : [{ id: "", name: entry.artist }]),
        durationMs: entry.durationMs,
      }),
    ),
  ).pipe(
    Effect.match({
      onFailure: failedPlay,
      onSuccess: (played) => (played ? Component.noop : failedPlay()),
    }),
  ),
);

const storageChanges = offline.changes().pipe(
  Stream.map(({ entries, usage }) =>
    OfflineMessage.ReadStorage({
      rows: entries,
      usage: usage.usage,
      quota: usage.quota,
      supported: supported(),
    }),
  ),
);

const storageMeta = (usage: number, quota: number): string | undefined => {
  if (usage <= 0) return undefined;
  return quota > 0
    ? t("offline.size", { size: formatBytes(usage), limit: formatBytes(quota) })
    : t("offline.used", { size: formatBytes(usage) });
};

export const OfflinePage = Html.component({
  name: "OfflinePage",
  model: Schema.Struct({
    rows: Schema.Array(OfflineEntry),
    usage: Schema.Number,
    quota: Schema.Number,
    supported: Schema.Boolean,
    loaded: Schema.Boolean,
  }),
  message: OfflineMessage,
}).make({
  init: ($) => $.set(readInitial()).run(LoadStorage.make()),
  update: ($, message) =>
    OfflineMessage.match(message, {
      ReadStorage: ({ rows, usage, quota, supported: isSupported }) =>
        $.evolve({ rows, usage, quota, supported: isSupported, loaded: true }),
      ClickedRemove: ({ trackId }) => $.run(RemoveEntry.make({ trackId })),
      ClickedPlay: ({ trackId }) => {
        const entry = $.model.rows.find((row) => row.trackId === trackId);
        if (entry === undefined) return $.model;
        return $.run(PlayEntry.make({ entry }));
      },
      FailedPlay: ({ locked }) =>
        $.run(
          ShowToast.make({
            message: t(locked ? "offline.playLocked" : "offline.playUnavailable"),
            tone: "danger",
          }),
        ),
      FailedRemove: () =>
        $.run(ShowToast.make({ message: t("offline.removeFailed"), tone: "danger" })),
      FailedRefresh: () => $.evolve({ loaded: true }),
      ClickedRefresh: () => $.run(LoadStorage.make()),
    }),
  subscriptions: () => [Subscription.make("entries", storageChanges)],
  view: (h, model) =>
    h.section.children(
      PageHead(h, {
        title: t("offline.title"),
        meta: storageMeta(model.usage, model.quota),
        actions: h.button
          .attr("type", "button")
          .class("btn btn-secondary btn-sm")
          .on("click", OfflineMessage.ClickedRefresh())
          .children(t("offline.refresh")),
      }),
      !model.supported &&
        h.p.class("error").attr("role", "alert").children(t("offline.unsupported")),
      !model.loaded
        ? SkeletonRows(h, 4)
        : model.rows.length === 0
          ? EmptyState(h, {
              title: t("offline.empty.title"),
              text: t("offline.empty.text"),
              action: LinkButton(h, { href: "/library", label: t("offline.empty.cta") }),
            })
          : h.div.class("panel").children(
              model.rows.map((row) =>
                h.div
                  .key(row.trackId)
                  .class("row")
                  .children(
                    h.div
                      .class("title")
                      .children(
                        h.span.children(row.title),
                        h.small.children(
                          [row.artist, row.albumTitle, formatBytes(row.sizeBytes)]
                            .filter((part) => part.trim().length > 0)
                            .join(" · "),
                        ),
                      ),
                    h.div.class("offline-actions").children(
                      h.button
                        .attr("type", "button")
                        .class("btn btn-secondary btn-sm")
                        .attr("aria-label", t("track.play", { title: row.title }))
                        .disabled(h.isRunning(PlayEntry))
                        .on("click", OfflineMessage.ClickedPlay({ trackId: row.trackId }))
                        .children(t("player.play")),
                      h.button
                        .attr("type", "button")
                        .class("btn btn-ghost btn-sm")
                        .attr("aria-label", t("offline.removeLabel", { title: row.title }))
                        .on("click", OfflineMessage.ClickedRemove({ trackId: row.trackId }))
                        .children(t("offline.remove")),
                    ),
                  ),
              ),
            ),
      h.p.class("muted offline-note").children(t("offline.note")),
    ),
});
