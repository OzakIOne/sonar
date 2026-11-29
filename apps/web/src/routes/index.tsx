import { Link, createFileRoute, useNavigate } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { Album, Artist, Playlist, Tag, Track } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { api } from "../lib/client.ts";
import { Cover } from "../components/cover.tsx";
import { Button } from "../components/ui/button.tsx";
import { Card, CardContent } from "../components/ui/card.tsx";
import { Input } from "../components/ui/input.tsx";
import { playQueue } from "../lib/player.ts";
import { bootstrapSession, session } from "../lib/session.ts";

const t = createTranslator("fr");

export const Route = createFileRoute("/")({
  component: HomePage,
});

const uniqueTracks = async (limit: number): Promise<ReadonlyArray<Track>> => {
  const plays = await api.scrobbles.list({ limit: 40 });
  const ids: string[] = [];
  for (const play of plays.items) {
    if (!ids.includes(play.trackId)) ids.push(play.trackId);
    if (ids.length >= limit) break;
  }
  const tracks = await Promise.all(ids.map((id) => api.library.track(id).catch(() => null)));
  return tracks.filter((track): track is Track => track !== null);
};

type TrackTileProps = {
  readonly track: Track;
  readonly tracks: ReadonlyArray<Track>;
};

const TrackTile = (props: TrackTileProps) => (
  <div class="tile">
    <div class="tile-cover">
      <Cover coverId={props.track.coverId} alt={props.track.title} />
      <button
        type="button"
        class="tile-play"
        aria-label={`${t("player.play")} ${props.track.title}`}
        onClick={() => playQueue(props.tracks, props.tracks.indexOf(props.track))}
      >
        ▶
      </button>
    </div>
    <span class="tile-title">{props.track.title}</span>
    <small>{props.track.artists.map((artist) => artist.name).join(" · ")}</small>
  </div>
);

