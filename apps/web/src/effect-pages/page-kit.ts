import { Cause, Option } from "effect";
import { h } from "sigil/dom";
import type { View } from "sigil/render";
type StaticChild =
  | View<string, never, never>
  | string
  | number
  | true
  | null
  | undefined
  | false
  | (() => StaticChild)
  | readonly StaticChild[];

import { loginRoute } from "../app-route.ts";
import { css } from "../design.ts";
import { t } from "../lib/locale.ts";
import { type ApiFailure, failureFromCause } from "./queries.ts";

const buttonBase = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: "2",
  minHeight: "controlMd",
  paddingInline: "3",
  whiteSpace: "nowrap",
  borderRadius: "sm",
  borderWidth: "1px",
  borderStyle: "solid",
  fontSize: "sm",
  fontWeight: "medium",
  cursor: "pointer",
  _disabled: { opacity: 0.5, cursor: "not-allowed" },
} as const;

const buttonSmall = {
  minHeight: "controlSm",
  paddingInline: "2",
  fontSize: "xs",
} as const;

export const ui = {
  page: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "5",
    maxWidth: "content",
    width: "full",
    marginInline: "auto",
  }),
  pageHead: css.class({
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: "4",
    flexWrap: "wrap",
  }),
  pageTitle: css.class({
    margin: "0",
    fontSize: "xl",
    fontWeight: "semibold",
    letterSpacing: "-0.015em",
    lineHeight: 1.2,
  }),
  pageMeta: css.class({
    margin: "0",
    marginTop: "1",
    fontSize: "sm",
    color: "fgMuted",
  }),
  pageActions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
    compact: { width: "full", "& > .btn:not(.btn-icon)": { flex: "1 1 auto" } },
  }),
  section: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
  }),
  sectionTitle: css.class({
    margin: "0",
    fontSize: "lg",
    fontWeight: "semibold",
  }),
  card: css.class({
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    borderRadius: "md",
    padding: "4",
  }),
  row: css.class({
    display: "flex",
    alignItems: "center",
    gap: "3",
  }),
  rowBetween: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
  }),
  stack: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  grid: css.class({
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(156px, 1fr))",
    gap: "4",
  }),
  tileGrid: css.class({
    marginInline: "-8px",
  }),
  btn: css.class(buttonBase),
  btnPrimary: css.class({
    backgroundColor: "accent",
    borderColor: "accent",
    color: "accentFg",
    _hover: { backgroundColor: "accentHover", borderColor: "accentHover" },
  }),
  btnSecondary: css.class({
    backgroundColor: "surface2",
    borderColor: "border",
    color: "fg",
    _hover: { backgroundColor: "surface3" },
  }),
  btnGhost: css.class({
    backgroundColor: "transparent",
    borderColor: "transparent",
    color: "fgMuted",
    _hover: { backgroundColor: "surface2", color: "fg" },
  }),
  btnDanger: css.class({
    backgroundColor: "dangerSoft",
    borderColor: "danger",
    color: "danger",
    _hover: { backgroundColor: "danger", color: "accentFg" },
  }),
  btnSm: css.class(buttonBase, buttonSmall),
  btnIcon: css.class(buttonBase, buttonSmall, {
    width: "controlSm",
    minWidth: "controlSm",
    paddingInline: "0",
  }),
  input: css.class({
    width: "full",
    minHeight: "controlMd",
    paddingInline: "3",
    paddingBlock: "2",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface1",
    color: "fg",
    fontSize: "sm",
    coarse: { fontSize: "16px" },
  }),
  select: css.class({
    minHeight: "controlMd",
    paddingLeft: "3",
    paddingRight: "8",
    paddingBlock: "1.5",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface1",
    backgroundImage:
      "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%238f96a1' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
    backgroundRepeat: "no-repeat",
    backgroundPosition: "right 10px center",
    backgroundSize: "12px 12px",
    appearance: "none",
    cursor: "pointer",
    color: "fg",
    fontSize: "sm",
    coarse: { fontSize: "16px" },
    _light: {
      backgroundImage:
        "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12' fill='none'%3E%3Cpath d='M3 4.5L6 7.5L9 4.5' stroke='%234a5363' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E\")",
    },
  }),
  textarea: css.class({
    width: "full",
    minHeight: "96px",
    padding: "3",
    borderRadius: "sm",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    backgroundColor: "surface1",
    color: "fg",
    fontSize: "sm",
    coarse: { fontSize: "16px" },
    fontFamily: "mono",
  }),
  label: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1.5",
    fontSize: "xs",
    fontWeight: "medium",
    color: "fgMuted",
  }),
  badge: css.class({
    display: "inline-flex",
    alignItems: "center",
    gap: "1",
    paddingInline: "2",
    paddingBlock: "0.5",
    borderRadius: "full",
    backgroundColor: "surface2",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
    fontSize: "xs",
    color: "fgMuted",
  }),
  link: css.class({
    color: "accent",
    cursor: "pointer",
    backgroundColor: "transparent",
    borderWidth: "0",
    padding: "0",
    fontSize: "sm",
    _hover: { color: "accentHover", textDecoration: "underline" },
  }),
  muted: css.class({
    margin: "0",
    color: "fgMuted",
    fontSize: "sm",
  }),
  error: css.class({
    margin: "0",
    color: "danger",
    fontSize: "sm",
  }),
  truncate: css.class({
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),
  switch: css.class({
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    width: "44px",
    height: "26px",
    padding: "3px",
    borderRadius: "full",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderStrong",
    backgroundColor: "surface3",
    cursor: "pointer",
    flexShrink: 0,
    transitionProperty: "background-color, border-color",
    transitionDuration: "160ms",
    transitionTimingFunction: "ease",
    _hover: { borderColor: "fgMuted" },
    _checked: { backgroundColor: "success", borderColor: "success" },
    _disabled: { opacity: 0.5, cursor: "not-allowed" },
  }),
  switchThumb: css.class({
    display: "block",
    width: "18px",
    height: "18px",
    borderRadius: "full",
    backgroundColor: "fg",
    boxShadow: "s1",
    transitionProperty: "transform, background-color",
    transitionDuration: "180ms",
    transitionTimingFunction: "cubic-bezier(0.2, 0.8, 0.2, 1)",
    _parentChecked: { transform: "translateX(18px)", backgroundColor: "surface1" },
    reducedMotion: { transitionProperty: "background-color" },
  }),
  emptyState: css.class({
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: "2",
    padding: "8",
    textAlign: "center",
    borderRadius: "md",
    borderWidth: "1px",
    borderStyle: "dashed",
    borderColor: "border",
    color: "fgMuted",
  }),
  loadError: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    flexWrap: "wrap",
    paddingInline: "4",
    paddingBlock: "3",
    borderRadius: "sm",
    backgroundColor: "surface2",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderLeftWidth: "3px",
    borderLeftColor: "danger",
  }),
  loadErrorText: css.class({
    margin: "0",
    color: "fg",
    fontSize: "sm",
  }),
  loadErrorBody: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "1",
    minWidth: "0",
    flex: "1 1 200px",
  }),
  loadErrorActions: css.class({
    display: "flex",
    alignItems: "center",
    gap: "2",
    flexWrap: "wrap",
  }),
  unavailableNotice: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    flexWrap: "wrap",
    paddingInline: "4",
    paddingBlock: "3",
    borderRadius: "sm",
    backgroundColor: "surface2",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
  }),
  skeletonList: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
  skeletonRow: css.class({
    height: "controlLg",
    borderRadius: "sm",
    backgroundColor: "surface2",
    animationName: "sonarShimmer",
    animationDuration: "1.4s",
    animationIterationCount: "infinite",
  }),
  skeletonTile: css.class({
    aspectRatio: "1 / 1",
    borderRadius: "sm",
    backgroundColor: "surface2",
    animationName: "sonarShimmer",
    animationDuration: "1.4s",
    animationIterationCount: "infinite",
  }),
  skeletonText: css.class({
    height: "14px",
    marginTop: "2",
    borderRadius: "xs",
    backgroundColor: "surface2",
  }),
  libraryMore: css.class({
    display: "flex",
    justifyContent: "center",
    paddingBlock: "3",
  }),
  icon: css.class({
    width: "iconMd",
    height: "iconMd",
    flexShrink: 0,
  }),
  dialogBackdrop: css.class({
    position: "fixed",
    inset: "0",
    backgroundColor: "scrim",
    zIndex: 50,
    animation: "sonarFadeIn var(--dur-pop) var(--ease-out)",
  }),
  dialogContent: css.class({
    position: "fixed",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    animation: {
      motionSafe: "sonarDialogIn var(--dur-pop) var(--ease-out)",
      reducedMotion: "sonarFadeIn var(--dur-pop) var(--ease-out)",
    },
    width: "min(480px, calc(100vw - 32px))",
    maxHeight: "85dvh",
    overflowY: "auto",
    backgroundColor: "surfaceOverlay",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "border",
    borderRadius: "lg",
    padding: "5",
    boxShadow: "modal",
    zIndex: 51,
  }),
  list: css.class({
    listStyle: "none",
    margin: "0",
    padding: "0",
    display: "flex",
    flexDirection: "column",
    gap: "2",
  }),
};

