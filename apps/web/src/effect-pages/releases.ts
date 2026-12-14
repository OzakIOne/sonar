import { Command, Component, Query, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ShowToast } from "../lib/toast.ts";
import { albumHref, artistHref } from "./album-tile.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows } from "./page-kit.ts";
import { ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { ArtistFollowList, FollowedRelease, FollowedReleases } from "./schemas.ts";

const t = createTranslator("fr");

export const artistFollowsInvalidation = Query.Tag("sonar/artist-follows");

class ListFollowedReleases extends Query.Service<ListFollowedReleases>()(
  "releases/ListFollowedReleases",
  {
    args: {},
    success: FollowedReleases,
    error: ApiFailure,
    staleTime: "5 minutes",
    tags: [artistFollowsInvalidation],
  },
) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.library.followedReleases()).pipe(
      Effect.flatMap(decodeInto(FollowedReleases)),
    ),
  );
}

class ListFollows extends Query.Service<ListFollows>()("releases/ListFollows", {
  args: {},
  success: ArtistFollowList,
  error: ApiFailure,
  staleTime: "30 seconds",
  tags: [artistFollowsInvalidation],
}) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.library.follows({ limit: 200 })).pipe(
      Effect.flatMap(decodeInto(ArtistFollowList)),
    ),
  );
}

class RetryReleases extends Command.Service<RetryReleases>()("releases/RetryReleases", {
  args: {},
  invalidates: () => [ListFollowedReleases.entry({}), ListFollows.entry({})],
}) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export const ReleasesPageMessage = UiSchema.TaggedEnum({
  ClickedRetry: {},
  ClickedRequest: { providerId: Schema.String },
  SettledRequest: { duplicate: Schema.Boolean },
  FailedRequest: { ownerOnly: Schema.Boolean },
});

export const requestFailure = (failure: ApiFailure) =>
  ReleasesPageMessage.FailedRequest({
    ownerOnly: failure.status === 403 || failure.code === "forbidden",
  });

export class RequestRelease extends Command.Service<RequestRelease>()("releases/RequestRelease", {
  args: { providerId: Schema.String },
  success: ReleasesPageMessage,
  mode: "switch",
  invalidates: () => [ListFollowedReleases.entry({})],
}) {
  static readonly layer = this.toLayer(({ providerId }) =>
    fetchFailure(() => api.acquisition.create({ provider: "lidarr", providerId })).pipe(
      Effect.match({
        onSuccess: (outcome) =>
          "errorCode" in outcome && outcome.errorCode !== "duplicate"
            ? ReleasesPageMessage.FailedRequest({ ownerOnly: false })
            : ReleasesPageMessage.SettledRequest({ duplicate: "errorCode" in outcome }),
        onFailure: requestFailure,
      }),
    ),
  );
}

