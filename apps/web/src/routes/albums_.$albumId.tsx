import { createFileRoute } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal } from "solid-js";
import type { AlbumDetail, AssertionList } from "@sonar/api-client";
import { api } from "../lib/client.ts";
import { Cover } from "../components/cover.tsx";
import { playQueue } from "../lib/player.ts";
import { DownloadButton } from "../components/download-button.tsx";
import { TagEditor } from "../components/tag-editor.tsx";

export const Route = createFileRoute("/albums_/$albumId")({
  component: AlbumPage,
});

function AlbumPage() {
  const params = Route.useParams();
  const [album, setAlbum] = createSignal<AlbumDetail | null>(null);
  const [tags, setTags] = createSignal<AssertionList | null>(null);
  const [message, setMessage] = createSignal("");
  const [taggedTrack, setTaggedTrack] = createSignal<string | null>(null);

  let lastId = "";

  createEffect(() => {
    const id = params().albumId;
    if (id === lastId) return;
    lastId = id;
    setAlbum(null);
    setTags(null);
    setMessage("");
    setTaggedTrack(null);
    void (async () => {
      try {
        const detail = await api.library.album(id);
        setAlbum(detail);
        setTags(await api.tags.forAlbum(detail.id, false));
      } catch {
        setMessage("Album introuvable ou session expirée.");
      }
    })();
  });

  return (
    <section>
      <Show
        when={album()}
        fallback={<p class="muted">{message().length > 0 ? message() : "Chargement…"}</p>}
      >
        {(detail) => (
          <>
            <header class="detail">
              <Cover coverId={detail().coverId} alt={detail().title} />
              <div>
                <h1>{detail().title}</h1>
                <p class="sub">
                  {detail()
                    .artists.map((artist) => artist.name)
                    .join(" · ")}
                  {detail().year === null ? "" : ` · ${detail().year}`} · {detail().trackCount}{" "}
                  pistes
                </p>
                <div class="tags">
                  <For each={tags()?.items ?? []}>
                    {(view) => (
                      <span class="chip" data-kind={view.tag.facet === "contexte" ? "ctx" : "gen"}>
                        {view.tag.name}
                        <Show when={view.inherited}> · hérité</Show>
                      </span>
                    )}
                  </For>
                </div>
              </div>
            </header>
            <div class="panel tag-panel">
              <h2>Tags de l'album</h2>
              <TagEditor target={{ type: "album", id: detail().id }} />
            </div>
            <div class="panel">
              <For each={detail().tracks}>
                {(track, position) => (
                  <div class="row">
                    <button
                      type="button"
                      class="play"
                      aria-label={`Lire ${track.title}`}
                      onClick={() => playQueue(detail().tracks, position())}
                    >
                      ▶
                    </button>
                    <span class="mono muted">{track.trackNo ?? position() + 1}</span>
                    <div class="title">
                      <span>{track.title}</span>
                      <small>{track.artists.map((artist) => artist.name).join(" · ")}</small>
                    </div>
                    <DownloadButton track={track} />
                    <button type="button" class="link" onClick={() => setTaggedTrack(track.id)}>
                      Tags
                    </button>
                    <span class="mono muted">{Math.round(track.durationMs / 1000)}s</span>
                  </div>
                )}
              </For>
            </div>
            <Show when={taggedTrack()}>
              {(trackId) => (
                <div class="panel tag-panel">
                  <h2>Tags de la piste</h2>
                  <TagEditor target={{ type: "track", id: trackId() }} />
                </div>
              )}
            </Show>
          </>
        )}
      </Show>
    </section>
  );
}
