import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet, Option, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component, For, Show } from "sigil/render";
import { Route } from "sigil/router";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { showToast } from "../lib/toast.ts";
import { albumHref, artistHref } from "./album-tile.ts";
import { EmptyState, LoadError, PageHead, SkeletonRows, ui } from "./page-kit.ts";
import { type ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { ArtistFollowList, FollowedRelease, FollowedReleases } from "./schemas.ts";

const t = createTranslator("fr");

const releaseKeys = Route.keys<{ follows: void }>();
export const artistFollowsKey = releaseKeys("follows");

const styles = {
  section: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
    paddingBlock: "2",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "borderSubtle",
  }),
  title: css.class({
    display: "flex",
    flexDirection: "column",
    minWidth: "0",
    flex: "1",
  }),
  date: css.class({
    fontSize: "xs",
    color: "fgMuted",
    whiteSpace: "nowrap",
  }),
  artistList: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexWrap: "wrap",
    gap: "2",
  }),
};

const ListFollowedReleasesQuery = Query.make({
  name: "releases/ListFollowedReleases",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.library.followedReleases()).pipe(
      Effect.flatMap(decodeInto(FollowedReleases)),
    ),
  keys: () => [artistFollowsKey],
  staleTime: 300_000,
});

const ListFollowsQuery = Query.make({
  name: "releases/ListFollows",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.library.follows({ limit: 200 })).pipe(
      Effect.flatMap(decodeInto(ArtistFollowList)),
    ),
  keys: () => [artistFollowsKey],
  staleTime: 30_000,
});

export const isOwnerOnlyFailure = (failure: ApiFailure): boolean =>
  failure.status === 403 || failure.code === "forbidden";

const RequestState = State({
  Idle: {},
  Requesting: { providerId: Schema.String },
});

const RequestEvent = Event({
  Request: { providerId: Schema.String },
  $Settled: { duplicate: Schema.Boolean },
  $Failed: { ownerOnly: Schema.Boolean },
});

const requestMachine = Machine.make({
  name: "releases-request",
  state: RequestState,
  event: RequestEvent,
  initial: RequestState.Idle,
})
  .on(RequestState.Idle, RequestEvent.Request, ({ event }) =>
    RequestState.Requesting({ providerId: event.providerId }),
  )
  .on(RequestState.Requesting, RequestEvent.$Settled, () => RequestState.Idle)
  .on(RequestState.Requesting, RequestEvent.$Failed, () => RequestState.Idle)
  .task(RequestState.Requesting, ({ state }) =>
    Effect.gen(function* () {
      const reactivity = yield* Reactivity.Reactivity;
      const outcome = yield* fetchFailure(() =>
        api.acquisition.create({ provider: "lidarr", providerId: state.providerId }),
      ).pipe(
        Effect.match({
          onSuccess: (value) => ({ ok: true as const, value }),
          onFailure: (failure) => ({ ok: false as const, failure }),
        }),
      );
      if (!outcome.ok) {
        const ownerOnly = isOwnerOnlyFailure(outcome.failure);
        yield* showToast({
          message: ownerOnly ? t("releases.requestOwnerOnly") : t("releases.requestFailed"),
          tone: "danger",
        });
        return RequestEvent.$Failed({ ownerOnly });
      }
      if ("errorCode" in outcome.value && outcome.value.errorCode !== "duplicate") {
        yield* showToast({
          message: t("releases.requestFailed"),
          tone: "danger",
        });
        return RequestEvent.$Failed({ ownerOnly: false });
      }
      const duplicate = "errorCode" in outcome.value;
      yield* reactivity.invalidate([artistFollowsKey]);
      yield* showToast({
        message: duplicate ? t("releases.requestDuplicate") : t("releases.requestSent"),
        tone: duplicate ? "neutral" : "success",
      });
      return RequestEvent.$Settled({ duplicate });
    }),
  );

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

