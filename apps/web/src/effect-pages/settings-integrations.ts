import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { Show, component, type View } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import {
  LoadError,
  SkeletonRows,
  SvgIcon,
  ToggleSwitch,
  UnavailableNotice,
  ui,
} from "./page-kit.ts";
import { decodeInto, fetchFailure, isEndpointUnavailable, sonarKeys } from "./queries.ts";
import { IntegrationsStatus } from "./schemas.ts";
import {
  type DiscogsDraft,
  type IntegrationAction,
  type IntegrationService,
  type LastfmDraft,
  type LidarrDraft,
  type ListenbrainzDraft,
  type LyricsDraft,
  type SearchDraft,
  type Status,
  discogsDraftOf,
  integrationsMachine,
  lastfmDraftOf,
  lidarrDraftOf,
  listenbrainzDraftOf,
  lyricsDraftOf,
  searchDraftOf,
} from "./settings-integrations-machines.ts";

const titleId = "integrations-title";
const chevronDownIcon = ["m6 9 6 6 6-6"];

const IntegrationServiceSchema = Schema.Literals([
  "lidarr",
  "lastfm",
  "discogs",
  "search",
  "listenbrainz",
  "lyrics",
]);

const expandedMachine = valueMachine({
  name: "settings-integrations-expanded",
  schema: Schema.Struct({
    lidarr: Schema.Boolean,
    lastfm: Schema.Boolean,
    discogs: Schema.Boolean,
    search: Schema.Boolean,
    listenbrainz: Schema.Boolean,
    lyrics: Schema.Boolean,
  }),
  initial: {
    lidarr: false,
    lastfm: false,
    discogs: false,
    search: false,
    listenbrainz: false,
    lyrics: false,
  },
  events: {
    Toggle: { service: IntegrationServiceSchema },
  },
  on: {
    Toggle: (state, { service }) => ({ ...state, [service]: !state[service] }),
  },
});

const styles = {
  section: css.class({ display: "flex", flexDirection: "column", gap: "3" }),
  cards: css.class({ display: "flex", flexDirection: "column", gap: "2" }),
  service: css.class({
    display: "flex",
    flexDirection: "column",
    padding: "0",
    overflow: "hidden",
  }),
  serviceToggle: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    width: "full",
    paddingInline: "4",
    paddingBlock: "3",
    borderWidth: "0",
    backgroundColor: "transparent",
    color: "fg",
    textAlign: "left",
    cursor: "pointer",
    _hover: { backgroundColor: "surface2" },
    '&[aria-expanded="true"] .integration-chevron': { transform: "rotate(180deg)" },
  }),
  serviceName: css.class({ fontSize: "md", fontWeight: "semibold" }),
  headerMeta: css.class({ display: "inline-flex", alignItems: "center", gap: "2", flexShrink: 0 }),
  chevron: css.class({
    display: "inline-flex",
    width: "iconMd",
    height: "iconMd",
    color: "fgMuted",
    transition: "transform var(--dur-hover) ease",
  }),
  body: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    padding: "4",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "borderSubtle",
  }),
  details: css.class({
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    columnGap: "3",
    rowGap: "1",
    margin: "0",
  }),
  value: css.class({ fontFamily: "mono", fontSize: "sm", overflowWrap: "anywhere", margin: "0" }),
  field: css.class({ display: "grid", gap: "1" }),
  row: css.class({ display: "flex", alignItems: "center", gap: "2", flexWrap: "wrap" }),
  titleCol: css.class({ display: "flex", flexDirection: "column", gap: "0.5", minWidth: "0" }),
  pinned: css.class({ fontSize: "xs", color: "fgMuted" }),
};

const IntegrationsQuery = Query.make({
  name: "sonar/IntegrationsStatus",
  arg: Schema.Struct({}),
  lookup: () =>
    fetchFailure(() => api.integrations.status()).pipe(
      Effect.flatMap(decodeInto(IntegrationsStatus)),
    ),
  keys: () => [sonarKeys("integrations")],
  staleTime: 0,
});

type Lidarr = Status["lidarr"];
type LidarrProfile = Lidarr["qualityProfiles"][number];

const lidarrStateLabel = (state: Lidarr["state"]): string => {
  if (state === "ok") return t("settings.integrations.ok");
  if (state === "unreachable") return t("settings.integrations.unreachable");
  return t("settings.integrations.unconfigured");
};

