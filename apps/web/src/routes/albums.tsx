import { createFileRoute, Link } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { Album } from "@sonar/api-client";
import { api } from "../lib/client.ts";
import { Cover } from "../components/cover.tsx";

export const Route = createFileRoute("/albums")({
  component: AlbumsPage,
});

function AlbumsPage() {
  const [albums, setAlbums] = createSignal<ReadonlyArray<Album>>([]);
  const [message, setMessage] = createSignal("");

  onMount(async () => {
    try {
      setAlbums((await api.library.albums({ limit: 200, sort: "title" })).items);
    } catch {
      setMessage("Connecte-toi pour voir les albums.");
    }
  });

  return (
    <section>
      <h1>Albums</h1>
      <p class="sub">La pochette, l'année et le nombre de pistes viennent du serveur.</p>
      <Show when={message().length > 0}>
        <p class="muted">{message()}</p>
      </Show>
      <div class="grid">
        <For each={albums()}>
          {(album) => (
            <Link to="/albums/$albumId" params={{ albumId: album.id }} class="card">
              <Cover coverId={album.coverId} alt={album.title} />
              <span class="card-title">{album.title}</span>
              <small>
                {album.artists.map((artist) => artist.name).join(" · ")}
                {album.year === null ? "" : ` · ${album.year}`} · {album.trackCount} pistes
              </small>
            </Link>
          )}
        </For>
      </div>
      <Show when={albums().length === 0 && message().length === 0}>
        <p class="muted">Aucun album.</p>
      </Show>
    </section>
  );
}
