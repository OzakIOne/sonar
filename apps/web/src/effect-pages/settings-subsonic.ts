import { Command, Component, Query, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Redacted, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ShowToast } from "../lib/toast.ts";
import { ConfirmDialog } from "./confirm-dialog.ts";
import { LoadError, SkeletonRows } from "./page-kit.ts";
import { ApiFailure, decodeInto, fetchFailure } from "./queries.ts";
import { SubsonicPassword, SubsonicSettings } from "./schemas.ts";

const t = createTranslator("fr");
const titleId = "subsonic-title";
const passwordId = "subsonic-password";
const createdFormat = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeStyle: "short" });

const formatCreatedAt = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : createdFormat.format(date);
};

export const SettingsSubsonicMessage = UiSchema.TaggedEnum({
  ClickedGenerate: {},
  ClickedRevoke: {},
  ConfirmedRegenerate: {},
  ConfirmedRevoke: {},
  CancelledConfirm: {},
  ClickedCopy: {},
  ClickedRetry: {},
  Generated: { password: Schema.Redacted(Schema.String) },
  FailedGenerate: {},
  Revoked: {},
  FailedRevoke: {},
  Copied: {},
  FailedCopy: {},
});

class SubsonicSettingsQuery extends Query.Service<SubsonicSettingsQuery>()(
  "sonar/web/SubsonicSettings",
  {
    args: {},
    success: SubsonicSettings,
    error: ApiFailure,
    staleTime: "0 millis",
  },
) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.subsonic.settings()).pipe(Effect.flatMap(decodeInto(SubsonicSettings))),
  );
}

class PageOrigin extends Query.Service<PageOrigin>()("sonar/web/PageOrigin", {
  args: {},
  success: Schema.String,
  staleTime: "Infinity",
}) {
  static readonly layer = this.toLayer(() =>
    Effect.sync(() => (typeof window === "undefined" ? "" : window.location.origin)),
  );
}

export class GenerateSubsonicPassword extends Command.Service<GenerateSubsonicPassword>()(
  "sonar/web/GenerateSubsonicPassword",
  {
    args: {},
    success: SettingsSubsonicMessage,
    invalidates: () => [SubsonicSettingsQuery.entry({})],
  },
) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.subsonic.rotate()).pipe(
      Effect.flatMap(decodeInto(SubsonicPassword)),
      Effect.match({
        onSuccess: (generated) =>
          SettingsSubsonicMessage.Generated({ password: Redacted.make(generated.password) }),
        onFailure: () => SettingsSubsonicMessage.FailedGenerate(),
      }),
    ),
  );
}

export class RevokeSubsonicPassword extends Command.Service<RevokeSubsonicPassword>()(
  "sonar/web/RevokeSubsonicPassword",
  {
    args: {},
    success: SettingsSubsonicMessage,
    invalidates: () => [SubsonicSettingsQuery.entry({})],
  },
) {
  static readonly layer = this.toLayer(() =>
    fetchFailure(() => api.subsonic.revoke()).pipe(
      Effect.match({
        onSuccess: () => SettingsSubsonicMessage.Revoked(),
        onFailure: () => SettingsSubsonicMessage.FailedRevoke(),
      }),
    ),
  );
}

class RetrySubsonicSettings extends Command.Service<RetrySubsonicSettings>()(
  "sonar/web/RetrySubsonicSettings",
  {
    args: {},
    invalidates: () => [SubsonicSettingsQuery.entry({})],
  },
) {
  static readonly layer = this.toLayer(() => Effect.void);
}

export const CopySubsonicPassword = Command.make(
  "CopySubsonicPassword",
  { args: { password: Schema.Redacted(Schema.String) } },
  ({ password }) =>
    Effect.tryPromise(() => navigator.clipboard.writeText(Redacted.value(password))).pipe(
      Effect.match({
        onSuccess: () => SettingsSubsonicMessage.Copied(),
        onFailure: () => SettingsSubsonicMessage.FailedCopy(),
      }),
    ),
);

const Confirming = Schema.NullOr(Schema.Literals(["regenerate", "revoke"]));

