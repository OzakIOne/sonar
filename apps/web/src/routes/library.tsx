import { createFileRoute, Link } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { Tag, Track } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { api } from "../lib/client.ts";
import { player, playQueue } from "../lib/player.ts";
import { isInteractiveTarget } from "../lib/keyboard.ts";
import { DownloadButton } from "../components/download-button.tsx";
import { TagEditor } from "../components/tag-editor.tsx";
import { bootstrapSession, session } from "../lib/session.ts";

const t = createTranslator("fr");

export const Route = createFileRoute("/library")({
  component: LibraryPage,
});

const sorts = [
  { value: "-addedAt", label: "Récents" },
  { value: "title", label: "Titre" },
  { value: "artist", label: "Artiste" },
  { value: "-playCount", label: "Écoutés" },
] as const;

function LibraryPage() {
  const [tracks, setTracks] = createSignal<ReadonlyArray<Track>>([]);
  const [total, setTotal] = createSignal(0);
  const [version, setVersion] = createSignal("—");
  const [state, setState] = createSignal<"loading" | "ready" | "signed-out" | "error">("loading");
  const [message, setMessage] = createSignal("");
  const [query, setQuery] = createSignal("");
  const [sort, setSort] = createSignal<string>("-addedAt");
  const [tagId, setTagId] = createSignal("");
  const [tags, setTags] = createSignal<ReadonlyArray<Tag>>([]);
  const [touched, setTouched] = createSignal(false);
  const [selected, setSelected] = createSignal(-1);
  const [loadingMore, setLoadingMore] = createSignal(false);
  const [taggedTrack, setTaggedTrack] = createSignal<string | null>(null);
  let searchInput: HTMLInputElement | undefined;

  const load = async (params: {
    q: string | undefined;
    sort: string;
    tagId: string | undefined;
  }) => {
    const page = await api.library.tracks({
      q: params.q,
      sort: params.sort,
      tagId: params.tagId,
      limit: 50,
    });
    setTracks(page.items);
    setTotal(page.total);
    setState("ready");
  };

  const loadMore = async () => {
    if (loadingMore() || tracks().length >= total()) return;
    setLoadingMore(true);
    try {
      const page = await api.library.tracks({
        q: query().trim().length > 0 ? query().trim() : undefined,
        sort: sort(),
        tagId: tagId().length > 0 ? tagId() : undefined,
        limit: 50,
        offset: tracks().length,
      });
      setTracks((existing) => [...existing, ...page.items]);
      setTotal(page.total);
    } finally {
      setLoadingMore(false);
    }
  };

  const refresh = () =>
    load({
      q: query().trim().length > 0 ? query().trim() : undefined,
      sort: sort(),
      tagId: tagId().length > 0 ? tagId() : undefined,
    });

  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      if (isInteractiveTarget(event.target)) return;
      if (event.key === "/") {
        event.preventDefault();
        searchInput?.focus();
        return;
      }
      if (event.key === "j" || event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((index) => Math.min(tracks().length - 1, index + 1));
        return;
      }
      if (event.key === "k" || event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((index) => Math.max(0, index - 1));
        return;
      }
      if (event.key === "Enter" && selected() >= 0) {
        event.preventDefault();
        playQueue(tracks(), selected());
      }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => window.removeEventListener("keydown", onKey));

    const params = new URLSearchParams(window.location.search);
    const initialQuery = params.get("q");
    const initialTag = params.get("tagId");
    if (initialQuery !== null && initialQuery.length > 0) {
      setQuery(initialQuery);
      setTouched(true);
    }
    if (initialTag !== null && initialTag.length > 0) {
      setTagId(initialTag);
      setTouched(true);
    }

    void (async () => {
      try {
        const health = await api.system.version();
        setVersion(health.version);
        await bootstrapSession();
        if (session.user() === null) {
          setState("signed-out");
          return;
        }
        setTags((await api.tags.list({ limit: 200, sort: "facet" })).items);
        await refresh();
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

  createEffect(() => {
    const params = {
      q: query().trim().length > 0 ? query().trim() : undefined,
      sort: sort(),
      tagId: tagId().length > 0 ? tagId() : undefined,
    };
    if (!touched() || state() !== "ready") return;
    const timer = setTimeout(() => {
      void load(params).catch((error: unknown) => {
        setMessage(error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Erreur");
      });
    }, 180);
    onCleanup(() => clearTimeout(timer));
  });

  return (
    <section>
      <h1>{t("nav.library")}</h1>
      <p class="sub">
        sonar <span class="mono">v{version()}</span> · {total()} pistes · <span class="kbd">/</span>{" "}
        pour chercher
      </p>

      <Show when={state() === "loading"}>
        <p class="muted">{t("player.loading")}</p>
      </Show>

      <Show when={state() === "signed-out"}>
        <div class="panel">
          <p>{t("auth.signIn")} pour accéder à la bibliothèque.</p>
          <Link to="/login" class="primary inline">
            {t("auth.signIn")}
          </Link>
        </div>
      </Show>

      <Show when={state() === "error"}>
        <p class="error">{t("error.generic", { code: message() })}</p>
      </Show>

      <Show when={state() === "ready"}>
        <div class="filters">
          <input
            ref={(element) => {
              searchInput = element;
            }}
            type="search"
            placeholder={t("search.placeholder")}
            value={query()}
            onInput={(event) => {
              setTouched(true);
              setQuery(event.currentTarget.value);
            }}
            aria-label={t("nav.search")}
          />
          <select
            value={sort()}
            onChange={(event) => {
              setTouched(true);
              setSort(event.currentTarget.value);
            }}
            aria-label="Tri"
          >
            <For each={sorts}>
              {(option) => <option value={option.value}>{option.label}</option>}
            </For>
          </select>
          <select
            value={tagId()}
            onChange={(event) => {
              setTouched(true);
              setTagId(event.currentTarget.value);
            }}
            aria-label="Tag"
          >
            <option value="">Tous les tags</option>
            <For each={tags()}>
              {(tag) => (
                <option value={tag.id}>
                  {tag.facet} · {tag.name}
                </option>
              )}
            </For>
          </select>
        </div>

        <Show when={message().length > 0}>
          <p class="error">{message()}</p>
        </Show>

        <Show when={tracks().length === 0}>
          <p class="muted">{t("search.empty", { query: query() })}</p>
        </Show>

        <div class="panel">
          <For each={tracks()}>
            {(track, position) => (
              <div class="row" classList={{ selected: position() === selected() }}>
                <button
                  type="button"
                  class="play"
                  aria-label={`${t("player.play")} ${track.title}`}
                  onClick={() => playQueue(tracks(), position())}
                >
                  ▶
                </button>
                <div class="title">
                  <span>{track.title}</span>
                  <small>
                    {track.artists.map((artist) => artist.name).join(" · ")} — {track.albumTitle}
                  </small>
                </div>
                <DownloadButton track={track} />
                <button type="button" class="link" onClick={() => setTaggedTrack(track.id)}>
                  Tags
                </button>
                <span class="chip" data-kind="gen">
                  {track.version ?? "—"}
                </span>
                <span class="mono muted">{Math.round(track.durationMs / 1000)}s</span>
              </div>
            )}
          </For>
        </div>

        <Show keyed when={taggedTrack()}>
          {(trackId) => (
            <div class="panel tag-panel">
              <h2>Tags de la piste</h2>
              <TagEditor target={{ type: "track", id: trackId }} />
            </div>
          )}
        </Show>

        <Show when={tracks().length < total()}>
          <p>
            <button
              type="button"
              class="primary small"
              disabled={loadingMore()}
              onClick={() => void loadMore()}
            >
              {loadingMore() ? "Chargement…" : `Charger la suite (${tracks().length}/${total()})`}
            </button>
          </p>
        </Show>

        <p>
          <Link to="/queue" class="link">
            {t("nav.queue")} ({player.queue().length})
          </Link>
        </p>
      </Show>
    </section>
  );
}
