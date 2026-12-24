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
import {
  ArtistFollowList,
  FollowedArtistStatus,
  FollowedRelease,
  FollowedReleases,
} from "./schemas.ts";
import { intlLocale, t } from "../lib/locale.ts";

const releaseKeys = Route.keys<{ follows: void; feed: void }>();
export const artistFollowsKey = releaseKeys("follows");
const releaseFeedKey = releaseKeys("feed");
const PENDING_RELOAD = "15 seconds";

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
  keys: () => [artistFollowsKey, releaseFeedKey],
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

const FilterState = State({ WithoutSingles: {}, WithSingles: {} });
const FilterEvent = Event({ Toggle: {} });

const filterMachine = Machine.make({
  name: "releases-filter",
  state: FilterState,
  event: FilterEvent,
  initial: FilterState.WithoutSingles,
})
  .on(FilterState.WithoutSingles, FilterEvent.Toggle, () => FilterState.WithSingles)
  .on(FilterState.WithSingles, FilterEvent.Toggle, () => FilterState.WithoutSingles);

const yearFormat = new Intl.DateTimeFormat(intlLocale(), { year: "numeric", timeZone: "UTC" });
const monthFormat = new Intl.DateTimeFormat(intlLocale(), {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dayFormat = new Intl.DateTimeFormat(intlLocale(), {
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

const releaseDateLabel = (releaseDate: string | null): string => {
  if (releaseDate === null) return t("releases.noDate");
  const date = new Date(releaseDate);
  if (releaseDate.length === 4) return yearFormat.format(date);
  if (releaseDate.length === 7) return monthFormat.format(date);
  return dayFormat.format(date);
};

const isSingle = (release: typeof FollowedRelease.Type): boolean =>
  release.releaseType === "single";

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

    const filter = yield* useMachine(filterMachine);
    const withSingles = () => filter.matches("WithSingles");
    const feed = computed(() => {
      const current = releases();
      return AsyncResult.isSuccess(current) ? current.value : null;
    });
    const singles = computed(() => (feed()?.items ?? []).filter(isSingle));
    const visible = computed(() =>
      (feed()?.items ?? []).filter((release) => withSingles() || !isSingle(release)),
    );
    const namesIn = (state: (typeof FollowedArtistStatus.Type)["state"]) =>
      (feed()?.artists ?? [])
        .filter((artist) => artist.state === state)
        .map((artist) => artist.name)
        .join(", ");

    yield* Effect.suspend(() =>
      namesIn("pending").length > 0 ? reactivity.invalidate([releaseFeedKey]) : Effect.void,
    ).pipe(Effect.delay(PENDING_RELOAD), Effect.forever, Effect.forkScoped);

    const onRetry = () => {
      void run(reactivity.invalidate([artistFollowsKey]));
    };

    const RequestButton = (release: typeof FollowedRelease.Type) =>
      h.button(
        {
          type: "button",
          class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
          "aria-label": t("releases.requestLabel", { title: release.title }),
          disabled: () => busyProviderId().length > 0,
          onClick: () => request.send.Request({ providerId: release.providerId }),
        },
        () =>
          busyProviderId() === release.providerId
            ? t("releases.requesting")
            : t("releases.request"),
      );

    const MusicbrainzLink = (release: typeof FollowedRelease.Type) =>
      h.a(
        {
          class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
          href: release.url,
          target: "_blank",
          rel: "noreferrer",
          "aria-label": t("releases.viewLabel", { title: release.title }),
        },
        t("releases.view"),
      );

    const ReleaseAction = (release: typeof FollowedRelease.Type) => {
      if (release.albumId !== null)
        return h.a(
          {
            class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
            href: albumHref(release.albumId),
            "aria-label": t("releases.ownedLabel", { title: release.title }),
          },
          t("releases.owned"),
        );
      return release.requestable ? RequestButton(release) : MusicbrainzLink(release);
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
        ReleaseAction(release),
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
                key: (item) =>
                  `${item.artist.id} ${item.providerId} ${item.albumId} ${item.requestable}`,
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

    const ArtistNotice = (input: {
      readonly state: "pending" | "ambiguous" | "not_found";
      readonly message: "releases.pending" | "releases.ambiguous" | "releases.notFound";
    }) =>
      Show({
        when: () => namesIn(input.state).length > 0,
        children: () =>
          h.p({ class: `muted ${ui.muted}` }, () =>
            t(input.message, { names: namesIn(input.state) }),
          ),
      });

    const SinglesFilter = () =>
      Show({
        when: () => singles().length > 0,
        children: () =>
          h.div(
            h.button(
              {
                type: "button",
                class: [
                  "btn",
                  ui.btn,
                  () =>
                    withSingles()
                      ? `btn-primary ${ui.btnPrimary}`
                      : `btn-secondary ${ui.btnSecondary}`,
                ],
                "aria-pressed": () => (withSingles() ? "true" : "false"),
                onClick: () => filter.send.Toggle(),
              },
              () => t("releases.singles", { count: singles().length }),
            ),
          ),
      });

    return h.section(
      { class: `releases ${ui.page}` },
      PageHead({ title: t("releases.title") }),
      Show({
        when: () => failure()?.code === "provider_unavailable",
        children: [EmptyState({ text: t("releases.noProvider") }), FollowedList()],
      }),
      Show({
        when: () => failure() !== undefined && failure()?.code !== "provider_unavailable",
        children: LoadError({ message: t("error.loadFailed"), onRetry }),
      }),
      Show({
        when: () => failure() === undefined && feed() === null,
        children: SkeletonRows(6),
      }),
      Show({
        when: () => feed()?.artists.length === 0,
        children: EmptyState({ text: t("releases.noFollows") }),
      }),
      Show({
        when: () =>
          feed()?.items.length === 0 &&
          feed()?.artists.length !== 0 &&
          !feed()?.artists.some((artist) => artist.state === "pending"),
        children: EmptyState({ text: t("releases.empty") }),
      }),
      SinglesFilter(),
      Show({
        when: () => singles().length > 0 && visible().length === 0,
        children: EmptyState({ text: t("releases.onlySingles") }),
      }),
      ReleaseSection(t("releases.upcoming"), () => visible().filter((item) => item.upcoming)),
      ReleaseSection(t("releases.recent"), () => visible().filter((item) => !item.upcoming)),
      ArtistNotice({ state: "pending", message: "releases.pending" }),
      ArtistNotice({ state: "ambiguous", message: "releases.ambiguous" }),
      ArtistNotice({ state: "not_found", message: "releases.notFound" }),
    );
  }),
);
