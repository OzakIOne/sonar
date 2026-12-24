import { Effect, FiberSet, Schema } from "effect";
import { AsyncResult, Reactivity } from "effect/reactivity";
import { h } from "sigil/dom";
import { Query } from "sigil/query";
import { component } from "sigil/render";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import { decodeInto, fetchFailure, sonarKeys } from "./queries.ts";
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

type Lidarr = typeof IntegrationsStatus.Type.lidarr;

const lidarrStateLabel = (state: Lidarr["state"]): string => {
  if (state === "ok") return t("settings.integrations.ok");
  if (state === "unreachable") return t("settings.integrations.unreachable");
  return t("settings.integrations.unconfigured");
};

const detail = (label: string, value: string | null) =>
  value === null ? [] : [h.dt({ class: ui.muted }, label), h.dd({ class: styles.value }, value)];

const lidarrBlock = (lidarr: Lidarr) =>
  h.div(
    { class: styles.service, "data-service": "lidarr" },
    h.div(
      { class: `row ${ui.rowBetween}` },
      h.span("Lidarr"),
      h.small({ class: ui.muted, "data-state": lidarr.state }, lidarrStateLabel(lidarr.state)),
    ),
    lidarr.state === "unconfigured"
      ? h.small({ class: ui.muted }, t("settings.integrations.lidarrSetup"))
      : h.dl(
          { class: styles.details },
          ...detail(t("settings.integrations.url"), lidarr.url),
          ...detail(t("settings.integrations.version"), lidarr.version),
          ...detail(t("settings.integrations.rootFolder"), lidarr.rootFolder),
        ),
    lidarr.detail === null ? null : h.small({ class: ui.muted }, lidarr.detail),
  );

const lastfmBlock = (configured: boolean) =>
  h.div(
    { class: styles.service, "data-service": "lastfm" },
    h.div(
      { class: `row ${ui.rowBetween}` },
      h.span("Last.fm"),
      h.small(
        { class: ui.muted, "data-state": configured ? "configured" : "unconfigured" },
        configured
          ? t("settings.integrations.configured")
          : t("settings.integrations.unconfigured"),
      ),
    ),
    configured ? null : h.small({ class: ui.muted }, t("settings.integrations.lastfmSetup")),
  );

export const SettingsIntegrations = component(() =>
  Effect.gen(function* () {
    const status = yield* IntegrationsQuery.use(() => ({}));
    const reactivity = yield* Reactivity.Reactivity;
    const run = yield* FiberSet.makeRuntime();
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
            onClick: recheck,
          },
          t("settings.integrations.recheck"),
        ),
      ),
      h.p({ class: `muted ${ui.muted}` }, t("settings.integrations.hint")),
      () =>
        AsyncResult.match(status(), {
          onInitial: () => SkeletonRows(2),
          onFailure: () =>
            LoadError({ message: t("settings.integrations.loadFailed"), onRetry: recheck }),
          onSuccess: ({ value }) =>
            h.div(
              { class: ui.stack },
              lidarrBlock(value.lidarr),
              lastfmBlock(value.lastfm.configured),
            ),
        }),
    );
  }),
);
