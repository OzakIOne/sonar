import { Command, Component, Query, Router, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { AppRoute } from "../app-route.ts";
import { api } from "../lib/client.ts";
import { countLabel, formatTotalDuration } from "../lib/format.ts";
import { CoverArt } from "./cover-art.ts";
import { LoadMoreButton } from "./page-kit.ts";
import { ApiFailure, decodeFailure, fetchFailure, RecentPlaylists } from "./queries.ts";
import { Playlist as PlaylistRecord } from "./schemas.ts";

const t = createTranslator("fr");

const nameFieldId = "new-playlist-name";
const nameErrorId = "new-playlist-error";
const playlistsPageSize = 50;

const PlaylistPage = Schema.Struct({
  items: Schema.Array(PlaylistRecord),
  total: Schema.Number,
});

export class ListPlaylists extends Query.InfiniteService<ListPlaylists>()(
  "playlists/ListPlaylists",
  {
    args: {},
    page: PlaylistPage,
    items: (page) => page.items,
    key: (item) => item.id,
    error: ApiFailure,
    cursor: Schema.Number,
    next: (lastPage, allPages) => {
      const loaded = allPages.reduce((sum, page) => sum + page.items.length, 0);
      return loaded < lastPage.total && lastPage.items.length > 0
        ? Option.some(loaded)
        : Option.none();
    },
    staleTime: "5 seconds",
  },
) {
  static readonly layer = this.toLayer((_, cursor) =>
    fetchFailure(() =>
      api.playlists.list({
        limit: playlistsPageSize,
        offset: Option.getOrElse(cursor, () => 0),
        sort: "-updatedAt",
      }),
    ).pipe(
      Effect.flatMap((page) =>
        Schema.decodeUnknownEffect(PlaylistPage)({ items: page.items, total: page.total }).pipe(
          Effect.mapError(decodeFailure),
        ),
      ),
    ),
  );
}

export const PlaylistsMessage = UiSchema.TaggedEnum({
  UpdatedName: { name: Schema.String },
  SubmittedCreate: {},
  SucceededCreatePlaylist: { playlistId: Schema.String },
  FailedCreatePlaylist: {},
  ClickedLoadMore: {},
});

const PlaylistsModel = Schema.Struct({
  name: Schema.String,
  creating: Schema.Boolean,
  failed: Schema.Boolean,
});

export class CreatePlaylist extends Command.Service<CreatePlaylist>()("playlists/CreatePlaylist", {
  args: { name: Schema.String },
  success: PlaylistsMessage,
  mode: "queue",
  invalidates: () => [ListPlaylists.entry({}), RecentPlaylists.entry({})],
}) {
  static readonly layer = this.toLayer(({ name }) =>
    Effect.tryPromise(() =>
      api.playlists.create({ name, mode: "manual", rule: null, sortHint: "manual" }),
    ).pipe(
      Effect.match({
        onSuccess: (playlist) =>
          PlaylistsMessage.SucceededCreatePlaylist({ playlistId: playlist.id }),
        onFailure: () => PlaylistsMessage.FailedCreatePlaylist(),
      }),
    ),
  );
}

const PlaylistsPageDef = Html.component({
  name: "PlaylistsPage",
  restore: (model) => ({ ...model, creating: false, failed: false }),
  model: PlaylistsModel,
  message: PlaylistsMessage,
  queries: { playlists: { query: ListPlaylists, args: () => ({}) } },
});

type PlaylistItem = typeof PlaylistRecord.Type;

const metaOf = (playlist: PlaylistItem): string =>
  [
    playlist.itemCount === 0
      ? t("playlist.list.empty")
      : countLabel({ count: playlist.itemCount, noun: "tracks" }),
    playlist.itemCount === 0 ? null : formatTotalDuration(playlist.durationMs / 1000),
    t(`playlist.modeLower.${playlist.mode}`),
  ]
    .filter((part) => part !== null)
    .join(" · ");

export const PlaylistsPage = PlaylistsPageDef.make({
  init: () => ({ name: "", creating: false, failed: false }),
  update: {
    UpdatedName: ($, { name }) => $.evolve({ name, failed: false }),
    SubmittedCreate: ($) => {
      const name = $.model.name.trim();
      if (name.length === 0 || $.model.creating) return $.model;
      return $.evolve({ creating: true, failed: false }).run(CreatePlaylist.make({ name }));
    },
    SucceededCreatePlaylist: ($, { playlistId }) =>
      $.evolve({ name: "", creating: false }).run(
        Router.push(AppRoute, AppRoute.Playlist({ params: { playlistId } })).pipe(Command.asNoop),
      ),
    FailedCreatePlaylist: ($) => $.evolve({ creating: false, failed: true }),
    ClickedLoadMore: ($) =>
      AsyncResult.isSuccess($.queries.playlists) &&
      $.queries.playlists.value.more._tag === "Available"
        ? $.loadMore("playlists")
        : $.reset("playlists"),
  },
  view: (h, model) => {
    const createForm = h.form
      .class("inline-form", "create-playlist")
      .on("submit", PlaylistsMessage.SubmittedCreate())
      .children(
        h.label
          .class("visually-hidden")
          .attr("for", nameFieldId)
          .children(t("playlist.list.nameLabel")),
        h.input
          .class("input")
          .attrs({
            id: nameFieldId,
            placeholder: t("playlist.list.namePlaceholder"),
            autocomplete: "off",
            "aria-invalid": model.failed ? "true" : undefined,
            "aria-describedby": model.failed ? nameErrorId : undefined,
          })
          .value(model.name)
          .on("input", ({ value }) => PlaylistsMessage.UpdatedName({ name: value })),
        h.button
          .attr("type", "submit")
          .class("btn btn-primary")
          .disabled(model.creating || model.name.trim().length === 0)
          .children(model.creating ? t("playlist.list.creating") : t("playlist.list.submit")),
      );

    const list = AsyncResult.match(h.queries.playlists, {
      onInitial: () =>
        h.div
          .class("grid", "playlist-grid")
          .attr("aria-busy", "true")
          .children(
            Array.from({ length: 6 }, () =>
              h.div
                .class("card")
                .children(
                  h.div.class("skeleton", "skeleton-tile"),
                  h.div.class("skeleton", "skeleton-text").style({ width: "70%" }),
                ),
            ),
          ),
      onFailure: () => h.div.class("empty-state").children(h.strong(t("playlist.list.loadFailed"))),
      onSuccess: ({ value }) =>
        value.items.length === 0
          ? h.div
              .class("empty-state")
              .children(
                h.strong(t("playlist.list.emptyTitle")),
                h.p(t("playlist.list.emptyBody")),
                h.label
                  .class("btn btn-primary")
                  .attr("for", nameFieldId)
                  .children(t("playlist.create")),
              )
          : [
              h.div.class("grid", "playlist-grid").children(
                value.items.map((playlist) =>
                  h.a
                    .key(playlist.id)
                    .attr("href", `/playlists/${playlist.id}`)
                    .class("card", "playlist-card")
                    .children(
                      CoverArt(h, {
                        kind: "playlist",
                        id: playlist.id,
                        coverId: playlist.coverId,
                        title: playlist.name,
                        size: "md",
                        smart: playlist.mode !== "manual",
                      }),
                      h.span.class("card-title").children(playlist.name),
                      h.small(metaOf(playlist)),
                    ),
                ),
              ),
              LoadMoreButton(h, {
                loaded: value.items.length,
                total: value.pages[0]?.total ?? value.items.length,
                more: value.more._tag,
                onLoadMore: PlaylistsMessage.ClickedLoadMore(),
              }),
            ],
    });

    return h.section
      .class("playlists-page")
      .children(
        h.header
          .class("page-head")
          .children(
            h.div.children(h.h1(t("playlist.list.title")), h.p(t("playlist.list.subtitle"))),
            h.div.class("page-actions").children(createForm),
          ),
        model.failed &&
          h.p
            .class("field-error")
            .attrs({ id: nameErrorId, role: "alert" })
            .children(t("playlist.list.createFailed")),
        list,
      );
  },
}).pipe(Component.provide(Layer.mergeAll(ListPlaylists.layer, CreatePlaylist.layer)));
