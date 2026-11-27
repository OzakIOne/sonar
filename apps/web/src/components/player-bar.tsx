import { Show, createEffect, onCleanup, onMount } from "solid-js";
import { createTranslator } from "@sonar/i18n";
import {
  player,
  setDurationState,
  setPlayingState,
  setPositionState,
  streamUrlFor,
} from "../lib/player.ts";
import { api } from "../lib/client.ts";

const t = createTranslator("fr");

let audio: HTMLAudioElement | undefined;

export function PlayerBar() {
  const toggle = () => {
    if (audio === undefined) return;
    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
  };

  onMount(() => {
    audio = new Audio();
    audio.preload = "metadata";
    audio.addEventListener("play", () => setPlayingState(true));
    audio.addEventListener("pause", () => setPlayingState(false));
    audio.addEventListener("timeupdate", () => setPositionState(audio?.currentTime ?? 0));
    audio.addEventListener("durationchange", () => {
      const value = audio?.duration ?? 0;
      if (Number.isFinite(value) && value > 0) setDurationState(value);
    });
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space") return;
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      audio?.pause();
    });
  });

  createEffect(() => {
    const track = player.current();
    if (audio === undefined || track === null) return;
    audio.src = streamUrlFor(track);
    audio.load();
    void audio.play().catch(() => setPlayingState(false));
    if ("mediaSession" in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artists.map((artist) => artist.name).join(" · "),
        album: track.albumTitle ?? "",
        artwork: [{ src: api.urls.cover("album", track.albumId), sizes: "512x512" }],
      });
      navigator.mediaSession.setActionHandler("play", () => {
        void audio?.play();
      });
      navigator.mediaSession.setActionHandler("pause", () => audio?.pause());
    }
  });

  return (
    <Show when={player.current()}>
      {(track) => (
        <footer class="player">
          <button
            type="button"
            onClick={toggle}
            aria-label={player.playing() ? t("player.pause") : t("player.play")}
          >
            {player.playing() ? "❚❚" : "▶"}
          </button>
          <div class="title">
            <span>{track().title}</span>
            <small>
              {track()
                .artists.map((artist) => artist.name)
                .join(" · ")}
            </small>
          </div>
          <span class="mono muted">
            {Math.floor(player.position())}s / {Math.round(track().durationMs / 1000)}s
          </span>
        </footer>
      )}
    </Show>
  );
}
