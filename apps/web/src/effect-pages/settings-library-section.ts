import { Effect, Schema } from "effect";
import { h } from "sigil/dom";
import { useMachine, valueMachine } from "sigil/machine";
import { Show, component } from "sigil/render";
import { importsRoute, offlineRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { t } from "../lib/locale.ts";
import type { SettingsItemId } from "../lib/settings-search.ts";
import { showToast } from "../lib/toast.ts";
import { ui } from "./page-kit.ts";
import { fetchFailure } from "./queries.ts";
import { SettingsIntegrations } from "./settings-integrations.ts";
import { SettingsLibraryPaths } from "./settings-library-paths.ts";
import { SettingsLinkRow } from "./settings-link-row.ts";

const styles = {
  section: css.class({ display: "flex", flexDirection: "column", gap: "3" }),
  titleCol: css.class({ display: "flex", flexDirection: "column", gap: "0.5", minWidth: "0" }),
};

const triggerJsonDownload = <Dump>(dump: Dump): void => {
  const doc = globalThis.document;
  if (doc === undefined || globalThis.URL?.createObjectURL === undefined) return;
  const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = doc.createElement("a");
  anchor.href = url;
  anchor.download = `sonar-export-${new Date().toISOString().slice(0, 10)}.json`;
  anchor.click();
  URL.revokeObjectURL(url);
};

const exportLibraryMachine = valueMachine({
  name: "settings-export-library",
  schema: Schema.Null,
  initial: null,
  task: {
    input: Schema.Void,
    success: Schema.Void,
    error: Schema.Never,
    run: () =>
      fetchFailure(() => api.library.export()).pipe(
        Effect.tap((dump) => Effect.sync(() => triggerJsonDownload(dump))),
        Effect.flatMap(() =>
          showToast({ message: t("settings.library.exportDone"), tone: "success" }).pipe(
            Effect.asVoid,
          ),
        ),
        Effect.catch(() =>
          showToast({ message: t("settings.library.exportFailed"), tone: "danger" }).pipe(
            Effect.asVoid,
          ),
        ),
      ),
  },
});

export const SettingsLibrarySection = component(
  (props: { readonly visible: () => ReadonlySet<SettingsItemId> }) =>
    Effect.gen(function* () {
      const visible = props.visible;
      const exportTask = yield* useMachine(exportLibraryMachine);
      return h.div(
        { class: `settings-section ${styles.section}` },
        h.h2({ class: ui.sectionTitle }, t("settings.library")),
        h.div(
          { class: `panel ${ui.card} ${ui.stack}` },
          Show({
            when: () => visible().has("library.paths"),
            children: () => SettingsLibraryPaths(),
          }),
          Show({
            when: () => visible().has("library.integrations"),
            children: () => SettingsIntegrations(),
          }),
          Show({
            when: () => visible().has("library.imports"),
            children: () =>
              SettingsLinkRow({
                href: importsRoute.href(),
                title: t("settings.library.imports"),
                hint: t("settings.library.importsHint"),
              }),
          }),
          Show({
            when: () => visible().has("library.offline"),
            children: () =>
              SettingsLinkRow({
                href: offlineRoute.href(),
                title: t("settings.library.offline"),
                hint: t("settings.library.offlineHint"),
              }),
          }),
          Show({
            when: () => visible().has("library.export"),
            children: () =>
              h.div(
                { class: `row ${ui.rowBetween}` },
                h.div(
                  { class: `title ${styles.titleCol}` },
                  h.span(t("settings.library.export")),
                  h.small({ class: ui.muted }, t("settings.library.exportHint")),
                ),
                h.button(
                  {
                    class: `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                    type: "button",
                    disabled: exportTask.running,
                    onClick: () => exportTask.run(),
                  },
                  t("settings.library.exportAction"),
                ),
              ),
          }),
        ),
      );
    }),
);
