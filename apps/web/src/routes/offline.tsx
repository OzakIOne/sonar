import { createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import { offline, type OfflineEntry } from "../lib/offline.ts";

export const Route = createFileRoute("/offline")({
  component: OfflinePage,
});

const formatBytes = (bytes: number): string =>
  bytes < 1024 * 1024
    ? `${Math.round(bytes / 1024)} Ko`
    : `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;

function OfflinePage() {
  const [entries, setEntries] = createSignal<ReadonlyArray<OfflineEntry>>([]);
  const [usage, setUsage] = createSignal({ usage: 0, quota: 0 });
  const [note, setNote] = createSignal("");

  const refresh = async () => {
    setEntries(offline.list());
    setUsage(await offline.estimate());
  };

  onMount(() => {
    void refresh();
    if (!("caches" in globalThis)) {
      setNote("Ce navigateur ne supporte pas le stockage hors-ligne.");
    }
  });

  const remove = async (trackId: string) => {
    await offline.remove(trackId);
    await refresh();
  };

  return (
    <section>
      <h1>Hors-ligne</h1>
      <p class="sub">
        Épinglage local des pistes. Sur iOS, Safari peut purger le stockage après une longue
        inactivité : l'état est affiché, pas promis.
      </p>

      <Show when={note().length > 0}>
        <p class="error">{note()}</p>
      </Show>

      <p class="mono muted">
        {formatBytes(usage().usage)} utilisés
        <Show when={usage().quota > 0}> · quota {formatBytes(usage().quota)}</Show>
      </p>

      <Show
        when={entries().length === 0}
        fallback={
          <div class="panel">
            <For each={entries()}>
              {(entry) => (
                <div class="row">
                  <div class="title">
                    <span>{entry.title}</span>
                    <small>
                      {entry.artist} · {entry.albumTitle} · {formatBytes(entry.sizeBytes)}
                    </small>
                  </div>
                  <button type="button" class="link" onClick={() => void remove(entry.trackId)}>
                    Retirer
                  </button>
                </div>
              )}
            </For>
          </div>
        }
      >
        <p class="muted">Aucune piste téléchargée.</p>
      </Show>

      <p>
        <button type="button" class="link" onClick={() => void refresh()}>
          Rafraîchir
        </button>
      </p>
    </section>
  );
}
