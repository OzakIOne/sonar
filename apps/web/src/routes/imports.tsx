import { createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { ImportReport } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";

export const Route = createFileRoute("/imports")({
  component: ImportsPage,
});

function ImportsPage() {
  const [imports, setImports] = createSignal<ReadonlyArray<ImportReport>>([]);
  const [path, setPath] = createSignal("");
  const [message, setMessage] = createSignal("");
  const [notice, setNotice] = createSignal("");

  const load = async () => {
    try {
      setImports((await api.importApi.list({ limit: 20 })).items);
    } catch (error) {
      setMessage(
        error instanceof SonarApiError
          ? `${error.code} — ${error.detail}`
          : "Imports indisponibles",
      );
    }
  };

  const start = async (event: SubmitEvent) => {
    event.preventDefault();
    setMessage("");
    setNotice("");
    try {
      const accepted = await api.importApi.ytmusic({ takeoutPath: path().trim() });
      setNotice(`Import démarré : ${accepted.importId.slice(0, 8)}…`);
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const report = await api.importApi.get(accepted.importId);
        setImports((existing) => [report, ...existing.filter((item) => item.id !== report.id)]);
        if (report.status === "succeeded" || report.status === "failed") {
          setNotice(`Import ${report.status}.`);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      await load();
    } catch (error) {
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Import impossible",
      );
    }
  };

  onMount(() => {
    void load();
  });

  return (
    <section>
      <h1>Imports</h1>
      <p class="sub">
        YouTube Music via export JSON : rien n'est acquis automatiquement, les non-résolus restent
        dans le rapport.
      </p>

      <Show when={message().length > 0}>
        <p class="error">{message()}</p>
      </Show>
      <Show when={notice().length > 0}>
        <p class="muted">{notice()}</p>
      </Show>

      <form class="panel inline-form" onSubmit={start}>
        <input
          placeholder="/chemin/vers/ytmusic-export.json"
          value={path()}
          onInput={(event) => setPath(event.currentTarget.value)}
          aria-label="Chemin de l'export"
        />
        <button type="submit" class="primary">
          Importer
        </button>
      </form>

      <div class="panel">
        <Show when={imports().length === 0}>
          <p class="muted">Aucun import.</p>
        </Show>
        <For each={imports()}>
          {(report) => (
            <div class="row">
              <span class="chip" data-kind={report.status === "succeeded" ? "gen" : "ctx"}>
                {report.status}
              </span>
              <div class="title">
                <span>{report.source}</span>
                <small>
                  {report.stats.playlists} playlists · {report.stats.tracks} pistes ·{" "}
                  {report.stats.resolved} résolues · {report.stats.skipped} ignorées ·{" "}
                  {report.unresolved.length} non résolues
                </small>
              </div>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}
