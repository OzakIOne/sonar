import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { For, Show, createSignal } from "solid-js";
import type { Artist } from "@sonar/api-client";
import { api } from "../lib/client.ts";
import { isInteractiveTarget } from "../lib/keyboard.ts";
import { onCleanup, onMount } from "solid-js";

export const Route = createFileRoute("/artists")({
  component: ArtistsPage,
});

function ArtistsPage() {
  const navigate = useNavigate();
  const [artists, setArtists] = createSignal<ReadonlyArray<Artist>>([]);
  const [message, setMessage] = createSignal("");
  const [selected, setSelected] = createSignal(-1);

  onMount(() => {
    void (async () => {
      try {
        setArtists((await api.library.artists({ limit: 200, sort: "name" })).items);
      } catch {
        setMessage("Connecte-toi pour voir les artistes.");
      }
    })();
    const onKey = (event: KeyboardEvent) => {
      if (isInteractiveTarget(event.target)) return;
      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((index) => Math.min(artists().length - 1, index + 1));
      }
      if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((index) => Math.max(0, index - 1));
      }
      if (event.key === "Enter" && selected() >= 0) {
        const artist = artists()[selected()];
        if (artist !== undefined) {
          void navigate({ to: "/artists/$artistId", params: { artistId: artist.id } });
        }
      }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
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
            <Link
              to="/artists/$artistId"
              params={{ artistId: artist.id }}
              class="card"
              classList={{ selected: selected() === artists().indexOf(artist) }}
              onClick={() => setSelected(artists().indexOf(artist))}
            >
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