const detail = (label: string, value: string | null) =>
  value === null ? [] : [h.dt({ class: ui.muted }, label), h.dd({ class: styles.value }, value)];

const serviceCard = (input: {
  readonly service: IntegrationService;
  readonly name: string;
  readonly state: string;
  readonly label: string;
  readonly controls: FormControls;
  readonly body: ReadonlyArray<View<string, never, never> | null>;
}) => {
  const bodyId = `settings-integrations-${input.service}-body`;
  const isOpen = () => input.controls.isExpanded(input.service);
  return h.div(
    {
      class: `panel settings-subpanel ${ui.card} ${styles.service}`,
      "data-service": input.service,
      id: `settings-integrations-${input.service}`,
    },
    h.button(
      {
        type: "button",
        class: `integration-toggle ${styles.serviceToggle}`,
        "aria-expanded": () => (isOpen() ? "true" : "false"),
        "aria-controls": bodyId,
        onClick: () => input.controls.toggleExpanded(input.service),
      },
      h.span({ class: styles.serviceName }, input.name),
      h.span(
        { class: styles.headerMeta },
        h.span({ class: `chip ${ui.badge}`, "data-state": input.state }, input.label),
        h.span(
          { class: `integration-chevron ${styles.chevron}`, "aria-hidden": "true" },
          SvgIcon(chevronDownIcon),
        ),
      ),
    ),
    Show({
      when: isOpen,
      children: () => h.div({ id: bodyId, class: styles.body }, ...input.body),
    }),
  );
};

const pinnedNote = (message = t("settings.integrations.pinned")) =>
  h.small({ class: `muted ${styles.pinned}` }, message);

interface FieldInput {
  readonly id: string;
  readonly label: string;
  readonly secret?: boolean;
  readonly placeholder?: string;
  readonly value: () => string;
  readonly onInput: (value: string) => void;
}

const field = (input: FieldInput) =>
  h.div(
    { class: styles.field },
    h.label({ for: input.id }, input.label),
    h.input({
      class: `input ${ui.input} ${styles.value}`,
      id: input.id,
      type: input.secret === true ? "password" : "text",
      autocomplete: input.secret === true ? "new-password" : "off",
      placeholder: input.placeholder ?? "",
      value: input.value,
      onInput: (event) => input.onInput(event.currentTarget.value),
    }),
  );

const profileSelect = (input: {
  readonly id: string;
  readonly label: string;
  readonly profiles: ReadonlyArray<LidarrProfile>;
  readonly currentId: number;
  readonly value: () => number;
  readonly disabled: boolean;
  readonly onChange: (value: number) => void;
}) => {
  const hasCurrent =
    input.currentId === 0 || input.profiles.some((profile) => profile.id === input.currentId);
  const options: ReadonlyArray<{ readonly id: number; readonly name: string }> = [
    { id: 0, name: t("settings.integrations.profileAuto") },
    ...input.profiles,
    ...(hasCurrent ? [] : [{ id: input.currentId, name: `#${input.currentId}` }]),
  ];
  return h.div(
    { class: styles.field },
    h.label({ for: input.id }, input.label),
    h.select(
      {
        class: `select ${ui.select}`,
        id: input.id,
        disabled: input.disabled,
        value: () => String(input.value()),
        onChange: (event) => {
          const parsed = Number(event.currentTarget.value);
          input.onChange(Number.isInteger(parsed) && parsed >= 0 ? parsed : 0);
        },
      },
      ...options.map((option) => h.option({ value: String(option.id) }, option.name)),
    ),
  );
};

interface FormControls {
  readonly lidarrDraft: () => LidarrDraft;
  readonly editLidarr: (change: Partial<LidarrDraft>) => void;
  readonly lastfmDraft: () => LastfmDraft;
  readonly editLastfm: (change: Partial<LastfmDraft>) => void;
  readonly discogsDraft: () => DiscogsDraft;
  readonly editDiscogs: (change: Partial<DiscogsDraft>) => void;
  readonly searchDraft: () => SearchDraft;
  readonly editSearch: (change: Partial<SearchDraft>) => void;
  readonly listenbrainzDraft: () => ListenbrainzDraft;
  readonly editListenbrainz: (change: Partial<ListenbrainzDraft>) => void;
  readonly lyricsDraft: () => LyricsDraft;
  readonly editLyrics: (change: Partial<LyricsDraft>) => void;
  readonly submit: (input: {
    readonly service: IntegrationService;
    readonly action: IntegrationAction;
  }) => void;
  readonly saving: () => boolean;
  readonly isExpanded: (service: IntegrationService) => boolean;
  readonly toggleExpanded: (service: IntegrationService) => void;
}

