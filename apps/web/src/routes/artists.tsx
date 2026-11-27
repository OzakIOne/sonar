import { createFileRoute, Link } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { Artist } from "@sonar/api-client";
import { api } from "../lib/client.ts";

export const Route = createFileRoute("/artists")({
  component: ArtistsPage,
});

function ArtistsPage() {
  const [artists, setArtists] = createSignal<ReadonlyArray<Artist>>([]);
  const [message, setMessage] = createSignal("");

  onMount(async () => {
    try {
      setArtists((await api.library.artists({ limit: 200, sort: "name" })).items);
    } catch {
      setMessage("Connecte-toi pour voir les artistes.");
    }
  });

  return (
    <section>
      <h1>Artistes</h1>
      <p class="sub">Compteurs calculés côté serveur, pas des estimations locales.</p>
      <Show when={message().length > 0}>
        <p class="muted">{message()}</p>
      </Show>
      <div class="grid">
        <For each={artists()}>
          {(artist) => (
            <Link to="/artists/$artistId" params={{ artistId: artist.id }} class="card">
              <div class="cover placeholder" aria-hidden="true">
                {artist.name.slice(0, 1)}
              </div>
              <span class="card-title">{artist.name}</span>
              <small>
                {artist.albumCount} albums · {artist.trackCount} pistes
              </small>
            </Link>
          )}
        </For>
      </div>
      <Show when={artists().length === 0 && message().length === 0}>
        <p class="muted">Aucun artiste.</p>
      </Show>
    </section>
  );
}