export const PageHead = (options: {
  readonly title: string | (() => string);
  readonly meta?: string | (() => string) | undefined;
  readonly actions?: StaticChild | undefined;
}) =>
  h.header(
    { class: `page-head ${ui.pageHead}` },
    h.div(
      h.h1({ class: ui.pageTitle }, options.title),
      options.meta === undefined ? null : h.p({ class: ui.pageMeta }, options.meta),
    ),
    options.actions === undefined
      ? null
      : h.div({ class: `page-actions ${ui.pageActions}` }, options.actions),
  );

export const EmptyState = (options: {
  readonly title?: string | undefined;
  readonly text: string;
  readonly action?: StaticChild | undefined;
}) =>
  h.div(
    { class: `empty-state ${ui.emptyState}` },
    options.title === undefined ? null : h.h2(options.title),
    h.p(options.text),
    options.action ?? null,
  );

export const LinkButton = (options: {
  readonly href: string;
  readonly label: string;
  readonly primary?: boolean;
}) =>
  h.a(
    {
      class: [
        "btn",
        ui.btn,
        options.primary === false
          ? `btn-secondary ${ui.btnSecondary}`
          : `btn-primary ${ui.btnPrimary}`,
      ],
      href: options.href,
    },
    options.label,
  );

export const SkeletonRows = (count = 6) =>
  h.div(
    { class: `skeleton-list ${ui.skeletonList}`, "aria-hidden": "true" },
    ...Array.from({ length: count }, () =>
      h.div({ class: `skeleton skeleton-row ${ui.skeletonRow}` }),
    ),
  );

