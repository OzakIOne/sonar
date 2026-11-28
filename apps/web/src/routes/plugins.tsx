import { Link, createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { PluginInfo } from "@sonar/api-client";
import { api } from "../lib/client.ts";

export const Route = createFileRoute("/plugins")({
  component: PluginsPage,
});

function PluginsPage() {
  const [plugins, setPlugins] = createSignal<ReadonlyArray<PluginInfo>>([]);
  const [message, setMessage] = createSignal("");

  onMount(() => {
    void api.plugins
      .list()
      .then((page) => setPlugins(page.items))
      .catch((error: unknown) =>
        setMessage(error instanceof Error ? error.message : "Plugins indisponibles"),
      );
  });

  return (
    <section>
      <h1>Plugins</h1>
      <p class="sub">
        Modules locaux chargés par le serveur depuis <span class="mono">SONAR_PLUGINS_DIR</span>.
        Ils sont du code de confiance : aucun bac à sable.
      </p>
      <Show when={message().length > 0}>
        <p class="error">{message()}</p>
      </Show>
      <div class="panel">
        <Show when={plugins().length === 0 && message().length === 0}>
          <p class="muted">Aucun plugin installé.</p>
        </Show>
        <For each={plugins()}>
          {(plugin) => (
            <Link to="/plugins/$pluginId" params={{ pluginId: plugin.id }} class="row">
              <span class="chip" data-kind={plugin.enabled ? "gen" : "ctx"}>
                {plugin.enabled ? "actif" : "désactivé"}
              </span>
              <div class="title">
                <span>{plugin.name}</span>
                <small>
                  {plugin.description} · v{plugin.version} · {plugin.actions.length} action(s)
                </small>
              </div>
            </Link>
          )}
        </For>
      </div>
    </section>
  );
}
