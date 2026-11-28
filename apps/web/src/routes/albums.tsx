import { createFileRoute, Link, useNavigate } from "@tanstack/solid-router";
import { For, Show, createSignal, onCleanup, onMount } from "solid-js";
import type { Album } from "@sonar/api-client";
import { api } from "../lib/client.ts";
import { isInteractiveTarget } from "../lib/keyboard.ts";
import { Cover } from "../components/cover.tsx";

export const Route = createFileRoute("/albums")({
  component: AlbumsPage,
});

function AlbumsPage() {
  const navigate = useNavigate();
  const [albums, setAlbums] = createSignal<ReadonlyArray<Album>>([]);
  const [message, setMessage] = createSignal("");
  const [selected, setSelected] = createSignal(-1);

  onMount(() => {
    void (async () => {
      try {
        setAlbums((await api.library.albums({ limit: 200, sort: "title" })).items);
      } catch {
        setMessage("Connecte-toi pour voir les albums.");
      }
    })();
    const onKey = (event: KeyboardEvent) => {
      if (isInteractiveTarget(event.target)) return;
      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((index) => Math.min(albums().length - 1, index + 1));
      }
      if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((index) => Math.max(0, index - 1));
      }
      if (event.key === "Enter" && selected() >= 0) {
        const album = albums()[selected()];
        if (album !== undefined)
          void navigate({ to: "/albums/$albumId", params: { albumId: album.id } });
      }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));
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
            <Link
              to="/albums/$albumId"
              params={{ albumId: album.id }}
              class="card"
              classList={{ selected: selected() === albums().indexOf(album) }}
              onClick={() => setSelected(albums().indexOf(album))}
            >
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
