import { createFileRoute } from "@tanstack/solid-router";
import { For, Show, createSignal, onMount } from "solid-js";
import type { Track } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { api } from "../lib/client.ts";
import { playQueue } from "../lib/player.ts";

const t = createTranslator("fr");

export const Route = createFileRoute("/")({
  component: LibraryPage,
});

function LibraryPage() {
  const [tracks, setTracks] = createSignal<ReadonlyArray<Track>>([]);
  const [total, setTotal] = createSignal(0);
  const [version, setVersion] = createSignal("—");
  const [state, setState] = createSignal<"loading" | "ready" | "signed-out" | "error">("loading");
  const [message, setMessage] = createSignal("");

  onMount(async () => {
    try {
      const health = await api.system.version();
      setVersion(health.version);
      const status = await api.auth.status();
      if (!status.authenticated) {
        setState("signed-out");
        return;
      }
      const page = await api.library.tracks({ limit: 50, sort: "-addedAt" });
      setTracks(page.items);
      setTotal(page.total);
      setState("ready");
    } catch (error) {
      setState("error");
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Erreur inattendue",
      );
    }
  });

  return (
    <section>
      <h1>{t("nav.library")}</h1>
      <p class="sub">
        sonar <span class="mono">v{version()}</span> · squelette S2 sans choix de layout · {total()}{" "}
        pistes
      </p>

      <Show when={state() === "loading"}>
        <p class="muted">{t("player.loading")}</p>
      </Show>

      <Show when={state() === "signed-out"}>
        <div class="panel">
          <p>{t("library.empty")}</p>
          <p class="muted">
            Connecte-toi via l'API (`POST /auth/login`) : l'écran de connexion arrive avec la
            variante choisie.
          </p>
        </div>
      </Show>

      <Show when={state() === "error"}>
        <p class="error">{t("error.generic", { code: message() })}</p>
      </Show>

      <Show when={state() === "ready"}>
        <div class="panel">
          <For each={tracks()}>
            {(track) => (
              <div class="row">
                <button
                  type="button"
                  class="play"
                  aria-label={`${t("player.play")} ${track.title}`}
                  onClick={() => playQueue(tracks(), tracks().indexOf(track))}
                >
                  ▶
                </button>
                <div class="title">
                  <span>{track.title}</span>
                  <small>
                    {track.artists.map((artist) => artist.name).join(" · ")} — {track.albumTitle}
                  </small>
                </div>
                <span class="chip" data-kind="gen">
                  {track.version ?? "—"}
                </span>
                <span class="mono muted">{Math.round(track.durationMs / 1000)}s</span>
              </div>
            )}
          </For>
        </div>
      </Show>
    </section>
  );
}
