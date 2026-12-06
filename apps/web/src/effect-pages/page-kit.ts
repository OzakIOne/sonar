import type { View } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";

const t = createTranslator("fr");

export const PageHead = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly title: string;
    readonly meta?: string | undefined;
    readonly actions?: View.Input<Msg>;
  },
) =>
  h.header
    .class("page-head")
    .children(
      h.div.children(
        h.h1(options.title),
        options.meta !== undefined && options.meta.length > 0 && h.p.children(options.meta),
      ),
      options.actions !== undefined && h.div.class("page-actions").children(options.actions),
    );

export const EmptyState = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly title?: string | undefined;
    readonly text: string;
    readonly action?: View.Input<Msg>;
  },
) =>
  h.div
    .class("empty-state")
    .children(
      options.title !== undefined && h.h2(options.title),
      h.p(options.text),
      options.action,
    );

export const LinkButton = <Msg>(
  h: Html.H<Msg>,
  options: { readonly href: string; readonly label: string; readonly primary?: boolean },
) =>
  h.a
    .class("btn", options.primary === false ? "btn-secondary" : "btn-primary")
    .attr("href", options.href)
    .children(options.label);

export const SkeletonRows = <Msg>(h: Html.H<Msg>, count = 6) =>
  h.div
    .class("skeleton-list")
    .attr("aria-hidden", "true")
    .children(
      Array.from({ length: count }, (_, index) =>
        h.div.key(String(index)).class("skeleton skeleton-row"),
      ),
    );

export const SkeletonTiles = <Msg>(h: Html.H<Msg>, count = 8) =>
  h.div
    .class("grid")
    .attr("aria-hidden", "true")
    .children(
      Array.from({ length: count }, (_, index) =>
        h.div
          .key(String(index))
          .class("skeleton-tile-group")
          .children(
            h.div.class("skeleton skeleton-tile"),
            h.div.class("skeleton skeleton-text skeleton-text--title"),
            h.div.class("skeleton skeleton-text skeleton-text--meta"),
          ),
      ),
    );

export const LoadError = <Msg>(
  h: Html.H<Msg>,
  options: { readonly message: string; readonly retry?: Msg | undefined },
) =>
  h.div
    .class("load-error")
    .attr("role", "alert")
    .children(
      h.p.class("error").children(options.message),
      options.retry !== undefined &&
        h.button
          .attr("type", "button")
          .class("btn btn-secondary btn-sm")
          .on("click", options.retry)
          .children(t("error.retry")),
    );

export const LoadMoreButton = <Msg>(
  h: Html.H<Msg>,
  options: {
    readonly loaded: number;
    readonly total: number;
    readonly more: "End" | "Available" | "Loading" | "Failed";
    readonly onLoadMore: Msg;
  },
) =>
  options.loaded < options.total &&
  h.div.class("library-more").children(
    h.button
      .attr("type", "button")
      .class("btn", "btn-secondary")
      .disabled(options.more === "Loading")
      .on("click", options.onLoadMore)
      .children(
        options.more === "Loading"
          ? t("library.loading")
          : t("library.loadMore", { loaded: options.loaded, total: options.total }),
      ),
  );

export const PlayIcon = <Msg>(h: Html.H<Msg>) =>
  h.svg
    .class("icon")
    .attrs({ viewBox: "0 0 24 24", fill: "currentColor", "aria-hidden": "true" })
    .children(
      h.path.attr(
        "d",
        "M8 5.5v13a1 1 0 0 0 1.5.86l10.5-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z",
      ),
    );
