import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Event, Machine, State, useMachine } from "sigil/machine";
import { Query } from "sigil/query";
import { component } from "sigil/render";
import { computed } from "sigil/signal";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { showToast } from "../lib/toast.ts";
import { LoadError, SkeletonRows, UnavailableNotice, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, isEndpointUnavailable, sonarKeys } from "./queries.ts";
import { IntegrationsStatus } from "./schemas.ts";

const titleId = "integrations-title";

const styles = {
  service: css.class({ display: "grid", gap: "1" }),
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

type Status = typeof IntegrationsStatus.Type;
type Lidarr = Status["lidarr"];

const Draft = Schema.Struct({
  lidarrUrl: Schema.String,
  lidarrApiKey: Schema.String,
  lidarrRootFolder: Schema.String,
  lastfmApiKey: Schema.String,
  lastfmSharedSecret: Schema.String,
});
type Draft = typeof Draft.Type;

const Service = Schema.Literals(["lidarr", "lastfm"]);
const Action = Schema.Literals(["save", "clear"]);

const IntegrationsState = State({
  Idle: { draft: Schema.NullOr(Draft) },
  Saving: { draft: Draft, service: Service, action: Action },
});

const IntegrationsEvent = Event({
  Edit: { draft: Draft },
  Submit: { draft: Draft, service: Service, action: Action },
  $Saved: {},
  $Failed: {},
});

const draftOf = (status: Status): Draft => ({
  lidarrUrl: status.lidarr.url ?? "",
  lidarrApiKey: "",
  lidarrRootFolder: status.lidarr.rootFolder ?? "",
  lastfmApiKey: "",
  lastfmSharedSecret: "",
});

const lidarrUpdate = (draft: Draft) => {
  const apiKey = draft.lidarrApiKey.trim();
  return {
    url: draft.lidarrUrl.trim(),
    rootFolder: draft.lidarrRootFolder.trim(),
    ...(apiKey.length === 0 ? {} : { apiKey }),
  };
};

const sendChange = (input: {
  readonly draft: Draft;
  readonly service: typeof Service.Type;
  readonly action: typeof Action.Type;
}) => {
  if (input.service === "lidarr") {
    return input.action === "save"
      ? api.integrations.updateLidarr(lidarrUpdate(input.draft))
      : api.integrations.clearLidarr();
  }
  return input.action === "save"
    ? api.integrations.updateLastfm({
        apiKey: input.draft.lastfmApiKey.trim(),
        sharedSecret: input.draft.lastfmSharedSecret.trim(),
      })
    : api.integrations.clearLastfm();
};

const integrationsMachine = Machine.make({
  name: "settings-integrations",
  state: IntegrationsState,
  event: IntegrationsEvent,
  initial: () => IntegrationsState.Idle({ draft: null }),
})
  .on(IntegrationsState.Idle, IntegrationsEvent.Edit, ({ event }) =>
    IntegrationsState.Idle({ draft: event.draft }),
  )
  .on(IntegrationsState.Idle, IntegrationsEvent.Submit, ({ event }) =>
    IntegrationsState.Saving({ draft: event.draft, service: event.service, action: event.action }),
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
  .on(IntegrationsState.Saving, IntegrationsEvent.$Saved, () =>
    IntegrationsState.Idle({ draft: null }),
  )
  .on(IntegrationsState.Saving, IntegrationsEvent.$Failed, ({ state }) =>
    IntegrationsState.Idle({ draft: state.draft }),
  );

const lidarrStateLabel = (state: Lidarr["state"]): string => {
  if (state === "ok") return t("settings.integrations.ok");
  if (state === "unreachable") return t("settings.integrations.unreachable");
  return t("settings.integrations.unconfigured");
};

const detail = (label: string, value: string | null) =>
  value === null ? [] : [h.dt({ class: ui.muted }, label), h.dd({ class: styles.value }, value)];

const header = (input: { readonly name: string; readonly state: string; readonly label: string }) =>
  h.div(
    { class: `row ${ui.rowBetween}` },
    h.span(input.name),
    h.small({ class: ui.muted, "data-state": input.state }, input.label),
  );

const pinnedNote = () =>
  h.small({ class: `muted ${styles.pinned}` }, t("settings.integrations.pinned"));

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

interface FormControls {
  readonly draft: () => Draft;
  readonly edit: (change: Partial<Draft>) => void;
  readonly submit: (input: {
    readonly service: typeof Service.Type;
    readonly action: typeof Action.Type;
  }) => void;
  readonly saving: () => boolean;
}

const actions = (input: {
  readonly controls: FormControls;
  readonly service: typeof Service.Type;
  readonly canClear: boolean;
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
          t("settings.integrations.clear"),
        )
      : null,
  );

const formFor = (input: {
  readonly controls: FormControls;
  readonly service: typeof Service.Type;
  readonly canClear: boolean;
  readonly fields: ReadonlyArray<ReturnType<typeof field>>;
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
    ...input.fields,
    actions(input),
  );

const lidarrBlock = (input: { readonly lidarr: Lidarr; readonly controls: FormControls }) => {
  const { lidarr, controls } = input;
  const configured = lidarr.state !== "unconfigured";
  return h.div(
    { class: styles.service, "data-service": "lidarr" },
    header({ name: "Lidarr", state: lidarr.state, label: lidarrStateLabel(lidarr.state) }),
    configured
      ? h.dl(
          { class: styles.details },
          ...detail(t("settings.integrations.url"), lidarr.url),
          ...detail(t("settings.integrations.version"), lidarr.version),
          ...detail(t("settings.integrations.rootFolder"), lidarr.rootFolder),
        )
      : h.small({ class: ui.muted }, t("settings.integrations.lidarrSetup")),
    lidarr.detail === null ? null : h.small({ class: ui.muted }, lidarr.detail),
    lidarr.pinned
      ? pinnedNote()
      : formFor({
          controls,
          service: "lidarr",
          canClear: configured,
          fields: [
            field({
              id: "integrations-lidarr-url",
              label: t("settings.integrations.url"),
              placeholder: "http://lidarr:8686",
              value: () => controls.draft().lidarrUrl,
              onInput: (value) => controls.edit({ lidarrUrl: value }),
            }),
            field({
              id: "integrations-lidarr-key",
              label: t("settings.integrations.apiKey"),
              secret: true,
              placeholder: configured ? t("settings.integrations.apiKeyKept") : "",
              value: () => controls.draft().lidarrApiKey,
              onInput: (value) => controls.edit({ lidarrApiKey: value }),
            }),
            field({
              id: "integrations-lidarr-root",
              label: t("settings.integrations.rootFolder"),
              placeholder: t("settings.integrations.rootFolderDefault"),
              value: () => controls.draft().lidarrRootFolder,
              onInput: (value) => controls.edit({ lidarrRootFolder: value }),
            }),
          ],
        }),
  );
};

const lastfmBlock = (input: {
  readonly lastfm: Status["lastfm"];
  readonly controls: FormControls;
}) => {
  const { lastfm, controls } = input;
  return h.div(
    { class: styles.service, "data-service": "lastfm" },
    header({
      name: "Last.fm",
      state: lastfm.configured ? "configured" : "unconfigured",
      label: lastfm.configured
        ? t("settings.integrations.configured")
        : t("settings.integrations.unconfigured"),
    }),
    lastfm.configured ? null : h.small({ class: ui.muted }, t("settings.integrations.lastfmSetup")),
    lastfm.pinned
      ? pinnedNote()
      : formFor({
          controls,
          service: "lastfm",
          canClear: lastfm.configured,
          fields: [
            field({
              id: "integrations-lastfm-key",
              label: t("settings.integrations.apiKey"),
              secret: true,
              value: () => controls.draft().lastfmApiKey,
              onInput: (value) => controls.edit({ lastfmApiKey: value }),
            }),
            field({
              id: "integrations-lastfm-secret",
              label: t("settings.integrations.sharedSecret"),
              secret: true,
              value: () => controls.draft().lastfmSharedSecret,
              onInput: (value) => controls.edit({ lastfmSharedSecret: value }),
            }),
          ],
        }),
  );
};

export const SettingsIntegrations = component(() =>
  Effect.gen(function* () {
    const status = yield* IntegrationsQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
    const machine = yield* useMachine(integrationsMachine);
    const saving = computed(() => machine.matches("Saving"));
    const recheck = () => {
      void run(reactivity.invalidate([sonarKeys("integrations")]));
    };

    return h.section(
      { class: `settings-subpanel ${ui.stack}`, "aria-labelledby": titleId },
      h.div(
        { class: `row ${ui.rowBetween}` },
        h.h3({ id: titleId }, t("settings.integrations.title")),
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
      () =>
        AsyncResult.match(status(), {
          onInitial: () => SkeletonRows(2),
          onFailure: (failure) =>
            isEndpointUnavailable(failure.cause)
              ? UnavailableNotice({ message: t("settings.unavailableOnServer"), onRetry: recheck })
              : LoadError({ message: t("settings.integrations.loadFailed"), onRetry: recheck }),
          onSuccess: ({ value }) => {
            const draft = () => machine.state().draft ?? draftOf(value);
            const controls: FormControls = {
              draft,
              edit: (change) => machine.send.Edit({ draft: { ...draft(), ...change } }),
              submit: (input) => machine.send.Submit({ draft: draft(), ...input }),
              saving,
            };
            return h.div(
              { class: ui.stack },
              lidarrBlock({ lidarr: value.lidarr, controls }),
              lastfmBlock({ lastfm: value.lastfm, controls }),
            );
          },
        }),
    );
  }),
);
