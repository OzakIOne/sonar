import { Command, Component, UiSchema, Validation } from "@effect/ui";
import { Html, HtmlFiles } from "@effect/ui/html";
import type { MessageKey } from "@sonar/i18n";
import { createTranslator } from "@sonar/i18n";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { AsyncResult } from "effect/reactivity";
import { api } from "../lib/client.ts";
import { ApiFailure, ScrobblingSettings, apiFailure, settingsLayer } from "./queries.ts";

const t = createTranslator("fr");

const translate = (key: MessageKey): string => t(key);

const errorText = (error: ApiFailure, fallback: string): string =>
  error.status === 0 ? fallback : `${error.code} — ${error.detail}`;

const tooLong = (field: string, max: number) => `${field} vaut au plus ${max} caractères.`;

export const ScrobblingValidation = Validation.make(
  {
    token: {
      value: Schema.Redacted(Schema.String),
      required: "Colle ton token ListenBrainz.",
      rules: [
        [
          (token) => Redacted.value(token).trim().length > 0,
          "Le token ListenBrainz ne peut pas être vide.",
        ],
        [
          (token) => Redacted.value(token).trim().length <= 512,
          () => tooLong("Le token ListenBrainz", 512),
        ],
      ],
    },
  },
  { mode: "onBlur" },
);

export const SettingsPageMessage = UiSchema.TaggedEnum({
  UpdatedToken: { token: Schema.Redacted(Schema.String) },
  BlurredToken: {},
  SubmittedToken: {},
  ClickedToggleScrobbling: {},
  ClickedClearToken: {},
  ClickedConnectLastfm: {},
  ClickedDisconnectLastfm: {},
  ClickedExport: {},
  SucceededSaveScrobbling: {},
  FailedSaveScrobbling: { message: Schema.String },
  CompletedLastfmStart: {},
  FailedConnectLastfm: { message: Schema.String },
  FailedDisconnectLastfm: { message: Schema.String },
  FailedExport: { message: Schema.String },
  CompletedExport: {},
});

export class SaveScrobblingSettings extends Command.Service<SaveScrobblingSettings>()(
  "sonar/web/SaveScrobblingSettings",
  {
    args: {
      enabled: Schema.optional(Schema.Boolean),
      listenbrainzToken: Schema.optional(Schema.NullOr(Schema.Redacted(Schema.String))),
    },
    success: SettingsPageMessage,
    invalidates: () => [ScrobblingSettings.entry({})],
  },
) {
  static readonly layer = this.toLayer((body) =>
    Effect.tryPromise({
      try: () =>
        api.scrobbles.updateSettings({
          ...(body.enabled === undefined ? {} : { enabled: body.enabled }),
          ...(body.listenbrainzToken === undefined
            ? {}
            : {
                listenbrainzToken:
                  body.listenbrainzToken === null ? null : Redacted.value(body.listenbrainzToken),
              }),
        }),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: () => SettingsPageMessage.SucceededSaveScrobbling(),
        onFailure: (error) =>
          SettingsPageMessage.FailedSaveScrobbling({
            message: errorText(error, "Échec de l'enregistrement"),
          }),
      }),
    ),
  );
}

export class ConnectLastfm extends Command.Service<ConnectLastfm>()("sonar/web/ConnectLastfm", {
  args: {},
  success: SettingsPageMessage,
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: () => api.scrobbles.lastfmStart(),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: (start) => {
          window.location.assign(start.url);
          return SettingsPageMessage.CompletedLastfmStart();
        },
        onFailure: (error) =>
          SettingsPageMessage.FailedConnectLastfm({
            message: errorText(error, "Connexion Last.fm impossible"),
          }),
      }),
    ),
  );
}

export class DisconnectLastfm extends Command.Service<DisconnectLastfm>()(
  "sonar/web/DisconnectLastfm",
  {
    args: {},
    success: SettingsPageMessage,
    invalidates: () => [ScrobblingSettings.entry({})],
  },
) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: () => api.scrobbles.lastfmDisconnect(),
      catch: apiFailure,
    }).pipe(
      Effect.match({
        onSuccess: () => SettingsPageMessage.SucceededSaveScrobbling(),
        onFailure: (error) =>
          SettingsPageMessage.FailedDisconnectLastfm({
            message: errorText(error, "Déconnexion Last.fm impossible"),
          }),
      }),
    ),
  );
}