const actions = (input: {
  readonly controls: FormControls;
  readonly service: IntegrationService;
  readonly canClear: boolean;
  readonly clearLabel?: string;
}) =>
  h.div(
    { class: styles.row },
    h.button(
      {
        type: "submit",
        class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
        disabled: input.controls.saving,
      },
      t("settings.integrations.save"),
    ),
    input.canClear
      ? h.button(
          {
            type: "button",
            class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
            disabled: input.controls.saving,
            onClick: () => input.controls.submit({ service: input.service, action: "clear" }),
          },
          input.clearLabel ?? t("settings.integrations.clear"),
        )
      : null,
  );

const formFor = (input: {
  readonly controls: FormControls;
  readonly service: IntegrationService;
  readonly canClear: boolean;
  readonly clearLabel?: string;
  readonly children: ReadonlyArray<View<string, never, never> | null>;
}) =>
  h.form(
    {
      class: ui.stack,
      "data-form": input.service,
      onSubmit: (event) => {
        event.preventDefault();
        input.controls.submit({ service: input.service, action: "save" });
      },
    },
    ...input.children,
    actions(input),
  );

const toggleRow = (input: {
  readonly title: string;
  readonly hint?: string;
  readonly checked: () => boolean;
  readonly disabled: () => boolean;
  readonly onChange: (checked: boolean) => void;
}) =>
  h.div(
    { class: `row ${ui.rowBetween}` },
    h.div(
      { class: styles.titleCol },
      h.span(input.title),
      input.hint === undefined ? null : h.small({ class: ui.muted }, input.hint),
    ),
    ToggleSwitch({
      checked: input.checked,
      name: input.title,
      disabled: input.disabled,
      onChange: input.onChange,
    }),
  );

const lidarrBlock = (input: { readonly lidarr: Lidarr; readonly controls: FormControls }) => {
  const { lidarr, controls } = input;
  const configured = lidarr.state !== "unconfigured";
  const showProfiles =
    lidarr.state === "ok" || lidarr.qualityProfileId > 0 || lidarr.metadataProfileId > 0;
  return serviceCard({
    service: "lidarr",
    name: "Lidarr",
    state: lidarr.state,
    label: lidarrStateLabel(lidarr.state),
    controls,
    body: [
      configured
        ? h.dl(
            { class: styles.details },
            ...detail(t("settings.integrations.url"), lidarr.url),
            ...detail(t("settings.integrations.version"), lidarr.version),
            ...detail(t("settings.integrations.rootFolder"), lidarr.rootFolder),
          )
        : h.small({ class: ui.muted }, t("settings.integrations.lidarrSetup")),
      lidarr.detail === null ? null : h.small({ class: ui.error, role: "alert" }, lidarr.detail),
      lidarr.pinned
        ? pinnedNote()
        : formFor({
            controls,
            service: "lidarr",
            canClear: configured,
            children: [
              field({
                id: "integrations-lidarr-url",
                label: t("settings.integrations.url"),
                placeholder: "http://lidarr:8686",
                value: () => controls.lidarrDraft().url,
                onInput: (url) => controls.editLidarr({ url }),
              }),
              field({
                id: "integrations-lidarr-key",
                label: t("settings.integrations.apiKey"),
                secret: true,
                placeholder: configured ? t("settings.integrations.apiKeyKept") : "",
                value: () => controls.lidarrDraft().apiKey,
                onInput: (apiKey) => controls.editLidarr({ apiKey }),
              }),
              field({
                id: "integrations-lidarr-root",
                label: t("settings.integrations.rootFolder"),
                placeholder: t("settings.integrations.rootFolderDefault"),
                value: () => controls.lidarrDraft().rootFolder,
                onInput: (rootFolder) => controls.editLidarr({ rootFolder }),
              }),
              showProfiles
                ? profileSelect({
                    id: "integrations-lidarr-quality",
                    label: t("settings.integrations.qualityProfile"),
                    profiles: lidarr.qualityProfiles,
                    currentId: lidarr.qualityProfileId,
                    value: () => controls.lidarrDraft().qualityProfileId,
                    disabled: lidarr.profilesPinned,
                    onChange: (qualityProfileId) => controls.editLidarr({ qualityProfileId }),
                  })
                : null,
              showProfiles
                ? profileSelect({
                    id: "integrations-lidarr-metadata",
                    label: t("settings.integrations.metadataProfile"),
                    profiles: lidarr.metadataProfiles,
                    currentId: lidarr.metadataProfileId,
                    value: () => controls.lidarrDraft().metadataProfileId,
                    disabled: lidarr.profilesPinned,
                    onChange: (metadataProfileId) => controls.editLidarr({ metadataProfileId }),
                  })
                : null,
              showProfiles && lidarr.profilesPinned
                ? pinnedNote(t("settings.integrations.profilesPinned"))
                : null,
            ],
          }),
    ],
  });
};

