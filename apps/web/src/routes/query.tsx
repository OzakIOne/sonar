import { Link, createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { QueryResult, SavedView } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";

const t = createTranslator("fr");

export const Route = createFileRoute("/query")({
  component: QueryPage,
});

const examples = [
  "genre:rap-fr",
  "energie>=4",
  "special:untagged",
  "-genre:pop",
  "sort:-playCount",
];

function QueryPage() {
  const [query, setQuery] = createSignal("sort:title");
  const [result, setResult] = createSignal<QueryResult | null>(null);
  const [error, setError] = createSignal("");
  const [views, setViews] = createSignal<ReadonlyArray<SavedView>>([]);
  const [viewName, setViewName] = createSignal("");
  const [signedOut, setSignedOut] = createSignal(false);

  const run = async () => {
    setError("");
    try {
      setResult(await api.views.run({ query: query(), limit: 100 }));
    } catch (caught) {
      if (caught instanceof SonarApiError && caught.status === 401) {
        setSignedOut(true);
        return;
      }
      setResult(null);
      setError(
        caught instanceof SonarApiError ? `${caught.code} — ${caught.detail}` : "Requête invalide",
      );
    }
  };

  const loadViews = async () => {
    try {
      setViews((await api.views.list()).items);
    } catch {
      setSignedOut(true);
    }
  };

  const save = async (event: SubmitEvent) => {
    event.preventDefault();
    if (viewName().trim().length === 0) return;
    try {
      await api.views.create({ name: viewName().trim(), query: query() });
      setViewName("");
      await loadViews();
    } catch (caught) {
      setError(
        caught instanceof SonarApiError
          ? `${caught.code} — ${caught.detail}`
          : "Sauvegarde impossible",
      );
    }
  };

  const remove = async (viewId: string) => {
    await api.views.remove(viewId).catch(() => undefined);
    await loadViews();
  };

  onMount(() => {
    void loadViews();
  });

  return (
    <section>
      <h1>{t("nav.query")}</h1>
      <p class="sub">
        DSL du contrat :{" "}
        <span class="mono">genre:rap-fr energie&gt;=4 -special:favorite sort:title</span> — la
        précèdence piste &gt; album &gt; artiste est appliquée par le serveur.
      </p>

      <Show when={signedOut()}>
        <div class="panel">
          <p>Connecte-toi pour exécuter des requêtes.</p>
          <Link to="/login" class="primary inline">
            {t("auth.signIn")}
          </Link>
        </div>
      </Show>

      <Show when={!signedOut()}>
        <form
          class="panel query"
          onSubmit={(event) => {
            event.preventDefault();
            void run();
          }}
        >
          <input
            class="mono"
            value={query()}
            onInput={(event) => setQuery(event.currentTarget.value)}
            aria-label="Requête"
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void run();
              }
            }}
          />
          <button type="submit" class="primary">
            Exécuter
          </button>
          <span class="muted mono">⌘↩</span>
        </form>

        <div class="chips">
          <For each={examples}>
            {(example) => (
              <button type="button" class="chip" onClick={() => setQuery(example)}>
                {example}
              </button>
            )}
          </For>
        </div>

        <Show when={error().length > 0}>
          <p class="error">{error()}</p>
        </Show>

        <Show when={result()}>
          {(value) => (
            <>
              <p class="sub">
                {value().total} résultat(s) · tri <span class="mono">{value().sort}</span> ·
                normalisée <span class="mono">{value().query}</span>
              </p>
              <div class="panel">
                <For each={value().items}>
                  {(track, position) => (
                    <div class="row">
                      <button
                        type="button"
                        class="play"
                        aria-label={`Lire ${track.title}`}
                        onClick={() => playQueue(value().items, position())}
                      >
                        ▶
                      </button>
                      <div class="title">
                        <span>{track.title}</span>
                        <small>
                          {track.artists.map((artist) => artist.name).join(" · ")} —{" "}
                          {track.albumTitle}
                        </small>
                      </div>
                      <span class="chip" data-kind="gen">
                        {track.version ?? "—"}
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </>
          )}
        </Show>

        <h2>Vues sauvegardées</h2>
        <form class="panel inline-form" onSubmit={save}>
          <input
            placeholder="Nom de la vue"
            value={viewName()}
            onInput={(event) => setViewName(event.currentTarget.value)}
          />
          <button type="submit" class="primary">
            Sauvegarder la requête
          </button>
        </form>
        <div class="panel">
          <Show when={views().length === 0}>
            <p class="muted">Aucune vue.</p>
          </Show>
          <For each={views()}>
            {(view) => (
              <div class="row">
                <div class="title">
                  <span>{view.name}</span>
                  <small class="mono">{view.query}</small>
                </div>
                <button type="button" class="link" onClick={() => setQuery(view.query)}>
                  Charger
                </button>
                <button type="button" class="link" onClick={() => void remove(view.id)}>
                  Supprimer
                </button>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