export class ExportLibrary extends Command.Service<ExportLibrary>()("sonar/web/ExportLibrary", {
  args: {},
  success: SettingsPageMessage,
}) {
  static readonly layer = this.toLayer(() =>
    Effect.tryPromise({
      try: () => api.library.export(),
      catch: apiFailure,
    }).pipe(
      Effect.flatMap((dump) =>
        HtmlFiles.download(
          new File(
            [JSON.stringify(dump, null, 2)],
            `sonar-export-${new Date().toISOString().slice(0, 10)}.json`,
            {
              type: "application/json",
            },
          ),
        ),
      ),
      Effect.match({
        onSuccess: () => SettingsPageMessage.CompletedExport(),
        onFailure: (error) =>
          SettingsPageMessage.FailedExport({
            message: errorText(error, "Export impossible"),
          }),
      }),
    ),
  );
}

const PageLink = <M>(h: Html.H<M>, href: string, label: string) =>
  h.a.attr("href", href).children(label);

const SettingsPageDef = Html.component({
  name: "SettingsPage",
  model: Schema.Struct({
    form: ScrobblingValidation.State,
    message: Schema.String,
    notice: Schema.String,
  }),
  message: SettingsPageMessage,
  restore: false,
  queries: { status: { query: ScrobblingSettings, args: () => ({}) } },
});