const lastfmBlock = (input: {
  readonly lastfm: Status["lastfm"];
  readonly controls: FormControls;
}) => {
  const { lastfm, controls } = input;
  return serviceCard({
    service: "lastfm",
    name: "Last.fm",
    state: lastfm.configured ? "configured" : "unconfigured",
    label: lastfm.configured
      ? t("settings.integrations.configured")
      : t("settings.integrations.unconfigured"),
    controls,
    body: [
      lastfm.configured
        ? null
        : h.small({ class: ui.muted }, t("settings.integrations.lastfmSetup")),
      lastfm.pinned
        ? pinnedNote()
        : formFor({
            controls,
            service: "lastfm",
            canClear: lastfm.configured,
            children: [
              field({
                id: "integrations-lastfm-key",
                label: t("settings.integrations.apiKey"),
                secret: true,
                value: () => controls.lastfmDraft().apiKey,
                onInput: (apiKey) => controls.editLastfm({ apiKey }),
              }),
              field({
                id: "integrations-lastfm-secret",
                label: t("settings.integrations.sharedSecret"),
                secret: true,
                value: () => controls.lastfmDraft().sharedSecret,
                onInput: (sharedSecret) => controls.editLastfm({ sharedSecret }),
              }),
            ],
          }),
    ],
  });
};

const discogsBlock = (input: {
  readonly discogs: Status["discogs"];
  readonly controls: FormControls;
}) => {
  const { discogs, controls } = input;
  return serviceCard({
    service: "discogs",
    name: "Discogs",
    state: discogs.configured ? "configured" : "unconfigured",
    label: discogs.configured
      ? t("settings.integrations.configured")
      : t("settings.integrations.unconfigured"),
    controls,
    body: [
      discogs.configured
        ? null
        : h.small({ class: ui.muted }, t("settings.integrations.discogsSetup")),
      discogs.pinned
        ? pinnedNote()
        : formFor({
            controls,
            service: "discogs",
            canClear: discogs.configured,
            children: [
              field({
                id: "integrations-discogs-token",
                label: t("settings.integrations.discogsToken"),
                secret: true,
                value: () => controls.discogsDraft().token,
                onInput: (token) => controls.editDiscogs({ token }),
              }),
            ],
          }),
    ],
  });
};