const dateFormat = new Intl.DateTimeFormat("fr-FR", {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const releaseDateLabel = (releaseDate: string | null): string =>
  releaseDate === null
    ? t("releases.noDate")
    : dateFormat.format(new Date(`${releaseDate}T00:00:00Z`));

const failureOf = <Value>(
  result: AsyncResult.AsyncResult<Value, ApiFailure>,
): ApiFailure | undefined =>
  AsyncResult.isFailure(result) ? Option.getOrUndefined(AsyncResult.error(result)) : undefined;

const ReleasesPageNoDeps = Html.component({
  name: "ReleasesPage",
  restore: (model) => ({ ...model, busy: "" }),
  model: Schema.Struct({ busy: Schema.String }),
  message: ReleasesPageMessage,
  queries: {
    releases: { query: ListFollowedReleases, args: () => ({}) },
    follows: { query: ListFollows, args: () => ({}) },
  },
}).make({
  init: () => ({ busy: "" }),
  update: {
    ClickedRetry: ($) => $.run(RetryReleases.make({})),
    ClickedRequest: ($, { providerId }) =>
      $.model.busy.length > 0
        ? $.model
        : $.evolve({ busy: providerId }).run(RequestRelease.make({ providerId })),
    SettledRequest: ($, { duplicate }) =>
      $.evolve({ busy: "" }).run(
        ShowToast.make({
          message: duplicate ? t("releases.requestDuplicate") : t("releases.requestSent"),
          tone: duplicate ? "neutral" : "success",
        }),
      ),
    FailedRequest: ($, { ownerOnly }) =>
      $.evolve({ busy: "" }).run(
        ShowToast.make({
          message: ownerOnly ? t("releases.requestOwnerOnly") : t("releases.requestFailed"),
          tone: "danger",
        }),
      ),
  },
  view: (h, model) => {
    const releases = h.queries.releases;
    const follows = AsyncResult.isSuccess(h.queries.follows) ? h.queries.follows.value.items : [];
    const failure = failureOf(releases);

    const followedList = () =>
      follows.length > 0 &&
      h.section
        .class("discover-section")
        .children(
          h.div.class("section-head").children(h.h2(t("releases.followed"))),
          h.ul
            .class("related-artist-list")
            .children(
              follows.map((follow) =>
                h.li
                  .key(follow.artist.id)
                  .children(
                    h.a.attr("href", artistHref(follow.artist.id)).children(follow.artist.name),
                  ),
              ),
            ),
        );

    const releaseRow = (release: typeof FollowedRelease.Type) =>
      h.div
        .key(release.providerId)
        .class("row")
        .children(
          h.span.class("chip").attr("data-kind", "gen").children(release.releaseType),
          h.div
            .class("title")
            .children(
              h.span(release.title),
              h.small(
                h.a.attr("href", artistHref(release.artist.id)).children(release.artist.name),
              ),
            ),
          h.span.class("release-date").children(releaseDateLabel(release.releaseDate)),
          release.owned && release.albumId !== null
            ? h.a
                .class("btn btn-secondary btn-sm")
                .attr("href", albumHref(release.albumId))
                .children(t("releases.owned"))
            : h.button
                .attr("type", "button")
                .class("btn btn-primary btn-sm")
                .attr("aria-label", t("releases.requestLabel", { title: release.title }))
                .disabled(model.busy.length > 0)
                .on("click", ReleasesPageMessage.ClickedRequest({ providerId: release.providerId }))
                .children(
                  model.busy === release.providerId
                    ? t("releases.requesting")
                    : t("releases.request"),
                ),
        );

    const releaseSection = (title: string, items: ReadonlyArray<typeof FollowedRelease.Type>) =>
      items.length > 0 &&
      h.section
        .class("discover-section")
        .children(
          h.div.class("section-head").children(h.h2(title)),
          h.div.class("panel").children(items.map(releaseRow)),
        );

    const body = () => {
      if (failure !== undefined) {
        return failure.code === "provider_unavailable"
          ? [EmptyState(h, { text: t("releases.noProvider") }), followedList()]
          : LoadError(h, {
              message: t("error.loadFailed"),
              retry: ReleasesPageMessage.ClickedRetry(),
            });
      }
      if (!AsyncResult.isSuccess(releases)) return SkeletonRows(h, 6);
      const value = releases.value;
      if (value.artists.length === 0) return EmptyState(h, { text: t("releases.noFollows") });
      const untracked = value.artists.filter((artist) => !artist.tracked);
      return [
        value.items.length === 0 && EmptyState(h, { text: t("releases.empty") }),
        releaseSection(
          t("releases.upcoming"),
          value.items.filter((item) => item.upcoming),
        ),
        releaseSection(
          t("releases.recent"),
          value.items.filter((item) => !item.upcoming),
        ),
        untracked.length > 0 &&
          h.p.class("muted").children(
            t("releases.untracked", {
              names: untracked.map((artist) => artist.name).join(", "),
            }),
          ),
      ];
    };

    return h.section
      .class("releases")
      .children(PageHead(h, { title: t("releases.title") }), body());
  },
});

export const ReleasesPage = ReleasesPageNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ListFollowedReleases.layer,
      ListFollows.layer,
      RetryReleases.layer,
      RequestRelease.layer,
    ),
  ),
);
