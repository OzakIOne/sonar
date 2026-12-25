import { Effect, Schema } from "effect";
import { Reactivity } from "effect/reactivity";
import { Event, Machine, State } from "sigil/machine";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { showToast } from "../lib/toast.ts";
import { fetchFailure, sonarKeys } from "./queries.ts";
import { IntegrationsStatus } from "./schemas.ts";

export type Status = typeof IntegrationsStatus.Type;

export const LidarrDraft = Schema.Struct({
  url: Schema.String,
  apiKey: Schema.String,
  rootFolder: Schema.String,
  qualityProfileId: Schema.Number,
  metadataProfileId: Schema.Number,
});
export type LidarrDraft = typeof LidarrDraft.Type;

export const LastfmDraft = Schema.Struct({
  apiKey: Schema.String,
  sharedSecret: Schema.String,
});
export type LastfmDraft = typeof LastfmDraft.Type;

export const DiscogsDraft = Schema.Struct({
  token: Schema.String,
});
export type DiscogsDraft = typeof DiscogsDraft.Type;

export const SearchDraft = Schema.Struct({
  deezer: Schema.Boolean,
  musicbrainz: Schema.Boolean,
  discogs: Schema.Boolean,
  musicbrainzContact: Schema.String,
});
export type SearchDraft = typeof SearchDraft.Type;

export const ListenbrainzDraft = Schema.Struct({
  apiUrl: Schema.String,
  labsUrl: Schema.String,
  recommendationsEnabled: Schema.Boolean,
});
export type ListenbrainzDraft = typeof ListenbrainzDraft.Type;

export const LyricsDraft = Schema.Struct({
  online: Schema.Boolean,
});
export type LyricsDraft = typeof LyricsDraft.Type;

export const ServiceDrafts = Schema.Struct({
  lidarr: Schema.NullOr(LidarrDraft),
  lastfm: Schema.NullOr(LastfmDraft),
  discogs: Schema.NullOr(DiscogsDraft),
  search: Schema.NullOr(SearchDraft),
  listenbrainz: Schema.NullOr(ListenbrainzDraft),
  lyrics: Schema.NullOr(LyricsDraft),
});
export type ServiceDrafts = typeof ServiceDrafts.Type;

export const IntegrationService = Schema.Literals([
  "lidarr",
  "lastfm",
  "discogs",
  "search",
  "listenbrainz",
  "lyrics",
]);
export type IntegrationService = typeof IntegrationService.Type;

export const IntegrationAction = Schema.Literals(["save", "clear"]);
export type IntegrationAction = typeof IntegrationAction.Type;

const EMPTY_DRAFTS: ServiceDrafts = {
  lidarr: null,
  lastfm: null,
  discogs: null,
  search: null,
  listenbrainz: null,
  lyrics: null,
};

const IntegrationsState = State({
  Idle: { drafts: ServiceDrafts },
  Saving: {
    drafts: ServiceDrafts,
    current: IntegrationsStatus,
    service: IntegrationService,
    action: IntegrationAction,
  },
});

const IntegrationsEvent = Event({
  EditLidarr: { draft: LidarrDraft },
  EditLastfm: { draft: LastfmDraft },
  EditDiscogs: { draft: DiscogsDraft },
  EditSearch: { draft: SearchDraft },
  EditListenbrainz: { draft: ListenbrainzDraft },
  EditLyrics: { draft: LyricsDraft },
  Submit: {
    current: IntegrationsStatus,
    service: IntegrationService,
    action: IntegrationAction,
  },
  $Saved: {},
  $Failed: {},
});

export const lidarrDraftOf = (lidarr: Status["lidarr"]): LidarrDraft => ({
  url: lidarr.url ?? "",
  apiKey: "",
  rootFolder: lidarr.rootFolder ?? "",
  qualityProfileId: lidarr.qualityProfileId,
  metadataProfileId: lidarr.metadataProfileId,
});

export const lastfmDraftOf = (): LastfmDraft => ({
  apiKey: "",
  sharedSecret: "",
});

export const discogsDraftOf = (): DiscogsDraft => ({
  token: "",
});

export const searchDraftOf = (search: Status["search"]): SearchDraft => ({
  deezer: search.providers.includes("deezer"),
  musicbrainz: search.providers.includes("musicbrainz"),
  discogs: search.providers.includes("discogs"),
  musicbrainzContact: search.musicbrainzContact,
});

export const listenbrainzDraftOf = (listenbrainz: Status["listenbrainz"]): ListenbrainzDraft => ({
  apiUrl: listenbrainz.apiUrl,
  labsUrl: listenbrainz.labsUrl,
  recommendationsEnabled: listenbrainz.recommendationsEnabled,
});

export const lyricsDraftOf = (lyrics: Status["lyrics"]): LyricsDraft => ({
  online: lyrics.online,
});

const lidarrUpdate = (input: {
  readonly draft: LidarrDraft;
  readonly current: Status["lidarr"];
}) => {
  const { draft, current } = input;
  const apiKey = draft.apiKey.trim();
  const includeQuality =
    !current.profilesPinned && (draft.qualityProfileId > 0 || current.qualityProfileId > 0);
  const includeMetadata =
    !current.profilesPinned && (draft.metadataProfileId > 0 || current.metadataProfileId > 0);
  return {
    url: draft.url.trim(),
    rootFolder: draft.rootFolder.trim(),
    ...(apiKey.length === 0 ? {} : { apiKey }),
    ...(includeQuality ? { qualityProfileId: draft.qualityProfileId } : {}),
    ...(includeMetadata ? { metadataProfileId: draft.metadataProfileId } : {}),
  };
};