const searchBlock = (input: {
  readonly search: Status["search"];
  readonly controls: FormControls;
}) => {
  const { search, controls } = input;
  const activeCount = search.providers.length;
  return serviceCard({
    service: "search",
    name: t("settings.integrations.searchTitle"),
    state: activeCount > 0 ? "ok" : "unconfigured",
    label:
      activeCount > 0
        ? t("settings.integrations.searchEnabled", { count: String(activeCount) })
        : t("settings.integrations.searchDisabled"),
    controls,
    body: [
      h.small({ class: ui.muted }, t("settings.integrations.searchHint")),
      search.pinned
        ? h.div(
            { class: ui.stack },
            h.dl(
              { class: styles.details },
              ...detail(
                t("settings.integrations.searchTitle"),
                search.providers.length > 0
                  ? search.providers.join(", ")
                  : t("settings.integrations.searchDisabled"),
              ),
              ...detail(
                t("settings.integrations.musicbrainzContact"),
                search.musicbrainzContact.length > 0 ? search.musicbrainzContact : null,
              ),
            ),
            pinnedNote(),
          )
        : formFor({
            controls,
            service: "search",
            canClear: true,
            clearLabel: t("settings.integrations.reset"),
            children: [
              toggleRow({
                title: t("settings.integrations.providerDeezer"),
                checked: () => controls.searchDraft().deezer,
                disabled: controls.saving,
                onChange: (deezer) => controls.editSearch({ deezer }),
              }),
              toggleRow({
                title: t("settings.integrations.providerMusicbrainz"),
                checked: () => controls.searchDraft().musicbrainz,
                disabled: controls.saving,
                onChange: (musicbrainz) => controls.editSearch({ musicbrainz }),
              }),
              toggleRow({
                title: t("settings.integrations.providerDiscogs"),
                checked: () => controls.searchDraft().discogs,
                disabled: controls.saving,
                onChange: (discogs) => controls.editSearch({ discogs }),
              }),
              field({
                id: "integrations-musicbrainz-contact",
                label: t("settings.integrations.musicbrainzContact"),
                placeholder: t("settings.integrations.musicbrainzContactPlaceholder"),
                value: () => controls.searchDraft().musicbrainzContact,
                onInput: (musicbrainzContact) => controls.editSearch({ musicbrainzContact }),
              }),
            ],
          }),
    ],
  });
};

const listenbrainzBlock = (input: {
  readonly listenbrainz: Status["listenbrainz"];
  readonly controls: FormControls;
}) => {
  const { listenbrainz, controls } = input;
  return serviceCard({
    service: "listenbrainz",
    name: t("settings.integrations.listenbrainzTitle"),
    state: listenbrainz.recommendationsEnabled ? "ok" : "offline",
    label: listenbrainz.recommendationsEnabled
      ? t("settings.integrations.online")
      : t("settings.integrations.offline"),
    controls,
    body: [
      h.small({ class: ui.muted }, t("settings.integrations.listenbrainzHint")),
      listenbrainz.pinned
        ? h.div(
            { class: ui.stack },
            h.dl(
              { class: styles.details },
              ...detail(t("settings.integrations.listenbrainzApiUrl"), listenbrainz.apiUrl),
              ...detail(t("settings.integrations.listenbrainzLabsUrl"), listenbrainz.labsUrl),
            ),
            pinnedNote(),
          )
        : formFor({
            controls,
            service: "listenbrainz",
            canClear: true,
            clearLabel: t("settings.integrations.reset"),
            children: [
              field({
                id: "integrations-listenbrainz-api",
                label: t("settings.integrations.listenbrainzApiUrl"),
                placeholder: "https://api.listenbrainz.org",
                value: () => controls.listenbrainzDraft().apiUrl,
                onInput: (apiUrl) => controls.editListenbrainz({ apiUrl }),
              }),
              field({
                id: "integrations-listenbrainz-labs",
                label: t("settings.integrations.listenbrainzLabsUrl"),
                placeholder: "https://labs.api.listenbrainz.org",
                value: () => controls.listenbrainzDraft().labsUrl,
                onInput: (labsUrl) => controls.editListenbrainz({ labsUrl }),
              }),
              toggleRow({
                title: t("settings.integrations.recommendationsOnline"),
                hint: t("settings.integrations.recommendationsOnlineHint"),
                checked: () => controls.listenbrainzDraft().recommendationsEnabled,
                disabled: controls.saving,
                onChange: (recommendationsEnabled) =>
                  controls.editListenbrainz({ recommendationsEnabled }),
              }),
            ],
          }),
    ],
  });
};

const lyricsBlock = (input: {
  readonly lyrics: Status["lyrics"];
  readonly controls: FormControls;
}) => {
  const { lyrics, controls } = input;
  return serviceCard({
    service: "lyrics",
    name: t("settings.integrations.lyricsTitle"),
    state: lyrics.online ? "ok" : "offline",
    label: lyrics.online ? t("settings.integrations.online") : t("settings.integrations.offline"),
    controls,
    body: [
      h.small({ class: ui.muted }, t("settings.integrations.lyricsHint")),
      lyrics.pinned
        ? pinnedNote()
        : formFor({
            controls,
            service: "lyrics",
            canClear: true,
            clearLabel: t("settings.integrations.reset"),
            children: [
              toggleRow({
                title: t("settings.integrations.lyricsOnline"),
                checked: () => controls.lyricsDraft().online,
                disabled: controls.saving,
                onChange: (online) => controls.editLyrics({ online }),
              }),
            ],
          }),
    ],
  });
};

