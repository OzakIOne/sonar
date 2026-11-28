import { Show, createEffect, onCleanup, onMount } from "solid-js";
import { createTranslator } from "@sonar/i18n";
import { api } from "../lib/client.ts";
import { isInteractiveTarget } from "../lib/keyboard.ts";
import {
  next,
  player,
  previous,
  setPlayingState,
  setPositionState,
  streamUrlFor,
} from "../lib/player.ts";

const t = createTranslator("fr");

let audio: HTMLAudioElement | undefined;
let objectUrl: string | undefined;
let generation = 0;

export function PlayerBar() {
  const toggle = () => {
    if (audio === undefined) return;
    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
  };

  const skipNext = () => {
    if (!next() && audio !== undefined) audio.pause();
  };

  onMount(() => {
    audio = new Audio();
    audio.preload = "metadata";
    audio.addEventListener("play", () => setPlayingState(true));
    audio.addEventListener("pause", () => setPlayingState(false));
    audio.addEventListener("timeupdate", () => setPositionState(audio?.currentTime ?? 0));
    audio.addEventListener("ended", skipNext);
    const onKey = (event: KeyboardEvent) => {
      if (isInteractiveTarget(event.target)) return;
      if (event.code === "Space") {
        event.preventDefault();
        toggle();
      }
      if (event.code === "ArrowRight" && event.altKey) skipNext();
      if (event.code === "ArrowLeft" && event.altKey) previous();
    };
    window.addEventListener("keydown", onKey);
    onCleanup(() => {
      window.removeEventListener("keydown", onKey);
      audio?.pause();
    });
  });

  createEffect(() => {
    const track = player.current();
    generation += 1;
    const token = generation;
    if (audio === undefined) return;
    if (track === null) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      if (objectUrl !== undefined) {
        URL.revokeObjectURL(objectUrl);
        objectUrl = undefined;
      }
      if ("mediaSession" in navigator) navigator.mediaSession.metadata = null;
      return;
    }
    const previousUrl = objectUrl;
    audio.pause();
    void streamUrlFor(track).then((url) => {
      if (audio === undefined || token !== generation) {
        if (url.startsWith("blob:")) URL.revokeObjectURL(url);
        return;
      }
      if (previousUrl !== undefined && previousUrl.startsWith("blob:")) {
        URL.revokeObjectURL(previousUrl);
      }
      objectUrl = url.startsWith("blob:") ? url : undefined;
      audio.src = url;
      audio.load();
      void audio.play().catch(() => setPlayingState(false));
    });
    if ("mediaSession" in navigator) {
      const artwork =
        track.coverId === null
          ? []
          : [{ src: api.urls.cover("album", track.coverId), sizes: "512x512" }];
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artists.map((artist) => artist.name).join(" · "),
        album: track.albumTitle ?? "",
        artwork,
      });
      navigator.mediaSession.setActionHandler("play", () => {
        void audio?.play();
      });
      navigator.mediaSession.setActionHandler("pause", () => audio?.pause());
      navigator.mediaSession.setActionHandler("nexttrack", skipNext);
      navigator.mediaSession.setActionHandler("previoustrack", () => {
        previous();
      });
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