const searchProvidersOf = (
  draft: SearchDraft,
): ReadonlyArray<"deezer" | "musicbrainz" | "discogs"> => {
  const providers: Array<"deezer" | "musicbrainz" | "discogs"> = [];
  if (draft.deezer) providers.push("deezer");
  if (draft.musicbrainz) providers.push("musicbrainz");
  if (draft.discogs) providers.push("discogs");
  return providers;
};

const sendChange = (input: {
  readonly drafts: ServiceDrafts;
  readonly current: Status;
  readonly service: IntegrationService;
  readonly action: IntegrationAction;
}) => {
  switch (input.service) {
    case "lidarr": {
      const draft = input.drafts.lidarr ?? lidarrDraftOf(input.current.lidarr);
      return input.action === "save"
        ? api.integrations.updateLidarr(lidarrUpdate({ draft, current: input.current.lidarr }))
        : api.integrations.clearLidarr();
    }
    case "lastfm": {
      const draft = input.drafts.lastfm ?? lastfmDraftOf();
      return input.action === "save"
        ? api.integrations.updateLastfm({
            apiKey: draft.apiKey.trim(),
            sharedSecret: draft.sharedSecret.trim(),
          })
        : api.integrations.clearLastfm();
    }
    case "discogs": {
      const draft = input.drafts.discogs ?? discogsDraftOf();
      return input.action === "save"
        ? api.integrations.updateDiscogs({ token: draft.token.trim() })
        : api.integrations.clearDiscogs();
    }
    case "search": {
      const draft = input.drafts.search ?? searchDraftOf(input.current.search);
      return input.action === "save"
        ? api.integrations.updateSearch({
            providers: searchProvidersOf(draft),
            musicbrainzContact: draft.musicbrainzContact.trim(),
          })
        : api.integrations.clearSearch();
    }
    case "listenbrainz": {
      const draft = input.drafts.listenbrainz ?? listenbrainzDraftOf(input.current.listenbrainz);
      return input.action === "save"
        ? api.integrations.updateListenbrainz({
            apiUrl: draft.apiUrl.trim(),
            labsUrl: draft.labsUrl.trim(),
            recommendationsEnabled: draft.recommendationsEnabled,
          })
        : api.integrations.clearListenbrainz();
    }
    case "lyrics": {
      const draft = input.drafts.lyrics ?? lyricsDraftOf(input.current.lyrics);
      return input.action === "save"
        ? api.integrations.updateLyrics({ online: draft.online })
        : api.integrations.clearLyrics();
    }
  }
};

const clearServiceDraft = (drafts: ServiceDrafts, service: IntegrationService): ServiceDrafts => ({
  ...drafts,
  [service]: null,
});

export const integrationsMachine = Machine.make({
  name: "settings-integrations",
  state: IntegrationsState,
  event: IntegrationsEvent,
  initial: () => IntegrationsState.Idle({ drafts: EMPTY_DRAFTS }),
})
  .on(IntegrationsState.Idle, IntegrationsEvent.EditLidarr, ({ state, event }) =>
    IntegrationsState.Idle({ drafts: { ...state.drafts, lidarr: event.draft } }),
  )
  .on(IntegrationsState.Idle, IntegrationsEvent.EditLastfm, ({ state, event }) =>
    IntegrationsState.Idle({ drafts: { ...state.drafts, lastfm: event.draft } }),
  )
  .on(IntegrationsState.Idle, IntegrationsEvent.EditDiscogs, ({ state, event }) =>
    IntegrationsState.Idle({ drafts: { ...state.drafts, discogs: event.draft } }),
  )
  .on(IntegrationsState.Idle, IntegrationsEvent.EditSearch, ({ state, event }) =>
    IntegrationsState.Idle({ drafts: { ...state.drafts, search: event.draft } }),
  )
  .on(IntegrationsState.Idle, IntegrationsEvent.EditListenbrainz, ({ state, event }) =>
    IntegrationsState.Idle({ drafts: { ...state.drafts, listenbrainz: event.draft } }),
  )
  .on(IntegrationsState.Idle, IntegrationsEvent.EditLyrics, ({ state, event }) =>
    IntegrationsState.Idle({ drafts: { ...state.drafts, lyrics: event.draft } }),
  )
  .on(IntegrationsState.Idle, IntegrationsEvent.Submit, ({ state, event }) =>
    IntegrationsState.Saving({
      drafts: state.drafts,
      current: event.current,
      service: event.service,
      action: event.action,
    }),
  )
  .task(
    IntegrationsState.Saving,
    ({ state }) =>
      Effect.gen(function* () {
        const reactivity = yield* Reactivity.Reactivity;
        yield* fetchFailure(() => sendChange(state));
        yield* reactivity.invalidate([sonarKeys("integrations")]);
        yield* showToast({
          message:
            state.action === "save"
              ? t("settings.integrations.saved")
              : t("settings.integrations.cleared"),
          tone: "success",
        });
      }).pipe(
        Effect.tapError((failure) =>
          showToast({
            message: t("settings.integrations.saveFailed", { detail: failure.detail }),
            tone: "danger",
          }),
        ),
      ),
    {
      onSuccess: () => IntegrationsEvent.$Saved,
      onFailure: () => IntegrationsEvent.$Failed,
    },
  )
  .on(IntegrationsState.Saving, IntegrationsEvent.$Saved, ({ state }) =>
    IntegrationsState.Idle({ drafts: clearServiceDraft(state.drafts, state.service) }),
  )
  .on(IntegrationsState.Saving, IntegrationsEvent.$Failed, ({ state }) =>
    IntegrationsState.Idle({ drafts: state.drafts }),
  );
