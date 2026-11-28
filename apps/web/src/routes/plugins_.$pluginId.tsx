import { createFileRoute } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal } from "solid-js";
import type { PluginInfo } from "@sonar/api-client";
import { api } from "../lib/client.ts";
import { clientPluginFor } from "../plugins/registry.tsx";

export const Route = createFileRoute("/plugins_/$pluginId")({
  component: PluginPage,
});

function PluginPage() {
  const params = Route.useParams();
  const [plugin, setPlugin] = createSignal<PluginInfo | null>(null);
  const [message, setMessage] = createSignal("");
  const [action, setAction] = createSignal("");
  const [input, setInput] = createSignal("{}");
  const [result, setResult] = createSignal("");
  let lastId = "";

  createEffect(() => {
    const id = params().pluginId;
    if (id === lastId) return;
    lastId = id;
    setPlugin(null);
    setMessage("");
    setResult("");
    void api.plugins
      .list()
      .then((page) => {
        const found = page.items.find((item) => item.id === id);
        if (found === undefined) {
          setMessage("Plugin inconnu ou désactivé.");
          return;
        }
        setPlugin(found);
        setAction(found.actions[0]?.name ?? "");
      })
      .catch((error: unknown) =>
        setMessage(error instanceof Error ? error.message : "Plugins indisponibles"),
      );
  });

  const run = async () => {
    const current = plugin();
    if (current === null || action().length === 0) return;
    setResult("");
    try {
      const parsed: unknown = input().trim().length === 0 ? null : JSON.parse(input());
      const response = await api.plugins.action(current.id, action(), parsed);
      setResult(JSON.stringify(response.result, null, 2));
    } catch (error) {
      setResult(error instanceof Error ? error.message : "Action échouée");
    }
  };

  const Registered = () => {
    const id = params().pluginId;
    const entry = clientPluginFor(id);
    if (entry === undefined) return null;
    const Component = entry.component;
    return <Component />;
  };

  return (
    <section>
      <Show when={clientPluginFor(params().pluginId)}>
        <Registered />
      </Show>
      <Show when={clientPluginFor(params().pluginId) === undefined}>
        <Show
          when={plugin()}
          fallback={<p class="muted">{message().length > 0 ? message() : "Chargement…"}</p>}
        >
          {(current) => (
            <>
              <h1>{current().name}</h1>
              <p class="sub">
                {current().description} · v{current().version}
              </p>
              <div class="panel">
                <label class="field">
                  Action
                  <select
                    value={action()}
                    onChange={(event) => setAction(event.currentTarget.value)}
                  >
                    <For each={current().actions}>
                      {(item) => <option value={item.name}>{item.name}</option>}
                    </For>
                  </select>
                </label>
                <label class="field">
                  Input JSON
                  <textarea
                    rows={4}
                    value={input()}
                    onInput={(event) => setInput(event.currentTarget.value)}
                  />
                </label>
                <button type="button" class="primary small" onClick={() => void run()}>
                  Exécuter
                </button>
              </div>
              <Show when={result().length > 0}>
                <pre class="panel mono">{result()}</pre>
              </Show>
            </>
          )}
        </Show>
      </Show>
    </section>
  );
}
