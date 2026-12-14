import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { For, Show, component } from "sigil/render";
import { computed, fromStream } from "sigil/signal";
import { libraryRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { OfflineEntry, offline } from "../lib/offline.ts";
import { offlinePlaybackLocked } from "../lib/offline-access.ts";
import { playOfflineTrack } from "../lib/player.ts";
import { showToast } from "../lib/toast.ts";
import { EmptyState, LinkButton, PageHead, SkeletonRows, ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  title: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
  }),
  actions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexShrink: 0,
  }),
  note: css.class({
    fontSize: "xs",
    color: "fgMuted",
  }),
};

const byteFormat = new Intl.NumberFormat("fr-FR", { maximumFractionDigits: 1 });
const kib = 1024;
const mib = kib * 1024;
const gib = mib * 1024;

const formatBytes = (bytes: number): string => {
  if (bytes >= gib) return t("offline.unit.gb", { value: byteFormat.format(bytes / gib) });
  if (bytes >= mib) return t("offline.unit.mb", { value: byteFormat.format(bytes / mib) });
  return t("offline.unit.kb", { value: byteFormat.format(Math.round(bytes / kib)) });
};

const isSupported = (): boolean => "caches" in globalThis;

const storageMeta = (usage: number, quota: number): string => {
  if (usage <= 0) return "";
  return quota > 0
    ? t("offline.size", { size: formatBytes(usage), limit: formatBytes(quota) })
    : t("offline.used", { size: formatBytes(usage) });
};

const playOfflineMachine = valueMachine({
  name: "offline-play",
  schema: Schema.Null,
  initial: null,
  task: {
    input: OfflineEntry,
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input: entry }) =>
      Effect.tryPromise(() =>
        playOfflineTrack({
          id: entry.trackId,
          title: entry.title,
          albumId: entry.albumId ?? "",
          albumTitle: entry.albumTitle,
          coverId: entry.coverId ?? null,
          artists: entry.artists ?? (entry.artist === "" ? [] : [{ id: "", name: entry.artist }]),
          durationMs: entry.durationMs,
        }),
      ).pipe(
        Effect.flatMap((played) =>
          played
            ? Effect.void
            : showToast({
                message: t(
                  offlinePlaybackLocked() ? "offline.playLocked" : "offline.playUnavailable",
                ),
                tone: "danger",
              }).pipe(Effect.asVoid),
        ),
        Effect.catch(() =>
          showToast({
            message: t(offlinePlaybackLocked() ? "offline.playLocked" : "offline.playUnavailable"),
            tone: "danger",
          }).pipe(Effect.asVoid),
        ),
      ),
  },
});

const removeOfflineMachine = valueMachine({
  name: "offline-remove",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.String,
    success: Schema.Void,
    error: Schema.Never,
    run: ({ input: trackId }) =>
      Effect.tryPromise(() => offline.remove(trackId)).pipe(
        Effect.catch(() =>
          showToast({ message: t("offline.removeFailed"), tone: "danger" }).pipe(Effect.asVoid),
        ),
      ),
  },
});

const refreshOfflineMachine = valueMachine({
  name: "offline-refresh",
  schema: Schema.Boolean,
  initial: false,
  events: { Loaded: {} },
  on: { Loaded: () => true },
  task: {
    input: Schema.Void,
    success: Schema.Void,
    error: Schema.Never,
    run: () => Effect.tryPromise(() => offline.refresh()).pipe(Effect.catch(() => Effect.void)),
  },
});

export const OfflinePage = component(() =>
  Effect.gen(function* () {
    const initialRows = offline.list();
    const initialSupported = isSupported();
    const snapshot = yield* fromStream(offline.changes(), {
      entries: initialRows,
      usage: { usage: 0, quota: 0 },
    });

    const play = yield* useMachine(playOfflineMachine);
    const remove = yield* useMachine(removeOfflineMachine);
    const refresh = yield* useMachine(refreshOfflineMachine);

    yield* Effect.forkScoped(
      Effect.tryPromise(() => offline.refresh()).pipe(
        Effect.catch(() => Effect.void),
        Effect.andThen(Effect.sync(() => refresh.send.Loaded())),
      ),
    );

    const rows = computed(() => snapshot().entries);
    const usage = computed(() => snapshot().usage.usage);
    const quota = computed(() => snapshot().usage.quota);
    const loaded = computed(() => refresh.value() || rows().length > 0 || !initialSupported);

    return h.section(
      { class: ui.page },
      PageHead({
        title: t("offline.title"),
        meta: () => storageMeta(usage(), quota()),
        actions: h.button(
          {
            type: "button",
            class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
            onClick: () => refresh.run(),
          },
          t("offline.refresh"),
        ),
      }),
      Show({
        when: () => !isSupported(),
        children: () =>
          h.p({ class: `error ${ui.error}`, role: "alert" }, t("offline.unsupported")),
      }),
      () => {
        if (!loaded()) return SkeletonRows(4);
        if (rows().length === 0) {
          return EmptyState({
            title: t("offline.empty.title"),
            text: t("offline.empty.text"),
            action: LinkButton({ href: libraryRoute.href(), label: t("offline.empty.cta") }),
          });
        }
        return h.div(
          { class: `panel ${ui.card} ${ui.stack}` },
          For({
            each: rows,
            key: (row) => row.trackId,
            children: (row) =>
              h.div(
                { class: `row ${ui.rowBetween}` },
                h.div(
                  { class: `title ${styles.title}` },
                  h.span(row.title),
                  h.small(
                    { class: ui.muted },
                    [row.artist, row.albumTitle, formatBytes(row.sizeBytes)]
                      .filter((part) => part.trim().length > 0)
                      .join(" · "),
                  ),
                ),
                h.div(
                  { class: `offline-actions ${styles.actions}` },
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                      "aria-label": t("track.play", { title: row.title }),
                      disabled: play.running,
                      onClick: () => play.run(row),
                    },
                    t("player.play"),
                  ),
                  h.button(
                    {
                      type: "button",
                      class: `btn btn-ghost btn-sm ${ui.btn} ${ui.btnGhost} ${ui.btnSm}`,
                      "aria-label": t("offline.removeLabel", { title: row.title }),
                      onClick: () => remove.run(row.trackId),
                    },
                    t("offline.remove"),
                  ),
                ),
              ),
          }),
        );
      },
      h.p({ class: `muted offline-note ${styles.note}` }, t("offline.note")),
    );
  }),
);
