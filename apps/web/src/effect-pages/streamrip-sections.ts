import { AsyncResult } from "effect/reactivity";
import { h } from "sigil/dom";
import { For } from "sigil/render";
import { t } from "../lib/locale.ts";
import { LoadError, SkeletonRows, ui } from "./page-kit.ts";
import type { DatabaseResponse, DownloadOutcomeSchema, SourcesResponse } from "./streamrip-api.ts";
import { outcomeStatusLabel, sourceLabel } from "./streamrip-forms.ts";
import { streamripStyles as styles } from "./streamrip-styles.ts";

export const outcomeBadgeTone = (status: string): string => {
  switch (status) {
    case "done":
      return styles.badgeDone;
    case "skipped":
      return styles.badgeSkipped;
    case "failed":
      return styles.badgeFailed;
    default:
      return "";
  }
};

export const textField = (options: {
  readonly id: string;
  readonly label: string;
  readonly value: () => string;
  readonly onChange: (value: string) => void;
  readonly type?: "text" | "password";
  readonly placeholder?: string;
  readonly mono?: boolean;
  readonly invalid?: () => boolean;
}) =>
  h.div(
    { class: styles.field },
    h.label({ for: options.id, class: styles.label }, options.label),
    h.input({
      id: options.id,
      type: options.type ?? "text",
      class: `input ${ui.input} ${options.mono === true ? styles.monoControl : styles.control}`,
      autocomplete: "off",
      "aria-invalid":
        options.invalid === undefined
          ? undefined
          : () => (options.invalid?.() === true ? "true" : "false"),
      ...(options.placeholder === undefined ? {} : { placeholder: options.placeholder }),
      value: options.value,
      onInput: (event) => options.onChange(event.currentTarget.value),
    }),
  );

export const selectField = (options: {
  readonly id: string;
  readonly label: string;
  readonly value: () => string;
  readonly choices: ReadonlyArray<{ readonly value: string; readonly label: string }>;
  readonly onChange: (value: string) => void;
}) =>
  h.div(
    { class: styles.field },
    h.label({ for: options.id, class: styles.label }, options.label),
    h.select(
      {
        id: options.id,
        class: `select ${ui.select} ${styles.control}`,
        value: options.value,
        onChange: (event) => options.onChange(event.currentTarget.value),
      },
      ...options.choices.map((choice) => h.option({ value: choice.value }, choice.label)),
    ),
  );

export const toggleField = (options: {
  readonly checked: () => boolean;
  readonly onChange: (checked: boolean) => void;
  readonly label: string;
}) =>
  h.label(
    { class: styles.check },
    h.input({
      type: "checkbox",
      class: styles.checkbox,
      checked: options.checked,
      onChange: (event) => options.onChange(event.currentTarget.checked),
    }),
    h.span(options.label),
  );

export const renderDownloadResults = (
  downloadOutcomes: () => ReadonlyArray<typeof DownloadOutcomeSchema.Type>,
) => {
  const outcomes = downloadOutcomes();
  if (outcomes.length === 0) return null;
  return h.div(
    { class: styles.results },
    h.h3({ class: ui.sectionTitle }, t("streamrip.download.resultTitle")),
    For({
      each: downloadOutcomes,
      key: (outcome) =>
        `${outcome.url}:${outcome.status}:${outcome.id ?? ""}:${String(outcome.files.length)}`,
      children: (outcome) =>
        h.div(
          { class: styles.result },
          h.div(
            { class: styles.resultHead },
            h.span(
              { class: `${ui.badge} ${outcomeBadgeTone(outcome.status)}` },
              outcomeStatusLabel(outcome.status),
            ),
            outcome.source === undefined
              ? null
              : h.span(
                  { class: `muted ${ui.muted}` },
                  [sourceLabel(outcome.source), outcome.mediaType, outcome.id]
                    .filter((part): part is string => part !== undefined)
                    .join(" · "),
                ),
          ),
          h.p({ class: styles.resultUrl, title: outcome.url }, outcome.url),
          outcome.files.length === 0
            ? null
            : h.div(
                { class: styles.filesList },
                h.span({ class: styles.label }, t("streamrip.download.files")),
                ...outcome.files.map((file) =>
                  h.code({ class: `mono ${styles.fileChip}`, title: file }, file),
                ),
              ),
          outcome.error === null
            ? null
            : h.p({ class: `error ${ui.error}`, role: "alert" }, outcome.error),
        ),
    }),
  );
};

export const renderSourcesResult = (current: {
  readonly loading: boolean;
  readonly result: typeof SourcesResponse.Type | null;
}) => {
  if (current.loading) return SkeletonRows(2);
  if (current.result === null) return null;
  return h.div(
    { class: styles.sourceList },
    For({
      each: () => current.result?.sources ?? [],
      key: (status) => status.source,
      children: (status) =>
        h.div(
          {
            class: styles.sourceRow,
            "data-source": status.source,
            "data-status": status.loggedIn ? "connected" : "disconnected",
          },
          h.span({ class: styles.sourceName }, sourceLabel(status.source)),
          h.span(
            { class: `badge ${ui.badge}` },
            h.span(
              { class: status.loggedIn ? styles.statusOn : styles.statusOff },
              status.loggedIn
                ? t("streamrip.sources.connected")
                : t("streamrip.sources.disconnected"),
            ),
          ),
        ),
    }),
  );
};

export const renderDatabase = <E>(options: {
  readonly result: AsyncResult.AsyncResult<typeof DatabaseResponse.Type, E>;
  readonly onRetry: () => void;
}) =>
  AsyncResult.match(options.result, {
    onInitial: () => SkeletonRows(2),
    onFailure: () =>
      LoadError({ message: t("streamrip.database.loadFailed"), onRetry: options.onRetry }),
    onSuccess: ({ value }) => {
      const sections = [
        {
          key: "downloads",
          title: t("streamrip.database.downloads"),
          items: value.downloads.map(
            (item) => `${sourceLabel(item.source)} · ${item.mediaType} · ${item.id}`,
          ),
        },
        {
          key: "failed",
          title: t("streamrip.database.failed"),
          items: value.failed.map(
            (item) => `${sourceLabel(item.source)} · ${item.mediaType} · ${item.id}`,
          ),
        },
        {
          key: "quarantined",
          title: t("streamrip.database.quarantined"),
          items: [...value.quarantined],
        },
      ];
      return h.div(
        { class: styles.threeCol },
        ...sections.map((section) =>
          h.div(
            { class: styles.dbCard },
            h.h3({ class: styles.dbHeading }, `${section.title} (${section.items.length})`),
            section.items.length === 0
              ? h.p({ class: `muted ${ui.muted} ${styles.hint}` }, t("streamrip.database.empty"))
              : h.ul(
                  { class: styles.dbList },
                  ...section.items.map((item) => h.li({ class: styles.dbRow, title: item }, item)),
                ),
          ),
        ),
      );
    },
  });
