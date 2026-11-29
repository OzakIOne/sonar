import { Command, Component, Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Track } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema, Stream } from "effect";
import { clearQueue, player, removeAt } from "../lib/player.ts";

const t = createTranslator("fr");

const QueueRow = Schema.Struct({
  position: Schema.Number,
  trackId: Schema.String,
  title: Schema.String,
  artists: Schema.String,
});

type QueueRow = typeof QueueRow.Type;

const QueuePageMessage = UiSchema.TaggedEnum({
  ReadQueue: {
    rows: Schema.Array(QueueRow),
    index: Schema.Number,
  },
  ClickedRemove: { position: Schema.Number },
  ClickedClear: {},
});

const queueRows = (tracks: ReadonlyArray<Track>): ReadonlyArray<QueueRow> =>
  tracks.map((track, position) => ({
    position,
    trackId: track.id,
    title: track.title,
    artists: track.artists.map((artist) => artist.name).join(" · "),
  }));

const snapshot = (): { readonly rows: ReadonlyArray<QueueRow>; readonly index: number } => ({
  rows: queueRows(player.queue()),
  index: player.index(),
});

const RemoveAt = Command.make(
  "RemoveFromQueue",
  { args: { position: Schema.Number } },
  ({ position }) =>
    Effect.sync(() => {
      removeAt(position);
      return Component.noop;
    }),
);

const ClearQueue = Command.make("ClearQueue", {}, () =>
  Effect.sync(() => {
    clearQueue();
    return Component.noop;
  }),
);

const queueChanges = player.changes().pipe(
  Stream.changesWith(
    (before, after) => before.queue === after.queue && before.index === after.index,
  ),
  Stream.map(({ queue, index }) => QueuePageMessage.ReadQueue({ rows: queueRows(queue), index })),
);

export const QueuePage = Html.component({
  name: "QueuePage",
  model: Schema.Struct({ rows: Schema.Array(QueueRow), index: Schema.Number }),
  message: QueuePageMessage,
  restore: false,
}).make({
  init: () => snapshot(),
  update: ($, message) =>
    QueuePageMessage.match(message, {
      ReadQueue: ({ rows, index }) => ({ rows, index }),
      ClickedRemove: ({ position }) => $.run(RemoveAt.make({ position })),
      ClickedClear: () => $.run(ClearQueue.make()),
    }),
  subscriptions: () => [Subscription.make("queue", queueChanges)],
  view: (h, model) =>
    h.section.children(
      h.h1.children(t("nav.queue")),
      h.p
        .class("sub")
        .children("File d'attente locale : elle survit aux navigations, pas au rechargement."),
      model.rows.length === 0
        ? h.p.class("muted").children(t("queue.empty"))
        : [
            h.div.class("panel").children(
              model.rows.map((row) =>
                h.div
                  .key(`${row.trackId}:${row.position}`)
                  .class("row", row.position === model.index && "selected")
                  .children(
                    h.span.class("mono", "muted").children(String(row.position + 1)),
                    h.div
                      .class("title")
                      .children(h.span.children(row.title), h.small.children(row.artists)),
                    h.button
                      .attr("type", "button")
                      .class("link")
                      .on("click", QueuePageMessage.ClickedRemove({ position: row.position }))
                      .children("Retirer"),
                  ),
              ),
            ),
            h.p.children(
              h.button
                .attr("type", "button")
                .class("link")
                .on("click", QueuePageMessage.ClickedClear())
                .children("Vider la file"),
            ),
          ],
    ),
});
