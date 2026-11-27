import { Link, createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { Playlist } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";

export const Route = createFileRoute("/playlists")({
  component: PlaylistsPage,
});

const modeLabel: Record<string, string> = {
  manual: "manuelle",
  auto: "automatique",
  hybrid: "hybride",
};

function PlaylistsPage() {
  const [playlists, setPlaylists] = createSignal<ReadonlyArray<Playlist>>([]);
  const [message, setMessage] = createSignal("");
  const [name, setName] = createSignal("");
  const [mode, setMode] = createSignal<"manual" | "auto" | "hybrid">("manual");
  const [rule, setRule] = createSignal("");

  const load = async () => {
    try {
      const page = await api.playlists.list({ limit: 100, sort: "-updatedAt" });
      setPlaylists(page.items);
    } catch (error) {
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Erreur inattendue",
      );
    }
  };

  const create = async (event: SubmitEvent) => {
    event.preventDefault();
    if (name().trim().length === 0) return;
    setMessage("");
    try {
      await api.playlists.create({
        name: name().trim(),
        mode: mode(),
        rule: mode() === "manual" ? null : rule().trim(),
        sortHint: "manual",
      });
      setName("");
      setRule("");
      setMode("manual");
      await load();
    } catch (error) {
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Création impossible",
      );
    }
  };

  onMount(() => {
    void load();
  });

  return (
    <section>
      <h1>Playlists</h1>
      <p class="sub">
        Le mode et la règle sont affichés : une playlist auto reste une requête, pas une copie.
      </p>
      <Show when={message().length > 0}>
        <p class="error">{message()}</p>
      </Show>
      <form class="panel inline-form create-playlist" onSubmit={create}>
        <input
          placeholder="Nom de la playlist"
          value={name()}
          onInput={(event) => setName(event.currentTarget.value)}
        />
        <select
          aria-label="Mode"
          value={mode()}
          onChange={(event) => setMode(event.currentTarget.value as "manual" | "auto" | "hybrid")}
        >
          <option value="manual">manuelle</option>
          <option value="auto">automatique</option>
          <option value="hybrid">hybride</option>
        </select>
        <input
          placeholder="règle DSL (auto/hybride)"
          value={rule()}
          disabled={mode() === "manual"}
          onInput={(event) => setRule(event.currentTarget.value)}
        />
        <button type="submit" class="primary">
          Créer
        </button>
      </form>

      <div class="panel">
        <Show when={playlists().length === 0 && message().length === 0}>
          <p class="muted">Aucune playlist.</p>
        </Show>
        <For each={playlists()}>
          {(playlist) => (
            <Link to="/playlists/$playlistId" params={{ playlistId: playlist.id }} class="row">
              <span class="chip" data-kind={playlist.mode === "manual" ? "gen" : "ctx"}>
                {modeLabel[playlist.mode] ?? playlist.mode}
              </span>
              <div class="title">
                <span>{playlist.name}</span>
                <small>
                  {playlist.itemCount} pistes · {playlist.rule ?? "sans règle"}
                </small>
              </div>
              <span class="mono muted">{Math.round(playlist.durationMs / 1000)}s</span>
            </Link>
          )}
        </For>
      </div>
    </section>
  );
}