export const SettingsSubsonic = Html.component({
  name: "SettingsSubsonic",
  model: Schema.Struct({
    password: Schema.NullOr(Schema.Redacted(Schema.String)),
    confirming: Confirming,
  }),
  message: SettingsSubsonicMessage,
  restore: false,
  queries: {
    settings: { query: SubsonicSettingsQuery, args: () => ({}) },
    origin: { query: PageOrigin, args: () => ({}) },
  },
})
  .make({
    init: () => ({ password: null, confirming: null }),
    update: {
      ClickedGenerate: ($) => {
        const settings = $.queries.settings;
        if (AsyncResult.isSuccess(settings) && settings.value.configured) {
          return $.evolve({ confirming: "regenerate" });
        }
        return $.evolve({ password: null }).run(GenerateSubsonicPassword.make({}));
      },
      ClickedRevoke: ($) => $.evolve({ confirming: "revoke" }),
      ConfirmedRegenerate: ($) =>
        $.evolve({ password: null, confirming: null }).run(GenerateSubsonicPassword.make({})),
      ConfirmedRevoke: ($) =>
        $.evolve({ password: null, confirming: null }).run(RevokeSubsonicPassword.make({})),
      CancelledConfirm: ($) => $.evolve({ confirming: null }),
      ClickedCopy: ($) =>
        $.model.password === null
          ? $.model
          : $.run(CopySubsonicPassword.make({ password: $.model.password })),
      ClickedRetry: ($) => $.run(RetrySubsonicSettings.make({})),
      Generated: ($, { password }) =>
        $.evolve({ password }).run(
          ShowToast.make({ message: t("settings.subsonic.generated"), tone: "success" }),
        ),
      FailedGenerate: ($) =>
        $.run(ShowToast.make({ message: t("settings.subsonic.generateFailed"), tone: "danger" })),
      Revoked: ($) =>
        $.evolve({ password: null }).run(
          ShowToast.make({ message: t("settings.subsonic.revoked"), tone: "success" }),
        ),
      FailedRevoke: ($) =>
        $.run(ShowToast.make({ message: t("settings.subsonic.revokeFailed"), tone: "danger" })),
      Copied: ($) =>
        $.run(ShowToast.make({ message: t("settings.subsonic.copied"), tone: "success" })),
      FailedCopy: ($) =>
        $.run(ShowToast.make({ message: t("settings.subsonic.copyFailed"), tone: "danger" })),
    },
    view: (h, model) => {
      const origin = AsyncResult.isSuccess(h.queries.origin) ? h.queries.origin.value : "";
      const busy = h.isRunning(GenerateSubsonicPassword) || h.isRunning(RevokeSubsonicPassword);
      return h.section
        .class("panel settings-subpanel")
        .attr("aria-labelledby", titleId)
        .children(
          h.h3.attr("id", titleId).children(t("settings.subsonic.title")),
          h.p.class("muted").children(t("settings.subsonic.hint")),
          AsyncResult.match(h.queries.settings, {
            onInitial: () => SkeletonRows(h, 2),
            onFailure: () =>
              LoadError(h, {
                message: t("settings.subsonic.loadFailed"),
                retry: SettingsSubsonicMessage.ClickedRetry(),
              }),
            onSuccess: ({ value: current }) => [
              h.dl.class("settings-subsonic-details").children(
                h.dt(t("settings.subsonic.server")),
                h.dd.class("mono").children(origin),
                h.dt(t("settings.subsonic.username")),
                h.dd.class("mono").children(current.username),
                h.dt(t("settings.subsonic.password")),
                h.dd(
                  h.span.attr("role", "status").children(
                    current.configured && current.createdAt !== null
                      ? t("settings.subsonic.createdAt", {
                          date: formatCreatedAt(current.createdAt),
                        })
                      : t("settings.subsonic.notConfigured"),
                  ),
                ),
                model.password !== null && [
                  h.dt(t("settings.subsonic.newPassword")),
                  h.dd
                    .class("settings-subsonic-secret")
                    .children(
                      h.code
                        .class("mono")
                        .attr("id", passwordId)
                        .children(Redacted.value(model.password)),
                      h.button
                        .class("btn btn-secondary btn-sm")
                        .attr("type", "button")
                        .disabled(h.isRunning(CopySubsonicPassword))
                        .on("click", SettingsSubsonicMessage.ClickedCopy())
                        .children(t("settings.subsonic.copy")),
                    ),
                ],
              ),
              model.password !== null &&
                h.p.class("settings-subsonic-warning").children(t("settings.subsonic.onceWarning")),
              h.div.class("actions").children(
                h.button
                  .class(current.configured ? "btn btn-secondary btn-sm" : "btn btn-primary btn-sm")
                  .attr("type", "button")
                  .disabled(busy)
                  .on("click", SettingsSubsonicMessage.ClickedGenerate())
                  .children(
                    current.configured
                      ? t("settings.subsonic.regenerate")
                      : t("settings.subsonic.generate"),
                  ),
                current.configured &&
                  h.button
                    .class("btn btn-danger btn-sm")
                    .attr("type", "button")
                    .disabled(busy)
                    .on("click", SettingsSubsonicMessage.ClickedRevoke())
                    .children(t("settings.subsonic.revoke")),
              ),
            ],
          }),
          ConfirmDialog(h, {
            key: "subsonic-confirm",
            open: model.confirming !== null,
            title:
              model.confirming === "revoke"
                ? t("settings.subsonic.revokeTitle")
                : t("settings.subsonic.regenerateTitle"),
            description:
              model.confirming === "revoke"
                ? t("settings.subsonic.revokeDescription")
                : t("settings.subsonic.regenerateDescription"),
            confirmLabel:
              model.confirming === "revoke"
                ? t("settings.subsonic.confirmRevoke")
                : t("settings.subsonic.confirmRegenerate"),
            tone: "danger",
            onConfirm:
              model.confirming === "revoke"
                ? SettingsSubsonicMessage.ConfirmedRevoke()
                : SettingsSubsonicMessage.ConfirmedRegenerate(),
            onCancel: SettingsSubsonicMessage.CancelledConfirm(),
          }),
        );
    },
  })
  .pipe(
    Component.provide(
      Layer.mergeAll(
        SubsonicSettingsQuery.layer,
        PageOrigin.layer,
        GenerateSubsonicPassword.layer,
        RevokeSubsonicPassword.layer,
        RetrySubsonicSettings.layer,
      ),
    ),
  );
