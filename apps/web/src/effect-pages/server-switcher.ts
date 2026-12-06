import { Command, Component, UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";
import { Dialog } from "effect/ui/kit";
import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import {
  LOCAL_SERVER_ID,
  ServerEntrySchema,
  activeServerId,
  addRemoteServer,
  listRemoteServers,
  normalizeServerUrl,
  removeRemoteServer,
  switchServer,
} from "../lib/servers.ts";

const t = createTranslator("fr");

const ServerSwitcherMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  UpdatedName: { name: Schema.String },
  UpdatedUrl: { url: Schema.String },
  SubmittedAdd: {},
  CompletedAdd: { servers: Schema.Array(ServerEntrySchema) },
  ClickedSwitch: { id: Schema.String },
  ClickedRemove: { id: Schema.String },
});

const ServerSwitcherModel = Schema.Struct({
  open: Schema.Boolean,
  servers: Schema.Array(ServerEntrySchema),
  activeId: Schema.String,
  name: Schema.String,
  url: Schema.String,
  error: Schema.String,
});

const SwitchServerCommand = Command.make(
  "serverSwitcher/SwitchServer",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.sync(() => {
      switchServer(id);
      return Component.noop;
    }),
);

const RemoveServerCommand = Command.make(
  "serverSwitcher/RemoveServer",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.sync(() => {
      removeRemoteServer(id);
      return Component.noop;
    }),
);

const AddServerCommand = Command.make(
  "serverSwitcher/AddServer",
  { args: { label: Schema.String, url: Schema.String } },
  ({ label, url }) =>
    Effect.sync(() => {
      addRemoteServer({ label, url });
      return ServerSwitcherMessage.CompletedAdd({ servers: [...listRemoteServers()] });
    }),
);