export const SkeletonTiles = (count = 8) =>
  h.div(
    { class: `grid ${ui.grid} ${ui.tileGrid}`, "aria-hidden": "true" },
    ...Array.from({ length: count }, () =>
      h.div(
        { class: "skeleton-tile-group" },
        h.div({ class: `skeleton skeleton-tile ${ui.skeletonTile}` }),
        h.div({ class: `skeleton skeleton-text ${ui.skeletonText}` }),
        h.div({ class: `skeleton skeleton-text ${ui.skeletonText}` }),
      ),
    ),
  );

const failureDetail = (failure: ApiFailure): string => {
  if (failure.status === 401) return t("error.authRequired");
  if (failure.status === 403) return t("error.forbidden");
  if (failure.status === 0) {
    if (failure.code === "invalid_response" && failure.detail.length > 0) return failure.detail;
    return failure.detail.length > 0
      ? `${t("error.network")} (${failure.detail})`
      : t("error.network");
  }
  return failure.detail.length > 0
    ? t("error.httpDetail", { status: String(failure.status), detail: failure.detail })
    : t("error.httpStatus", { status: String(failure.status) });
};

export const LoadError = (options: {
  readonly message: string;
  readonly cause?: Cause.Cause<ApiFailure> | undefined;
  readonly waiting?: (() => boolean) | undefined;
  readonly onRetry?: (() => void) | undefined;
}) => {
  const failure = options.cause === undefined ? Option.none() : failureFromCause(options.cause);
  const unauthorized = Option.isSome(failure) && failure.value.status === 401;
  const detail = Option.isSome(failure) ? failureDetail(failure.value) : null;
  const retryLabel = () => (options.waiting?.() === true ? t("error.retrying") : t("error.retry"));
  return h.div(
    { class: `load-error ${ui.loadError}`, role: "alert" },
    h.div(
      { class: ui.loadErrorBody },
      h.p({ class: `error ${ui.loadErrorText}` }, options.message),
      detail === null ? null : h.p({ class: `muted ${ui.muted}` }, detail),
    ),
    unauthorized || options.onRetry !== undefined
      ? h.div(
          { class: ui.loadErrorActions },
          unauthorized
            ? h.a(
                {
                  class: `btn btn-primary btn-sm ${ui.btnPrimary} ${ui.btnSm}`,
                  href: loginRoute.href(),
                },
                t("error.signIn"),
              )
            : null,
          options.onRetry === undefined
            ? null
            : h.button(
                {
                  type: "button",
                  class: unauthorized
                    ? `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`
                    : `btn btn-secondary btn-sm ${ui.btnSecondary} ${ui.btnSm}`,
                  ...(options.waiting === undefined ? {} : { disabled: options.waiting }),
                  onClick: options.onRetry,
                },
                retryLabel,
              ),
        )
      : null,
  );
};

