import { h } from "sigil/dom";
import { css } from "../design.ts";
import { SvgIcon, ui } from "./page-kit.ts";

const styles = {
  linkRow: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "3",
    padding: "2",
    borderRadius: "sm",
    _hover: { backgroundColor: "surface2" },
  }),
  titleCol: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
    minWidth: "0",
  }),
};

export const SettingsLinkRow = (options: {
  readonly href: string;
  readonly title: string;
  readonly hint: string;
}) =>
  h.a(
    { class: `row settings-link-row ${styles.linkRow}`, href: options.href },
    h.div(
      { class: `title ${styles.titleCol}` },
      h.span(options.title),
      h.small({ class: ui.muted }, options.hint),
    ),
    SvgIcon(["m9 18 6-6-6-6"]),
  );
