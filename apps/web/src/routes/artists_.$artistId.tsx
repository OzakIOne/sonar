import { createFileRoute, Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal } from "solid-js";
import type { Album, Artist } from "@sonar/api-client";
import { api } from "../lib/client.ts";
import { Cover } from "../components/cover.tsx";
import { TagEditor } from "../components/tag-editor.tsx";

export const Route = createFileRoute("/artists_/$artistId")({
  component: ArtistPage,
});

function ArtistPage() {
  const params = Route.useParams();
  const [artist, setArtist] = createSignal<Artist | null>(null);
  const [albums, setAlbums] = createSignal<ReadonlyArray<Album>>([]);
  const [message, setMessage] = createSignal("");

  let lastId = "";

  createEffect(() => {
    const id = params().artistId;
    if (id === lastId) return;
    lastId = id;
    setArtist(null);
    setAlbums([]);
    setMessage("");
    void (async () => {
      try {
        const detail = await api.library.artist(id);
        setArtist(detail);
        setAlbums(
          (await api.library.albums({ artistId: detail.id, limit: 200, sort: "-year" })).items,
        );
      } catch {
        setMessage("Artiste introuvable ou session expirée.");
      }
    })();
  });

  return (
    <section>
      <Show
        when={artist()}
        fallback={<p class="muted">{message().length > 0 ? message() : "Chargement…"}</p>}
      >
        {(detail) => (
          <>
            <h1>{detail().name}</h1>
            <p class="sub">
              {detail().albumCount} albums · {detail().trackCount} pistes
            </p>
            <div class="panel tag-panel">
              <h2>Tags de l'artiste</h2>
              <TagEditor target={{ type: "artist", id: detail().id }} />
            </div>
            <div class="grid">
              <For each={albums()}>
                {(album) => (
                  <Link to="/albums/$albumId" params={{ albumId: album.id }} class="card">
                    <Cover coverId={album.coverId} alt={album.title} />
                    <span class="card-title">{album.title}</span>
                    <small>
                      {album.year ?? ""} · {album.trackCount} pistes
                    </small>
                  </Link>
                )}
              </For>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}