const SettingsPageNoDeps = SettingsPageDef.make({
  init: () => ({
    form: ScrobblingValidation.init({ token: Redacted.make("") }),
    message: "",
    notice: "",
  }),
  update: {
    UpdatedToken: ($, { token }) => ({
      ...$.model,
      form: ScrobblingValidation.change($.model.form, "token", token),
      message: "",
    }),
    BlurredToken: ($) => ({ ...$.model, form: ScrobblingValidation.blur($.model.form, "token") }),
    SubmittedToken: ($) => {
      const form = ScrobblingValidation.submit($.model.form);
      return Option.match(ScrobblingValidation.validate(form).value, {
        onNone: () => ({ ...$.model, form }),
        onSome: ({ token }) =>
          $.evolve({ form }).run(
            SaveScrobblingSettings.make({
              listenbrainzToken: Redacted.make(Redacted.value(token).trim()),
            }),
          ),
      });
    },
    ClickedToggleScrobbling: ($) => {
      const status = $.queries.status;
      if (!AsyncResult.isSuccess(status)) return $.model;
      return $.run(SaveScrobblingSettings.make({ enabled: !status.value.enabled }));
    },
    ClickedClearToken: ($) => $.run(SaveScrobblingSettings.make({ listenbrainzToken: null })),
    ClickedConnectLastfm: ($) => $.run(ConnectLastfm.make()),
    ClickedDisconnectLastfm: ($) => $.run(DisconnectLastfm.make()),
    ClickedExport: ($) => $.run(ExportLibrary.make()),
    SucceededSaveScrobbling: ($) => ({
      ...$.model,
      form: ScrobblingValidation.init({ token: Redacted.make("") }),
      message: "",
      notice: "Enregistré.",
    }),
    CompletedExport: ($) => $.model,
    CompletedLastfmStart: ($) => $.model,
    FailedSaveScrobbling: ($, { message }) => $.evolve({ message, notice: "" }),
    FailedConnectLastfm: ($, { message }) => $.evolve({ message, notice: "" }),
    FailedDisconnectLastfm: ($, { message }) => $.evolve({ message, notice: "" }),
    FailedExport: ($, { message }) => $.evolve({ message, notice: "" }),
  },
  view: (h, model) => {
    const tokenField = ScrobblingValidation.validate(model.form).fields.token;
    const tokenErrors = tokenField._tag === "Invalid" ? tokenField.errors : [];
    return h.section(
      h.h1(translate("nav.settings")),
      h.p
        .class("sub")
        .children(
          "Le scrobble est opt-in. Les tokens sont chiffrés côté serveur et ne sont jamais renvoyés au client.",
        ),
      model.message.length > 0 && h.p.class("error").children(model.message),
      model.notice.length > 0 && h.p.class("muted").children(model.notice),
      h.h2("Données"),
      h.div
        .class("panel")
        .children(
          h.p
            .class("muted")
            .children(
              "Export JSON des facettes, tags, assertions, playlists et vues. Les fichiers audio ne sont pas inclus.",
            ),
          h.button
            .class("btn btn-primary")
            .attr("type", "button")
            .on("click", SettingsPageMessage.ClickedExport())
            .children("Exporter la bibliothèque"),
        ),
      h.h2("Navigation"),
      h.div
        .class("panel nav-list")
        .children(
          PageLink(h, "/artists", "Artistes"),
          PageLink(h, "/tags", "Tags"),
          PageLink(h, "/query", "Requête"),
          PageLink(h, "/queue", "File d'attente"),
          PageLink(h, "/offline", "Hors-ligne"),
          PageLink(h, "/imports", "Imports"),
        ),
      AsyncResult.match(h.queries.status, {
        onInitial: () => h.p.class("muted").children(translate("player.loading")),
        onFailure: () => h.p.class("error").children("Réglages indisponibles"),
        onSuccess: ({ value: current }) => [
          h.h2("Scrobble"),
          h.div.class("panel").children(
            h.div.class("row").children(
              h.div
                .class("title")
                .children(
                  h.span(translate("settings.scrobbling")),
                  h.small("Active l'envoi vers les services connectés."),
                ),
              h.button
                .class("btn btn-primary")
                .attr("type", "button")
                .on("click", SettingsPageMessage.ClickedToggleScrobbling())
                .children(current.enabled === true ? "Désactiver" : "Activer"),
            ),
            h.div
              .class("row")
              .children(
                h.div
                  .class("title")
                  .children(
                    h.span("En attente"),
                    h.small(
                      current.lastDeliveredAt == null
                        ? "Aucun envoi réussi pour l'instant."
                        : `Dernier envoi : ${current.lastDeliveredAt}`,
                    ),
                  ),
                h.span.class("mono").children(String(current.pendingScrobbles ?? 0)),
              ),
          ),
          h.h2("ListenBrainz"),
          h.form
            .class("panel")
            .attr("novalidate", "")
            .on("submit", SettingsPageMessage.SubmittedToken())
            .children(
              h.p
                .class("muted")
                .attr("id", "listenbrainz-hint")
                .children(
                  current.listenbrainzConnected
                    ? "Token enregistré. Coller un nouveau token le remplace."
                    : "Aucun token. Colle ton token ListenBrainz (profil → API).",
                ),
              h.div.class("inline-form").children(
                h.input
                  .attr("type", "password")
                  .attrs({
                    id: "listenbrainz-token",
                    placeholder: "Token ListenBrainz",
                    "aria-label": "Token ListenBrainz",
                    autocomplete: "off",
                    "aria-invalid": tokenField._tag === "Invalid" ? "true" : undefined,
                    "aria-describedby":
                      tokenErrors.length === 0
                        ? "listenbrainz-hint"
                        : "listenbrainz-hint listenbrainz-token-error",
                  })
                  .value(Redacted.value(tokenField.value))
                  .on("input", ({ value }) =>
                    SettingsPageMessage.UpdatedToken({ token: Redacted.make(value) }),
                  )
                  .on("blur", () => SettingsPageMessage.BlurredToken()),
                h.button.attr("type", "submit").class("btn btn-primary").children("Enregistrer"),
                current.listenbrainzConnected &&
                  h.button
                    .attr("type", "button")
                    .class("link")
                    .on("click", SettingsPageMessage.ClickedClearToken())
                    .children("Effacer"),
              ),
              tokenErrors.length > 0 &&
                h.ul
                  .class("field-error")
                  .attr("id", "listenbrainz-token-error")
                  .children(
                    tokenErrors.map((message, index) => h.li.key(String(index)).children(message)),
                  ),
            ),
          h.h2("Last.fm"),
          h.div
            .class("panel")
            .children(
              current.lastfmConnected
                ? h.div
                    .class("row")
                    .children(
                      h.div
                        .class("title")
                        .children(
                          h.span(current.lastfmUsername ?? "Last.fm"),
                          h.small("Session chiffrée côté serveur."),
                        ),
                      h.button
                        .attr("type", "button")
                        .class("link")
                        .on("click", SettingsPageMessage.ClickedDisconnectLastfm())
                        .children("Déconnecter"),
                    )
                : [
                    h.p
                      .class("muted")
                      .children(
                        "Clés serveur requises (`LASTFM_API_KEY`, `LASTFM_SHARED_SECRET`). Sans elles, l'API répond `503 lastfm_not_configured`.",
                      ),
                    h.button
                      .attr("type", "button")
                      .class("btn btn-primary")
                      .on("click", SettingsPageMessage.ClickedConnectLastfm())
                      .children("Connecter Last.fm"),
                  ],
            ),
        ],
      }),
    );
  },
});

const settingsCommandLayer = Layer.mergeAll(
  SaveScrobblingSettings.layer,
  ConnectLastfm.layer,
  DisconnectLastfm.layer,
  ExportLibrary.layer,
);

export const SettingsPage = SettingsPageNoDeps.pipe(
  Component.provide(Layer.mergeAll(settingsLayer, settingsCommandLayer)),
);
