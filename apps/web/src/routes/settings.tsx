import { createFileRoute } from "@tanstack/solid-router";
import { Show, createSignal, onMount } from "solid-js";
import type { ScrobblingStatus } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { api } from "../lib/client.ts";

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

function SettingsPage() {
  const [status, setStatus] = createSignal<ScrobblingStatus | null>(null);
  const [message, setMessage] = createSignal("");

  onMount(async () => {
    try {
      setStatus(await api.scrobbles.settings());
    } catch (error) {
      setMessage(
        error instanceof SonarApiError ? `${error.code} — ${error.detail}` : "Erreur inattendue",
      );
    }
  });

  return (
    <section>
      <h1>Réglages</h1>
      <p class="sub">Scrobble, format audio et plafond hors-ligne arrivent avec les écrans S2.</p>
      <Show when={message().length > 0}>
        <p class="error">{message()}</p>
      </Show>
      <Show when={status() !== null}>
        <div class="panel">
          <div class="row">
            <span class="title">Scrobble</span>
            <span class="mono">{status()?.enabled ? "activé" : "désactivé"}</span>
          </div>
          <div class="row">
            <span class="title">Last.fm</span>
            <span class="mono">{status()?.lastfmConnected ? "connecté" : "non connecté"}</span>
          </div>
          <div class="row">
            <span class="title">ListenBrainz</span>
            <span class="mono">
              {status()?.listenbrainzConnected ? "connecté" : "non connecté"}
            </span>
          </div>
          <div class="row">
            <span class="title">En attente</span>
            <span class="mono">{status()?.pendingScrobbles ?? 0}</span>
          </div>
        </div>
      </Show>
    </section>
  );
}