export const ReleasesPage = component(() =>
  Effect.gen(function* () {
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const releases = yield* ListFollowedReleasesQuery.use(() => ({}));
    const followsResult = yield* ListFollowsQuery.use(() => ({}));
    const request = yield* useMachine(requestMachine);

    const busyProviderId = request.select((state) =>
      state._tag === "Requesting" ? state.providerId : "",
    );

    const follows = computed(() => {
      const current = followsResult();
      return AsyncResult.isSuccess(current) ? current.value.items : [];
    });

    const failure = computed(() => failureOf(releases()));

    const onRetry = () => {
      void run(reactivity.invalidate([artistFollowsKey]));
    };

    const ReleaseRow = (release: typeof FollowedRelease.Type) =>
      h.div(
        { class: `row ${styles.row}` },
        h.span({ class: `chip ${ui.badge}`, "data-kind": "gen" }, release.releaseType),
        h.div(
          { class: `title ${styles.title}` },
          h.span(release.title),
          h.small(
            { class: ui.muted },
            h.a({ href: artistHref(release.artist.id) }, release.artist.name),
          ),
        ),
        h.span({ class: `release-date ${styles.date}` }, releaseDateLabel(release.releaseDate)),
        release.owned && release.albumId !== null
          ? h.a(
              {
                class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
                href: albumHref(release.albumId),
              },
              t("releases.owned"),
            )
          : h.button(
              {
                type: "button",
                class: `btn btn-primary btn-sm ${ui.btn} ${ui.btnPrimary} ${ui.btnSm}`,
                "aria-label": t("releases.requestLabel", { title: release.title }),
                disabled: () => busyProviderId().length > 0,
                onClick: () => request.send.Request({ providerId: release.providerId }),
              },
              () =>
                busyProviderId() === release.providerId
                  ? t("releases.requesting")
                  : t("releases.request"),
            ),
      );

    const ReleaseSection = (
      title: string,
      items: () => ReadonlyArray<typeof FollowedRelease.Type>,
    ) =>
      Show({
        when: () => items().length > 0,
        children: () =>
          h.section(
            { class: `discover-section ${styles.section}` },
            h.div({ class: "section-head" }, h.h2({ class: ui.sectionTitle }, title)),
            h.div(
              { class: `panel ${ui.card}` },
              For({
                each: items,
                key: (item) => item.providerId,
                children: (item) => ReleaseRow(item),
              }),
            ),
          ),
      });

    const FollowedList = () =>
      Show({
        when: () => follows().length > 0,
        children: () =>
          h.section(
            { class: `discover-section ${styles.section}` },
            h.div(
              { class: "section-head" },
              h.h2({ class: ui.sectionTitle }, t("releases.followed")),
            ),
            h.ul(
              { class: `related-artist-list ${styles.artistList}` },
              For({
                each: follows,
                key: (follow) => follow.artist.id,
                children: (follow) =>
                  h.li(h.a({ href: artistHref(follow.artist.id) }, follow.artist.name)),
              }),
            ),
          ),
      });

    return h.section(
      { class: `releases ${ui.page}` },
      PageHead({ title: t("releases.title") }),
      Show({
        when: () => failure() !== undefined,
        children: () =>
          Show({
            when: () => failure()?.code === "provider_unavailable",
            fallback: LoadError({
              message: t("error.loadFailed"),
              onRetry,
            }),
            children: () => [EmptyState({ text: t("releases.noProvider") }), FollowedList()],
          }),
        fallback: Show({
          when: () => {
            const current = releases();
            return AsyncResult.isSuccess(current) ? current.value : null;
          },
          fallback: SkeletonRows(6),
          children: (value) => {
            const emptyNotice = Show({
              when: () => value().items.length === 0,
              children: () => EmptyState({ text: t("releases.empty") }),
            });
            const untrackedNotice = Show({
              when: () => value().artists.some((artist) => !artist.tracked),
              children: () =>
                h.p({ class: `muted ${ui.muted}` }, () =>
                  t("releases.untracked", {
                    names: value()
                      .artists.filter((artist) => !artist.tracked)
                      .map((artist) => artist.name)
                      .join(", "),
                  }),
                ),
            });
            return Show({
              when: () => value().artists.length === 0,
              children: () => EmptyState({ text: t("releases.noFollows") }),
              fallback: [
                emptyNotice,
                ReleaseSection(t("releases.upcoming"), () =>
                  value().items.filter((item) => item.upcoming),
                ),
                ReleaseSection(t("releases.recent"), () =>
                  value().items.filter((item) => !item.upcoming),
                ),
                untrackedNotice,
              ],
            });
          },
        }),
      }),
    );
  }),
);