export const SettingsIntegrations = component(() =>
  Effect.gen(function* () {
    const status = yield* IntegrationsQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const machine = yield* useMachine(integrationsMachine);
    const expanded = yield* useMachine(expandedMachine);
    const saving = computed(() => machine.matches("Saving"));
    const recheck = () => {
      void run(reactivity.invalidate([sonarKeys("integrations")]));
    };

    return h.section(
      {
        class: `settings-section ${styles.section}`,
        id: "settings-services",
        "aria-labelledby": titleId,
      },
      h.div(
        { class: "settings-section-head" },
        h.div(
          { class: `row ${ui.rowBetween}` },
          h.h2({ id: titleId, class: ui.sectionTitle }, t("settings.integrations.title")),
          h.button(
            {
              type: "button",
              class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
              disabled: () => status().waiting || AsyncResult.isInitial(status()),
              onClick: recheck,
            },
            t("settings.integrations.recheck"),
          ),
        ),
        h.p({ class: `muted ${ui.muted}` }, t("settings.integrations.hint")),
      ),
      () =>
        AsyncResult.match(status(), {
          onInitial: () => SkeletonRows(3),
          onFailure: (failure) =>
            isEndpointUnavailable(failure.cause)
              ? UnavailableNotice({
                  message: t("settings.unavailableOnServer"),
                  waiting: () => status().waiting,
                  onRetry: recheck,
                })
              : LoadError({
                  message: t("settings.integrations.loadFailed"),
                  cause: failure.cause,
                  waiting: () => status().waiting,
                  onRetry: recheck,
                }),
          onSuccess: ({ value }) => {
            const lidarrDraft = () => machine.state().drafts.lidarr ?? lidarrDraftOf(value.lidarr);
            const lastfmDraft = () => machine.state().drafts.lastfm ?? lastfmDraftOf();
            const discogsDraft = () => machine.state().drafts.discogs ?? discogsDraftOf();
            const searchDraft = () => machine.state().drafts.search ?? searchDraftOf(value.search);
            const listenbrainzDraft = () =>
              machine.state().drafts.listenbrainz ?? listenbrainzDraftOf(value.listenbrainz);
            const lyricsDraft = () => machine.state().drafts.lyrics ?? lyricsDraftOf(value.lyrics);
            const controls: FormControls = {
              lidarrDraft,
              editLidarr: (change) =>
                machine.send.EditLidarr({ draft: { ...lidarrDraft(), ...change } }),
              lastfmDraft,
              editLastfm: (change) =>
                machine.send.EditLastfm({ draft: { ...lastfmDraft(), ...change } }),
              discogsDraft,
              editDiscogs: (change) =>
                machine.send.EditDiscogs({ draft: { ...discogsDraft(), ...change } }),
              searchDraft,
              editSearch: (change) =>
                machine.send.EditSearch({ draft: { ...searchDraft(), ...change } }),
              listenbrainzDraft,
              editListenbrainz: (change) =>
                machine.send.EditListenbrainz({ draft: { ...listenbrainzDraft(), ...change } }),
              lyricsDraft,
              editLyrics: (change) =>
                machine.send.EditLyrics({ draft: { ...lyricsDraft(), ...change } }),
              submit: (input) => machine.send.Submit({ current: value, ...input }),
              saving,
              isExpanded: (service) => expanded.value()[service],
              toggleExpanded: (service) => expanded.send.Toggle({ service }),
            };
            return h.div(
              { class: `settings-cards ${styles.cards}` },
              lidarrBlock({ lidarr: value.lidarr, controls }),
              lastfmBlock({ lastfm: value.lastfm, controls }),
              discogsBlock({ discogs: value.discogs, controls }),
              searchBlock({ search: value.search, controls }),
              listenbrainzBlock({ listenbrainz: value.listenbrainz, controls }),
              lyricsBlock({ lyrics: value.lyrics, controls }),
            );
          },
        }),
    );
  }),
);