export const ServerSwitcher = Html.component({
  name: "ServerSwitcher",
  model: ServerSwitcherModel,
  message: ServerSwitcherMessage,
  restore: (model) => ({ ...model, open: false, error: "" }),
}).make({
  init: () => ({
    open: false,
    servers: [...listRemoteServers()],
    activeId: activeServerId(),
    name: "",
    url: "",
    error: "",
  }),
  update: {
    RequestedOpen: ($) =>
      $.evolve({
        open: true,
        servers: [...listRemoteServers()],
        activeId: activeServerId(),
        error: "",
      }),
    RequestedClose: ($) => $.evolve({ open: false, error: "" }),
    UpdatedName: ($, { name }) => $.evolve({ name, error: "" }),
    UpdatedUrl: ($, { url }) => $.evolve({ url, error: "" }),
    SubmittedAdd: ($) => {
      const normalized = normalizeServerUrl($.model.url);
      if (normalized === null) {
        return $.evolve({ error: t("servers.invalidUrl") });
      }
      return $.evolve({ name: "", url: "", error: "" }).run(
        AddServerCommand.make({ label: $.model.name.trim(), url: normalized }),
      );
    },
    CompletedAdd: ($, { servers }) => $.evolve({ servers }),
    ClickedSwitch: ($, { id }) =>
      id === $.model.activeId
        ? $.evolve({ open: false })
        : $.evolve({ open: false, activeId: id }).run(SwitchServerCommand.make({ id })),
    ClickedRemove: ($, { id }) => {
      const wasActive = $.model.activeId === id;
      const nextServers = $.model.servers.filter((entry) => entry.id !== id);
      if (wasActive) {
        return $.evolve({
          servers: nextServers,
          activeId: LOCAL_SERVER_ID,
          open: false,
        }).run(RemoveServerCommand.make({ id }), SwitchServerCommand.make({ id: LOCAL_SERVER_ID }));
      }
      return $.evolve({ servers: nextServers }).run(RemoveServerCommand.make({ id }));
    },
  },
  view: (h, model) => {
    const activeRemote = model.servers.find((entry) => entry.id === model.activeId);
    const activeLabel = activeRemote === undefined ? t("servers.local") : activeRemote.label;
    return Dialog(h, {
      props: { open: model.open },
      onEmit: {
        RequestedOpen: () => ServerSwitcherMessage.RequestedOpen(),
        RequestedClose: () => ServerSwitcherMessage.RequestedClose(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.class("server-switcher").children(
          dialog
            .trigger(
              h.button
                .attr("type", "button")
                .class("btn btn-ghost btn-sm server-switcher-trigger")
                .attr("aria-label", `${t("servers.button")} (${activeLabel})`),
            )
            .children(
              h.span
                .class("server-dot", activeRemote !== undefined && "server-dot--remote")
                .attr("aria-hidden", "true"),
              h.span.class("truncate").children(activeLabel),
            ),
          dialog.portal(h.div.class("confirm-dialog"))?.children(
            dialog.backdrop(h.div.class("confirm-backdrop")),
            dialog.viewport(h.div.class("confirm-viewport")).children(
              dialog.popup(h.div.class("confirm-popup server-switcher-popup")).children(
                dialog.title(h.h2.class("confirm-title")).children(t("servers.title")),
                dialog.description(h.p.class("confirm-description")).children(t("servers.hint")),
                h.div.class("server-list").children(
                  h.div
                    .key(LOCAL_SERVER_ID)
                    .class("server-row", model.activeId === LOCAL_SERVER_ID && "server-row--active")
                    .children(
                      h.div
                        .class("server-row-info")
                        .children(h.span.class("server-row-name").children(t("servers.local"))),
                      model.activeId === LOCAL_SERVER_ID
                        ? h.span.class("chip").children(t("servers.active"))
                        : h.button
                            .attr("type", "button")
                            .class("btn btn-secondary btn-sm")
                            .on(
                              "click",
                              ServerSwitcherMessage.ClickedSwitch({ id: LOCAL_SERVER_ID }),
                            )
                            .children(t("servers.switch")),
                    ),
                  model.servers.map((entry) =>
                    h.div
                      .key(entry.id)
                      .class("server-row", model.activeId === entry.id && "server-row--active")
                      .children(
                        h.div
                          .class("server-row-info")
                          .children(
                            h.span.class("server-row-name").children(entry.label),
                            h.small.class("muted truncate").children(entry.url),
                          ),
                        h.div.class("server-row-actions").children(
                          model.activeId === entry.id
                            ? h.span.class("chip").children(t("servers.active"))
                            : h.button
                                .attr("type", "button")
                                .class("btn btn-secondary btn-sm")
                                .on("click", ServerSwitcherMessage.ClickedSwitch({ id: entry.id }))
                                .children(t("servers.switch")),
                          h.button
                            .attr("type", "button")
                            .class("btn btn-ghost btn-sm")
                            .attr("aria-label", t("servers.remove", { name: entry.label }))
                            .on("click", ServerSwitcherMessage.ClickedRemove({ id: entry.id }))
                            .children("×"),
                        ),
                      ),
                  ),
                ),
                h.form
                  .class("server-add-form")
                  .on("submit", ServerSwitcherMessage.SubmittedAdd())
                  .children(
                    h.h3(t("servers.addTitle")),
                    h.div.class("server-add-fields").children(
                      h.input
                        .class("input")
                        .attrs({
                          type: "text",
                          placeholder: t("servers.namePlaceholder"),
                          "aria-label": t("servers.nameLabel"),
                        })
                        .value(model.name)
                        .on("input", ({ value }) =>
                          ServerSwitcherMessage.UpdatedName({ name: value }),
                        ),
                      h.input
                        .class("input")
                        .attrs({
                          type: "url",
                          placeholder: t("servers.urlPlaceholder"),
                          "aria-label": t("servers.urlLabel"),
                          "aria-invalid": model.error.length > 0 ? "true" : undefined,
                        })
                        .value(model.url)
                        .on("input", ({ value }) =>
                          ServerSwitcherMessage.UpdatedUrl({ url: value }),
                        ),
                      h.button
                        .attr("type", "submit")
                        .class("btn btn-primary btn-sm")
                        .disabled(model.url.trim().length === 0)
                        .children(t("servers.addSubmit")),
                    ),
                    model.error.length > 0 &&
                      h.p.class("field-error").attr("role", "alert").children(model.error),
                  ),
                h.div
                  .class("confirm-actions")
                  .children(
                    dialog
                      .close(h.button.attr("type", "button").class("btn btn-ghost btn-sm"))
                      .children(t("nav.close")),
                  ),
              ),
            ),
          ),
        ),
    });
  },
});
