import { createFileRoute, Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal } from "solid-js";
import type { Playlist, PlaylistItemDetail, PlaylistResolveResult } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";
import { focusPlaylist } from "../lib/inspector.ts";
import { DownloadButton } from "../components/download-button.tsx";

export const Route = createFileRoute("/playlists_/$playlistId")({
  component: PlaylistPage,
});

const originLabel: Record<string, string> = {
  manual: "manuel",
  pin: "pin",
  exclusion: "exclusion",
};

const originChip = (mode: string, origin: string): string => {
  if (mode !== "manual" && origin === "manual") return "règle";
  return originLabel[origin] ?? origin;
};

function PlaylistPage() {
  const params = Route.useParams();
  const [playlist, setPlaylist] = createSignal<Playlist | null>(null);
  const [items, setItems] = createSignal<ReadonlyArray<PlaylistItemDetail>>([]);
  const [resolved, setResolved] = createSignal<PlaylistResolveResult | null>(null);
  const [message, setMessage] = createSignal("");

  const reload = async () => {
    try {
      const detail = await api.playlists.get(params().playlistId);
      setPlaylist(detail);
      focusPlaylist(detail);
      setItems((await api.playlists.items(detail.id, { limit: 200 })).items);
    } catch (error) {
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Playlist introuvable",
      );
    }
  };

  const resolve = async () => {
    try {
      setResolved(await api.playlists.resolve(params().playlistId));
    } catch (error) {
      setMessage(
        error instanceof SonarApiError
          ? `${error.code} — ${error.detail}`
          : "Résolution impossible",
      );
    }
  };

  const freeze = async () => {
    try {
      await api.playlists.freeze(params().playlistId);
      setResolved(null);
      await reload();
    } catch (error) {
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Gel impossible",
      );
    }
  };

  const mark = async (trackId: string, origin: "pin" | "exclusion") => {
    try {
      await api.playlists.addItem(params().playlistId, { trackId, origin });
      await reload();
      if (resolved() !== null) await resolve();
    } catch (error) {
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Action impossible",
      );
    }
  };

  const remove = async (trackId: string) => {
    await api.playlists.removeItem(params().playlistId, trackId).catch(() => undefined);
    await reload();
  };

  let lastId = "";

  createEffect(() => {
    const id = params().playlistId;
    if (id === lastId) return;
    lastId = id;
    setPlaylist(null);
    setItems([]);
    setResolved(null);
    setMessage("");
    void reload();
  });

  const shown = () => resolved()?.items ?? items();

  return (
    <section>
      <Show
        when={playlist()}
        fallback={<p class="muted">{message().length > 0 ? message() : "Chargement…"}</p>}
      >
        {(detail) => (
          <>
            <p class="sub">
              <Link to="/playlists">← Playlists</Link>
            </p>
            <h1>{detail().name}</h1>
            <p class="sub">
              <span class="chip" data-kind={detail().mode === "manual" ? "gen" : "ctx"}>
                {detail().mode}
              </span>{" "}
              {detail().itemCount} pistes · {Math.round(detail().durationMs / 1000)}s
              <Show when={detail().frozen}>
                {" "}
                · <strong>gelée</strong>
              </Show>
            </p>
            <Show when={detail().rule}>{(rule) => <p class="mono muted">{rule()}</p>}</Show>

            <div class="actions">
              <button
                type="button"
                class="primary"
                disabled={items().length === 0}
                onClick={() =>
                  playQueue(
                    shown().map((item) => item.track),
                    0,
                  )
                }
              >
                Lire
              </button>
              <button type="button" class="link" onClick={() => void resolve()}>
                Aperçu résolution
              </button>
              <button
                type="button"
                class="link"
                disabled={detail().frozen}
                onClick={() => void freeze()}
              >
                Geler
              </button>
            </div>

            <Show when={resolved()}>
              {(preview) => (
                <p class="sub">
                  Résolution : {preview().itemCount} pistes ·{" "}
                  {Math.round(preview().durationMs / 1000)}s · aperçu non enregistré.
                </p>
              )}
            </Show>

            <Show when={message().length > 0}>
              <p class="error">{message()}</p>
            </Show>

            <div class="panel">
              <Show when={shown().length === 0}>
                <p class="muted">Playlist vide.</p>
              </Show>
              <For each={shown()}>
                {(item, position) => (
                  <div class="row">
                    <button
                      type="button"
                      class="play"
                      aria-label={`Lire ${item.track.title}`}
                      onClick={() =>
                        playQueue(
                          shown().map((entry) => entry.track),
                          position(),
                        )
                      }
                    >
                      ▶
                    </button>
                    <div class="title">
                      <span>{item.track.title}</span>
                      <small>
                        {item.track.artists.map((artist) => artist.name).join(" · ")} —{" "}
                        {item.track.albumTitle}
                      </small>
                    </div>
                    <span class="chip">{originChip(detail().mode, item.origin)}</span>
                    <DownloadButton track={item.track} />
                    <Show when={detail().mode !== "manual" && resolved() === null}>
                      <button
                        type="button"
                        class="link"
                        onClick={() => void mark(item.track.id, "pin")}
                      >
                        Pin
                      </button>
                      <button
                        type="button"
                        class="link"
                        onClick={() => void mark(item.track.id, "exclusion")}
                      >
                        Excl.
                      </button>
                    </Show>
                    <Show when={resolved() === null}>
                      <button type="button" class="link" onClick={() => void remove(item.track.id)}>
                        Retirer
                      </button>
                    </Show>
                  </div>
                )}
              </For>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}
