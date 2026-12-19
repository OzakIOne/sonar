import { createTranslator } from "@sonar/i18n";
import { h } from "sigil/dom";
import { Show } from "sigil/render";
import type { Accessor } from "sigil/signal";
import { css } from "../design.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

const noticeClass = css.class({ margin: "0", fontSize: "sm", color: "warning" });

export const MissingTracksNotice = (props: { readonly count: Accessor<number> }) =>
  Show({
    when: () => props.count() > 0,
    children: () =>
      h.p({ class: `missing-tracks-notice panel ${ui.card} ${noticeClass}`, role: "status" }, () =>
        props.count() === 1
          ? t("home.missingOne")
          : t("home.missingMany", { count: String(props.count()) }),
      ),
  });
