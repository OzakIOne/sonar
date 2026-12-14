import { createTranslator } from "@sonar/i18n";
import { Effect, FiberSet } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { css } from "../design.ts";
import { Toasts } from "../lib/toast.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

const styles = {
  share: css.class({
    display: "flex",
    flexDirection: "column",
    gap: "3",
    padding: "4",
    borderRadius: "md",
    backgroundColor: "surface1",
    borderWidth: "1px",
    borderStyle: "solid",
    borderColor: "borderSubtle",
  }),
  fields: css.class({
    display: "grid",
    gridTemplateColumns: "auto 1fr",
    gap: "2",
    margin: "0",
    fontSize: "sm",
  }),
  code: css.class({
    fontFamily: "mono",
    fontSize: "xs",
    backgroundColor: "surface2",
    paddingInline: "1.5",
    paddingBlock: "0.5",
    borderRadius: "xs",
  }),
};

const expiryFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "short", timeStyle: "short" });

export const expiryLabel = (expiresAt: string): string =>
  t("social.expiresAt", { date: expiryFormat.format(new Date(expiresAt)) });

export const ConsentExplanation = (options: { readonly id: string }) =>
  h.div(
    { class: "social-consent-text" },
    h.h3({ id: options.id }, t("blends.consentTitle")),
    h.p(t("blends.consentBody")),
  );

export const InvitationShare = component(
  (props: {
    readonly invitationId: string;
    readonly path: string;
    readonly expiresAt: string | null;
  }) =>
    Effect.gen(function* () {
      const toasts = yield* Toasts;
      const run = yield* FiberSet.makeRuntime();

      const copyLink = (): void => {
        const origin = typeof window === "undefined" ? "" : window.location.origin;
        void run(
          Effect.tryPromise(() => navigator.clipboard.writeText(`${origin}${props.path}`)).pipe(
            Effect.matchEffect({
              onSuccess: () => toasts.show({ message: t("social.copied"), tone: "success" }),
              onFailure: () => toasts.show({ message: t("social.copyFailed"), tone: "danger" }),
            }),
          ),
        );
      };

      return h.div(
        { class: `invitation-share ${styles.share}` },
        h.dl(
          { class: `invitation-share-fields ${styles.fields}` },
          h.dt(t("social.invitationId")),
          h.dd(h.code({ class: `invitation-share-id ${styles.code}` }, props.invitationId)),
          h.dt(t("social.shareLink")),
          h.dd(h.a({ class: `link ${ui.link}`, href: props.path }, props.path)),
        ),
        props.expiresAt === null
          ? null
          : h.p({ class: `muted ${ui.muted}` }, expiryLabel(props.expiresAt)),
        h.button(
          {
            type: "button",
            class: `btn btn-secondary btn-sm ${ui.btn} ${ui.btnSecondary} ${ui.btnSm}`,
            onClick: copyLink,
          },
          t("social.copyLink"),
        ),
      );
    }),
);
