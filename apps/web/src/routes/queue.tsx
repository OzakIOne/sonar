import { createFileRoute } from "@tanstack/solid-router";
import { For, Show } from "solid-js";
import { createTranslator } from "@sonar/i18n";
import { clearQueue, player, removeAt } from "../lib/player.ts";

const t = createTranslator("fr");

export const Route = createFileRoute("/queue")({
  component: QueuePage,
});

function QueuePage() {
  return (
    <section>
      <h1>{t("nav.queue")}</h1>
      <p class="sub">File d'attente locale : elle survit aux navigations, pas au rechargement.</p>
      <Show when={player.queue().length > 0} fallback={<p class="muted">{t("queue.empty")}</p>}>
        <div class="panel">
          <For each={player.queue()}>
            {(track, position) => (
              <div class="row" classList={{ selected: position() === player.index() }}>
                <span class="mono muted">{position() + 1}</span>
                <div class="title">
                  <span>{track.title}</span>
                  <small>{track.artists.map((artist) => artist.name).join(" · ")}</small>
                </div>
                <button type="button" class="link" onClick={() => removeAt(position())}>
                  Retirer
                </button>
              </div>
            )}
          </For>
        </div>
        <p>
          <button type="button" class="link" onClick={() => clearQueue()}>
            Vider la file
          </button>
        </p>
      </Show>
    </section>
  );
}
