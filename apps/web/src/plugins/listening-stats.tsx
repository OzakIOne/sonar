import { Show, createSignal, onMount } from "solid-js";
import { api } from "../lib/client.ts";

interface Summary {
  readonly plays: number;
  readonly lastTitle: string | null;
  readonly updatedAt: string | null;
}

export function ListeningStatsPage() {
  const [summary, setSummary] = createSignal<Summary | null>(null);
  const [error, setError] = createSignal("");

  const load = async () => {
    try {
      const response = await api.plugins.action("listening-stats", "summary");
      const result = response.result;
      if (typeof result === "object" && result !== null) {
        setSummary(result as Summary);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Plugin indisponible");
    }
  };

  const reset = async () => {
    await api.plugins.action("listening-stats", "reset").catch(() => undefined);
    await load();
  };

  onMount(() => {
    void load();
  });

  return (
    <section>
      <h1>Listening stats</h1>
      <p class="sub">
        Plugin d'exemple : il compte les scrobbles reçus via le hook{" "}
        <span class="mono">play.recorded</span>.
      </p>
      <Show when={error().length > 0}>
        <p class="error">{error()}</p>
      </Show>
      <Show when={summary()}>
        {(value) => (
          <div class="panel">
            <div class="row">
              <span class="title">Écoutes enregistrées</span>
              <span class="mono">{value().plays}</span>
            </div>
            <div class="row">
              <span class="title">Dernière piste</span>
              <span class="mono">{value().lastTitle ?? "—"}</span>
            </div>
            <div class="row">
              <span class="title">Dernière mise à jour</span>
              <span class="mono">{value().updatedAt ?? "—"}</span>
            </div>
          </div>
        )}
      </Show>
      <p>
        <button type="button" class="primary small" onClick={() => void reset()}>
          Réinitialiser
        </button>
      </p>
    </section>
  );
}
