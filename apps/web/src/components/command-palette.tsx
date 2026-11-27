import { useNavigate } from "@tanstack/solid-router";
import { For, Show, createEffect, createSignal, onCleanup, onMount } from "solid-js";
import type { Album, Artist, SearchResponse, Track } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";

const t = createTranslator("fr");

interface Command {
  readonly id: string;
  readonly label: string;
  readonly hint: string;
  readonly run: () => void;
}

export function CommandPalette() {
  const navigate = useNavigate();
  const [open, setOpen] = createSignal(false);
  const [query, setQuery] = createSignal("");
  const [selected, setSelected] = createSignal(0);
  const [results, setResults] = createSignal<SearchResponse | null>(null);
  let input: HTMLInputElement | undefined;

  const commands = (): ReadonlyArray<Command> => [
    { id: "library", label: t("nav.library"), hint: "g l", run: () => void navigate({ to: "/" }) },
    { id: "albums", label: "Albums", hint: "g a", run: () => void navigate({ to: "/albums" }) },
    { id: "artists", label: "Artistes", hint: "g r", run: () => void navigate({ to: "/artists" }) },
    { id: "tags", label: t("nav.tags"), hint: "g t", run: () => void navigate({ to: "/tags" }) },
    {
      id: "playlists",
      label: t("nav.playlists"),
      hint: "g p",
      run: () => void navigate({ to: "/playlists" }),
    },
    {
      id: "discover",
      label: "Découvrir",
      hint: "g d",
      run: () => void navigate({ to: "/discover" }),
    },
    { id: "query", label: t("nav.query"), hint: "g q", run: () => void navigate({ to: "/query" }) },
    { id: "queue", label: t("nav.queue"), hint: "g f", run: () => void navigate({ to: "/queue" }) },
    {
      id: "offline",
      label: "Hors-ligne",
      hint: "g o",
      run: () => void navigate({ to: "/offline" }),
    },
    {
      id: "settings",
      label: t("nav.settings"),
      hint: "g s",
      run: () => void navigate({ to: "/settings" }),
    },
  ];

  const tracks = (): ReadonlyArray<Track> => results()?.tracks.items ?? [];
  const albums = (): ReadonlyArray<Album> => results()?.albums.items ?? [];
  const artists = (): ReadonlyArray<Artist> => results()?.artists.items ?? [];

  const filtered = (): ReadonlyArray<Command> => {
    const needle = query().toLowerCase();
    if (needle.length === 0) return commands();
    return commands().filter((command) => command.label.toLowerCase().includes(needle));
  };

  const total = () => filtered().length + tracks().length + albums().length + artists().length;

  const close = () => {
    setOpen(false);
    setQuery("");
    setResults(null);
    setSelected(0);
  };

  const openPalette = () => {
    setOpen(true);
    setSelected(0);
    queueMicrotask(() => input?.focus());
  };

  const activate = (index: number) => {
    const commandList = filtered();
    if (index < commandList.length) {
      commandList[index]?.run();
      close();
      return;
    }
    let cursor = index - commandList.length;
    if (cursor < tracks().length) {
      const track = tracks()[cursor];
      if (track !== undefined) playQueue([track], 0);
      close();
      return;
    }
    cursor -= tracks().length;
    if (cursor < albums().length) {
      const album = albums()[cursor];
      if (album !== undefined)
        void navigate({ to: "/albums/$albumId", params: { albumId: album.id } });
      close();
      return;
    }
    cursor -= albums().length;
    const artist = artists()[cursor];
    if (artist !== undefined)
      void navigate({ to: "/artists/$artistId", params: { artistId: artist.id } });
    close();
  };

  createEffect(() => {
    const value = query();
    if (!open() || value.trim().length < 2) {
      setResults(null);
      return;
    }
    const timer = setTimeout(() => {
      api.library
        .search({ q: value.trim(), limit: 8 })
        .then((response) => {
          setResults(response);
          setSelected(0);
        })
        .catch(() => setResults(null));
    }, 180);
    onCleanup(() => clearTimeout(timer));
  });

  onMount(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (open()) close();
        else openPalette();
        return;
      }
      if (!open()) return;
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setSelected((index) => Math.min(total() - 1, index + 1));
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setSelected((index) => Math.max(0, index - 1));
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        activate(selected());
      }
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
    });
  });

  return (
    <Show when={open()}>
      <div class="palette-backdrop" onClick={close}>
        <div class="palette" onClick={(event) => event.stopPropagation()}>
          <input
            ref={(element) => {
              input = element;
            }}
            placeholder="Aller à… ou chercher un titre, un album, un artiste"
            value={query()}
            onInput={(event) => {
              setQuery(event.currentTarget.value);
              setSelected(0);
            }}
          />
          <div class="palette-list">
            <For each={filtered()}>
              {(command, index) => (
                <button
                  type="button"
                  class="palette-row"
                  classList={{ selected: selected() === index() }}
                  onMouseEnter={() => setSelected(index())}
                  onClick={() => activate(index())}
                >
                  <span>{command.label}</span>
                  <span class="mono muted">{command.hint}</span>
                </button>
              )}
            </For>
            <For each={tracks()}>
              {(track, index) => (
                <button
                  type="button"
                  class="palette-row"
                  classList={{ selected: selected() === filtered().length + index() }}
                  onMouseEnter={() => setSelected(filtered().length + index())}
                  onClick={() => activate(filtered().length + index())}
                >
                  <span>{track.title}</span>
                  <span class="mono muted">
                    {track.artists.map((artist) => artist.name).join(" · ")}
                  </span>
                </button>
              )}
            </For>
            <For each={albums()}>
              {(album, index) => (
                <button
                  type="button"
                  class="palette-row"
                  classList={{
                    selected: selected() === filtered().length + tracks().length + index(),
                  }}
                  onMouseEnter={() => setSelected(filtered().length + tracks().length + index())}
                  onClick={() => activate(filtered().length + tracks().length + index())}
                >
                  <span>{album.title}</span>
                  <span class="mono muted">album · {album.year ?? ""}</span>
                </button>
              )}
            </For>
            <For each={artists()}>
              {(artist, index) => (
                <button
                  type="button"
                  class="palette-row"
                  classList={{
                    selected:
                      selected() ===
                      filtered().length + tracks().length + albums().length + index(),
                  }}
                  onMouseEnter={() =>
                    setSelected(filtered().length + tracks().length + albums().length + index())
                  }
                  onClick={() =>
                    activate(filtered().length + tracks().length + albums().length + index())
                  }
                >
                  <span>{artist.name}</span>
                  <span class="mono muted">artiste</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </div>
    </Show>
  );
}
