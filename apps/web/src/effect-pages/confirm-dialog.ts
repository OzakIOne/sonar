import type { Html } from "@effect/ui/html";
import { AlertDialog } from "@effect/ui-kit";
import { createTranslator } from "@sonar/i18n";

const t = createTranslator("fr");

export interface ConfirmDialogOptions<Msg> {
  readonly key?: string;
  readonly open: boolean;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly cancelLabel?: string;
  readonly tone?: "neutral" | "danger";
  readonly onConfirm: Msg;
  readonly onCancel: Msg;
}

export const ConfirmDialog = <Msg>(h: Html.H<Msg>, options: ConfirmDialogOptions<Msg>) =>
  AlertDialog(h, {
    key: options.key ?? "confirm-dialog",
    props: { open: options.open },
    onEmit: {
      RequestedOpen: () => undefined,
      RequestedClose: () => options.onCancel,
      Settled: () => undefined,
    },
    view: (dialog) =>
      h.div.class("confirm-dialog-host").children(
        dialog.portal(h.dialog.class("confirm-dialog"))?.children(
          dialog.backdrop(h.div.class("confirm-dialog-backdrop")),
          dialog.viewport(h.div.class("confirm-dialog-viewport")).children(
            dialog
              .popup(h.div.class("confirm-dialog-popup"))
              .attr("data-tone", options.tone ?? "neutral")
              .children(
                dialog.title(h.h2.class("confirm-dialog-title")).children(options.title),
                dialog
                  .description(h.p.class("confirm-dialog-description"))
                  .children(options.description),
                h.div.class("confirm-dialog-actions").children(
                  dialog
                    .initialFocus(dialog.close(h.button.class("btn", "btn-secondary")))
                    .children(options.cancelLabel ?? t("ui.confirm.cancel")),
                  h.button
                    .attr("type", "button")
                    .class("btn", options.tone === "danger" ? "btn-danger" : "btn-primary")
                    .on("click", options.onConfirm)
                    .children(options.confirmLabel),
                ),
              ),
          ),
        ),
      ),
  });