function HomePage() {
  const navigate = useNavigate();
  const [state, setState] = createSignal<"loading" | "ready" | "signed-out" | "error">("loading");
  const [message, setMessage] = createSignal("");
  const [query, setQuery] = createSignal("");
  const [recent, setRecent] = createSignal<ReadonlyArray<Track>>([]);
  const [albums, setAlbums] = createSignal<ReadonlyArray<Album>>([]);
  const [artists, setArtists] = createSignal<ReadonlyArray<Artist>>([]);
  const [playlists, setPlaylists] = createSignal<ReadonlyArray<Playlist>>([]);
  const [moods, setMoods] = createSignal<ReadonlyArray<Tag>>([]);
  const [trackCount, setTrackCount] = createSignal(0);
  const [fallbackTracks, setFallbackTracks] = createSignal<ReadonlyArray<Track>>([]);
  const [moodShelves, setMoodShelves] = createSignal<
    ReadonlyArray<{ readonly tag: Tag; readonly tracks: ReadonlyArray<Track> }>
  >([]);

  const featuredTracks = () => (recent().length > 0 ? recent() : fallbackTracks());

  onMount(() => {
    void (async () => {
      try {
        await bootstrapSession();
        if (session.user() === null) {
          setState("signed-out");
          return;
        }
        const [stats, albumsPage, artistsPage, playlistsPage, tagsPage] = await Promise.all([
          api.library.stats(),
          api.library.albums({ limit: 12, sort: "-addedAt" }),
          api.library.artists({ limit: 12, sort: "name" }),
          api.playlists.list({ limit: 10, sort: "-updatedAt" }),
          api.tags.list({ limit: 200, sort: "facet" }),
        ]);
        setTrackCount(stats.tracks);
        setAlbums(albumsPage.items);
        setArtists(artistsPage.items);
        setPlaylists(playlistsPage.items);
        setMoods(
          tagsPage.items
            .filter((tag) => tag.facet === "contexte" || tag.facet === "mood")
            .slice(0, 10),
        );
        const played = await uniqueTracks(8).catch(() => []);
        setRecent(played);
        if (played.length === 0) {
          setFallbackTracks((await api.library.tracks({ limit: 8, sort: "-addedAt" })).items);
        }
        const moodTags = tagsPage.items
          .filter((tag) => tag.facet === "contexte" || tag.facet === "mood")
          .slice(0, 6);
        const shelves = await Promise.all(
          moodTags.map(async (tag) => ({
            tag,
            tracks: (
              await api.library
                .tracks({ tagId: tag.id, limit: 10 })
                .catch(() => ({ items: [] as ReadonlyArray<Track> }))
            ).items,
          })),
        );
        setMoodShelves(shelves.filter((shelf) => shelf.tracks.length > 0));
        setState("ready");
      } catch (error) {
        if (error instanceof SonarApiError && error.status === 401) {
          setState("signed-out");
          return;
        }
        setState("error");
        setMessage(
          error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Erreur inattendue",
        );
      }
    })();
  });

  const submitSearch = (event: SubmitEvent) => {
    event.preventDefault();
    const value = query().trim();
    void navigate({ to: "/library", search: value.length === 0 ? {} : { q: value } });
  };

  return (
    <section>
      <header class="home-hero">
        <h1>Accueil</h1>
        <p class="sub">
          {trackCount()} pistes dans la bibliothèque · {albums().length} albums récents ·{" "}
          {playlists().length} playlists
        </p>
        <Show when={state() === "ready"}>
          <form class="home-search" role="search" onSubmit={submitSearch}>
            <label class="home-search-label" for="home-search-input">
              {t("nav.search")}
            </label>
            <Input
              id="home-search-input"
              name="q"
              type="search"
              placeholder={t("search.placeholder")}
              value={query()}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
            <Button type="submit">Chercher</Button>
          </form>
        </Show>
      </header>

      <Show when={state() === "loading"}>
        <p class="muted">{t("player.loading")}</p>
      </Show>

      <Show when={state() === "signed-out"}>
        <Card>
          <CardContent>
            <p>{t("auth.signIn")} pour afficher ton accueil.</p>
            <Link to="/login" class="primary inline">
              {t("auth.signIn")}
            </Link>
          </CardContent>
        </Card>
      </Show>

      <Show when={state() === "error"}>
        <p class="error">{t("error.generic", { code: message() })}</p>
      </Show>

      <Show when={state() === "ready"}>
        <Show when={moods().length > 0}>
          <section class="home-section home-tags" aria-labelledby="home-tags-title">
            <div class="section-head">
              <h2 id="home-tags-title">{t("nav.tags")}</h2>
              <Link to="/tags" class="link">
                Tout voir
              </Link>
            </div>
            <div class="chips home-moods">
              <For each={moods()}>
                {(mood) => (
                  <Link
                    to="/library"
                    search={{ tagId: mood.id }}
                    class="chip"
                    data-kind={mood.facet === "contexte" ? "ctx" : "gen"}
                  >
                    {mood.name}
                  </Link>
                )}
              </For>
            </div>
          </section>
        </Show>

        <Show when={featuredTracks().length > 0}>
          <section class="home-section" aria-labelledby="home-recent-title">
            <div class="section-head">
              <h2 id="home-recent-title">
                {recent().length > 0 ? "Réécouter" : "Derniers ajouts"}
              </h2>
              <Link to="/library" class="link">
                Tout voir
              </Link>
            </div>
            <div class="shelf">
              <For each={featuredTracks()}>
                {(track) => <TrackTile track={track} tracks={featuredTracks()} />}
              </For>
            </div>
          </section>
        </Show>

        <section class="home-section" aria-labelledby="home-library-title">
          <div class="section-head">
            <h2 id="home-library-title">De votre bibliothèque</h2>
            <Link to="/playlists" class="link">
              Nouvelle playlist
            </Link>
          </div>
          <Show
            when={playlists().length > 0}
            fallback={
              <p class="muted">
                Aucune playlist pour l'instant — crée la première depuis Playlists.
              </p>
            }
          >
            <div class="shelf">
              <For each={playlists()}>
                {(playlist) => (
                  <Link
                    to="/playlists/$playlistId"
                    params={{ playlistId: playlist.id }}
                    class="tile"
                  >
                    <div class="tile-cover placeholder" aria-hidden="true">
                      ♪
                    </div>
                    <span class="tile-title">{playlist.name}</span>
                    <small>
                      {playlist.itemCount} pistes · {playlist.mode}
                    </small>
                  </Link>
                )}
              </For>
            </div>
          </Show>
        </section>

        <For each={moodShelves()}>
          {(shelf) => (
            <section class="home-section" aria-labelledby={`home-shelf-title-${shelf.tag.id}`}>
              <div class="section-head">
                <h2 id={`home-shelf-title-${shelf.tag.id}`}>{shelf.tag.name}</h2>
                <Link to="/library" search={{ tagId: shelf.tag.id }} class="link">
                  Tout voir
                </Link>
              </div>
              <div class="shelf">
                <For each={shelf.tracks}>
                  {(track) => <TrackTile track={track} tracks={shelf.tracks} />}
                </For>
              </div>
            </section>
          )}
        </For>

        <Show when={albums().length > 0}>
          <section class="home-section" aria-labelledby="home-new-title">
            <div class="section-head">
              <h2 id="home-new-title">Nouveautés</h2>
              <Link to="/albums" class="link">
                Tout voir
              </Link>
            </div>
            <div class="shelf">
              <For each={albums()}>
                {(album) => (
                  <Link to="/albums/$albumId" params={{ albumId: album.id }} class="tile">
                    <Cover coverId={album.coverId} alt={album.title} />
                    <span class="tile-title">{album.title}</span>
                    <small>
                      {album.artists.map((artist) => artist.name).join(" · ")}
                      {album.year === null ? "" : ` · ${album.year}`}
                    </small>
                  </Link>
                )}
              </For>
            </div>
          </section>
        </Show>

        <Show when={artists().length > 0}>
          <section class="home-section" aria-labelledby="home-artists-title">
            <div class="section-head">
              <h2 id="home-artists-title">Vos artistes</h2>
              <Link to="/artists" class="link">
                Tout voir
              </Link>
            </div>
            <div class="shelf">
              <For each={artists()}>
                {(artist) => (
                  <Link to="/artists/$artistId" params={{ artistId: artist.id }} class="tile">
                    <div class="tile-cover placeholder artist" aria-hidden="true">
                      {artist.name.slice(0, 1)}
                    </div>
                    <span class="tile-title">{artist.name}</span>
                    <small>{artist.albumCount} albums</small>
                  </Link>
                )}
              </For>
            </div>
          </section>
        </Show>
      </Show>
    </section>
  );
}
