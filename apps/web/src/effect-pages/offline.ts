import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema, Stream } from "effect";
import { offline } from "../lib/offline.ts";

const OfflineRow = Schema.Struct({
  trackId: Schema.String,
  title: Schema.String,
  artist: Schema.String,
  albumTitle: Schema.String,
  sizeBytes: Schema.Number,
});

const OfflineMessage = UiSchema.TaggedEnum({
  ReadStorage: {
    rows: Schema.Array(OfflineRow),
    usage: Schema.Number,
    quota: Schema.Number,
    supported: Schema.Boolean,
  },
  ClickedRemove: { trackId: Schema.String },
  ClickedRefresh: {},
  FailedRemove: {},
});

const formatBytes = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} Ko`
    : `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;

const supported = (): boolean => typeof caches !== "undefined";

const readRows = (): ReadonlyArray<typeof OfflineRow.Type> =>
  offline.list().map((entry) => ({
    trackId: entry.trackId,
    title: entry.title,
    artist: entry.artist,
    albumTitle: entry.albumTitle,
    sizeBytes: entry.sizeBytes,
  }));

const read = () => ({
  rows: readRows(),
  usage: 0,
  quota: 0,
  supported: supported(),
});

const LoadStorage = Command.make("LoadOfflineStorage", {}, () =>
  Effect.promise(offline.refresh).pipe(Effect.as(Component.noop)),
);

const RemoveEntry = Command.make(
  "RemoveOfflineEntry",
  { args: { trackId: Schema.String } },
  ({ trackId }) =>
    Effect.tryPromise(() => offline.remove(trackId)).pipe(
      Effect.match({ onSuccess: () => Component.noop, onFailure: OfflineMessage.FailedRemove }),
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

export const OfflinePage = Html.component({
  name: "OfflinePage",
  model: Schema.Struct({
    rows: Schema.Array(OfflineRow),
    usage: Schema.Number,
    quota: Schema.Number,
    supported: Schema.Boolean,
    failed: Schema.Boolean,
  }),
  message: OfflineMessage,
  restore: false,
}).make({
  init: ($) => $.set({ ...read(), failed: false }).run(LoadStorage.make()),
  update: ($, message) =>
    OfflineMessage.match(message, {
      ReadStorage: ({ rows, usage, quota, supported }) =>
        $.evolve({ rows, usage, quota, supported }),
      ClickedRemove: ({ trackId }) =>
        $.evolve({ failed: false }).run(RemoveEntry.make({ trackId })),
      FailedRemove: () => $.evolve({ failed: true }),
      ClickedRefresh: () => $.run(LoadStorage.make()),
    }),
  subscriptions: () => [Subscription.make("entries", storageChanges)],
  view: (h, model) =>
    h.section.children(
      h.h1.children("Hors-ligne"),
      h.p
        .class("sub")
        .children(
          "Épinglage local des pistes. Sur iOS, Safari peut purger le stockage après une longue inactivité : l'état est affiché, pas promis.",
        ),
      model.supported
        ? undefined
        : h.p.class("error").children("Ce navigateur ne supporte pas le stockage hors-ligne."),
      h.p
        .class("mono", "muted")
        .children(
          `${formatBytes(model.usage)} utilisés`,
          model.quota > 0 ? ` · quota ${formatBytes(model.quota)}` : undefined,
        ),
      model.failed &&
        h.p.class("error").attr("role", "alert").children("Impossible de retirer la piste."),
      model.rows.length === 0
        ? h.p.class("muted").children("Aucune piste téléchargée.")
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
                        `${row.artist} · ${row.albumTitle} · ${formatBytes(row.sizeBytes)}`,
                      ),
                    ),
                  h.button
                    .attr("type", "button")
                    .class("link")
                    .on("click", OfflineMessage.ClickedRemove({ trackId: row.trackId }))
                    .children("Retirer"),
                ),
            ),
          ),
      h.p.children(
        h.button
          .attr("type", "button")
          .class("link")
          .on("click", OfflineMessage.ClickedRefresh())
          .children("Rafraîchir"),
      ),
    ),
});
