import { createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { AcquisitionRequest, DiscoverResult } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";

export const Route = createFileRoute("/discover")({
  component: DiscoverPage,
});

const labels: Record<string, string> = {
  queued: "en file",
  resolving: "résolution",
  downloading: "téléchargement",
  importing: "import",
  done: "terminé",
  failed: "échec",
  canceled: "annulé",
};

function DiscoverPage() {
  const [query, setQuery] = createSignal("");
  const [results, setResults] = createSignal<ReadonlyArray<DiscoverResult>>([]);
  const [message, setMessage] = createSignal("");
  const [busy, setBusy] = createSignal<string | null>(null);
  const [requests, setRequests] = createSignal<ReadonlyArray<AcquisitionRequest>>([]);

  const loadRequests = async () => {
    try {
      setRequests((await api.acquisition.list({ limit: 20 })).items);
    } catch {
      setRequests([]);
    }
  };

  const search = async (event: SubmitEvent) => {
    event.preventDefault();
    setMessage("");
    try {
      setResults((await api.discovery.search({ q: query(), limit: 25 })).items);
    } catch (error) {
      setResults([]);
      setMessage(
        error instanceof SonarApiError
          ? `${error.code} — ${error.detail}`
          : "Recherche distante indisponible",
      );
    }
  };

  const acquire = async (result: DiscoverResult) => {
    setBusy(result.providerId);
    setMessage("");
    try {
      const outcome = await api.acquisition.create({
        provider: result.provider,
        providerId: result.providerId,
      });
      if (outcome.errorCode === "duplicate" && outcome.trackId !== undefined) {
        setMessage(`Déjà possédée : ${outcome.trackId.slice(0, 8)}… (aucun téléchargement).`);
        return;
      }
      if (outcome.requestId === undefined) {
        setMessage("Demande acceptée sans identifiant de suivi.");
        return;
      }
      const requestId = outcome.requestId;
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const request = await api.acquisition.get(requestId);
        setRequests((existing) => [request, ...existing.filter((item) => item.id !== request.id)]);
        if (
          request.status === "done" ||
          request.status === "failed" ||
          request.status === "canceled"
        ) {
          setMessage(
            request.status === "done"
              ? "Piste importée dans la bibliothèque."
              : `Acquisition ${request.status}${request.errorCode === null ? "" : ` : ${request.errorCode}`}`,
          );
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      setMessage("Acquisition toujours en cours, vérifie la liste des demandes.");
    } catch (error) {
      setMessage(
        error instanceof SonarApiError
          ? `${error.code} — ${error.detail}`
          : "Acquisition impossible",
      );
    } finally {
      setBusy(null);
      await loadRequests();
    }
  };

  onMount(() => {
    void loadRequests();
  });

  return (
    <section>
      <h1>Découvrir</h1>
      <p class="sub">
        Recherche distante puis acquisition <strong>explicite</strong>. Rien n'est téléchargé sans
        clic. Sans provider configuré, le serveur répond `provider_unavailable`.
      </p>

      <form class="panel query" onSubmit={search}>
        <input
          placeholder="Titre, artiste, album…"
          value={query()}
          onInput={(event) => setQuery(event.currentTarget.value)}
          aria-label="Recherche distante"
        />
        <button type="submit" class="primary">
          Chercher
        </button>
      </form>

      <Show when={message().length > 0}>
        <p class={message().includes("Déjà") || message().includes("importée") ? "muted" : "error"}>
          {message()}
        </p>
      </Show>

      <Show when={results().length > 0}>
        <div class="panel">
          <For each={results()}>
            {(result) => (
              <div class="row">
                <span class="chip" data-kind={result.provider === "local" ? "ctx" : "gen"}>
                  {result.provider}
                </span>
                <div class="title">
                  <span>{result.title}</span>
                  <small>
                    {result.artist} — {result.album}
                  </small>
                </div>
                <span class="mono muted">{Math.round(result.durationMs / 1000)}s</span>
                <button
                  type="button"
                  class="primary small"
                  disabled={busy() !== null}
                  onClick={() => void acquire(result)}
                >
                  {busy() === result.providerId ? "…" : "Acquérir"}
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>

      <h2>Demandes récentes</h2>
      <div class="panel">
        <Show when={requests().length === 0}>
          <p class="muted">Aucune demande.</p>
        </Show>
        <For each={requests()}>
          {(request) => (
            <div class="row">
              <span class="chip" data-kind={request.status === "done" ? "gen" : "ctx"}>
                {labels[request.status] ?? request.status}
              </span>
              <div class="title">
                <span>{request.title ?? request.providerId}</span>
                <small>
                  {request.artist ?? ""} · {Math.round(request.progress * 100)}%
                  <Show when={request.errorCode !== null}> · {request.errorCode}</Show>
                </small>
              </div>
            </div>
          )}
        </For>
      </div>
    </section>
  );
}