export const UnavailableNotice = (options: {
  readonly message: string;
  readonly waiting?: (() => boolean) | undefined;
  readonly onRetry?: (() => void) | undefined;
}) =>
  h.div(
    { class: `unavailable-notice ${ui.unavailableNotice}` },
    h.p({ class: `muted ${ui.muted}` }, options.message),
    options.onRetry === undefined
      ? null
      : h.button(
          {
            type: "button",
            class: `btn btn-ghost btn-sm ${ui.btnGhost} ${ui.btnSm}`,
            ...(options.waiting === undefined ? {} : { disabled: options.waiting }),
            onClick: options.onRetry,
          },
          () => (options.waiting?.() === true ? t("error.retrying") : t("error.retry")),
        ),
  );

export const LoadMoreButton = (options: {
  readonly loaded: () => number;
  readonly total: () => number;
  readonly loading: () => boolean;
  readonly onLoadMore: () => void;
}) =>
  h.div(
    { class: `library-more ${ui.libraryMore}`, hidden: () => options.loaded() >= options.total() },
    h.button(
      {
        type: "button",
        class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
        disabled: options.loading,
        onClick: options.onLoadMore,
      },
      () =>
        options.loading()
          ? t("library.loading")
          : t("library.loadMore", { loaded: options.loaded(), total: options.total() }),
    ),
  );

export const ToggleSwitch = (options: {
  readonly checked: () => boolean;
  readonly name: string;
  readonly describedBy?: string | undefined;
  readonly disabled?: (() => boolean) | undefined;
  readonly onChange: (checked: boolean) => void;
}) =>
  h.button(
    {
      type: "button",
      role: "switch",
      class: `ui-switch ${ui.switch}`,
      ...(options.disabled === undefined ? {} : { disabled: options.disabled }),
      "aria-checked": () => (options.checked() ? "true" : "false"),
      "aria-label": options.name,
      "aria-describedby": options.describedBy,
      onClick: () => options.onChange(!options.checked()),
    },
    h.span({
      class: `ui-switch-thumb ${ui.switchThumb}`,
    }),
  );

export const SvgIcon = (paths: ReadonlyArray<string>, filled = false) =>
  h.el(
    "svg",
    {
      class: `icon ${ui.icon}`,
      "aria-hidden": "true",
      viewBox: "0 0 24 24",
      fill: filled ? "currentColor" : "none",
      stroke: filled ? "none" : "currentColor",
      "stroke-width": filled ? undefined : "2",
      "stroke-linecap": filled ? undefined : "round",
      "stroke-linejoin": filled ? undefined : "round",
    },
    ...paths.map((d) => h.el("path", { d })),
  );

export const PlayIcon = () =>
  SvgIcon(["M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z"], true);
