import { Dialog } from "@sigil/kit";
import { createTranslator } from "@sonar/i18n";
import { Effect } from "effect";
import { h } from "sigil/dom";
import { component } from "sigil/render";
import { watch, type Accessor } from "sigil/signal";
import { css } from "../design.ts";
import { ui } from "./page-kit.ts";

const t = createTranslator("fr");

export interface ConfirmDialogProps {
  readonly open: Accessor<boolean> | boolean;
  readonly title: string;
  readonly message: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string | undefined;
  readonly danger?: boolean | undefined;
  readonly onConfirm: () => void;
  readonly onCancel: () => void;
}

const styles = {
  title: css.class({
    margin: "0",
    fontSize: "lg",
    fontWeight: "semibold",
  }),
  message: css.class({
    margin: "0",
    marginTop: "2",
    fontSize: "sm",
    color: "fgMuted",
  }),
  actions: css.class({
    display: "flex",
    justifyContent: "flex-end",
    gap: "2",
    marginTop: "5",
  }),
};

export const ConfirmDialog = component((props: ConfirmDialogProps) =>
  Effect.gen(function* () {
    const isOpen = (): boolean =>
      props.open === true || props.open === false ? props.open : props.open();

    const dialog = yield* Dialog.use({
      modal: true,
      defaultOpen: isOpen(),
    });

    watch(() => {
      const open = isOpen();
      if (open !== dialog.open()) dialog.setOpen(open);
    });

    watch(() => {
      const open = dialog.open();
      if (!open && isOpen()) props.onCancel();
    });

    const cancelLabel = props.cancelLabel ?? t("ui.confirm.cancel");
    const tone = props.danger === true ? "danger" : "neutral";

    return h.div(
      { class: "confirm-dialog-host" },
      h.div({
        bind: dialog.backdrop,
        class: `confirm-dialog-backdrop ${ui.dialogBackdrop}`,
      }),
      h.div(
        {
          bind: () => ({ ...dialog.content(), role: "alertdialog" as const }),
          class: `confirm-dialog-popup ${ui.dialogContent}`,
          "data-tone": tone,
        },
        h.h2({ bind: dialog.title, class: `confirm-dialog-title ${styles.title}` }, props.title),
        h.p(
          { bind: dialog.description, class: `confirm-dialog-description ${styles.message}` },
          props.message,
        ),
        h.div(
          { class: `confirm-dialog-actions ${styles.actions}` },
          h.button(
            {
              type: "button",
              bind: () => ({ ...dialog.closeTrigger(), label: cancelLabel }),
              class: `btn btn-secondary ${ui.btn} ${ui.btnSecondary}`,
            },
            cancelLabel,
          ),
          h.button(
            {
              type: "button",
              class: [
                "btn",
                ui.btn,
                props.danger === true
                  ? `btn-danger ${ui.btnDanger}`
                  : `btn-primary ${ui.btnPrimary}`,
              ],
              onClick: () => props.onConfirm(),
            },
            props.confirmLabel,
          ),
        ),
      ),
    );
  }),
);
