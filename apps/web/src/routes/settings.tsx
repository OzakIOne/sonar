import { Link, createFileRoute } from "@tanstack/solid-router";
import { Show, createSignal, onMount } from "solid-js";
import type { ScrobblingStatus } from "@sonar/api-client";
import { SonarApiError } from "@sonar/api-client";
import { createTranslator } from "@sonar/i18n";
import { api } from "../lib/client.ts";

const t = createTranslator("fr");

export const Route = createFileRoute("/settings")({
  component: SettingsPage,
});

function SettingsPage() {
  const [status, setStatus] = createSignal<ScrobblingStatus | null>(null);
  const [token, setToken] = createSignal("");
  const [message, setMessage] = createSignal("");
  const [notice, setNotice] = createSignal("");

  const refresh = async () => {
    try {
      setStatus(await api.scrobbles.settings());
    } catch (error) {
      setMessage(
        error instanceof SonarApiError
          ? `${error.code} — ${error.detail}`
          : "Réglages indisponibles",
      );
    }
  };

  const apply = async (body: { enabled?: boolean; listenbrainzToken?: string | null }) => {
    setMessage("");
    setNotice("");
    try {
      setStatus(await api.scrobbles.updateSettings(body));
      setToken("");
      setNotice("Enregistré.");
    } catch (error) {
      setMessage(
        error instanceof SonarApiError
          ? `${error.code} — ${error.detail}`
          : "Échec de l'enregistrement",
      );
    }
  };

  const exportLibrary = async () => {
    const dump = await api.library.export();
    const blob = new Blob([JSON.stringify(dump, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `sonar-export-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const connectLastfm = async () => {
    setMessage("");
    try {
      const start = await api.scrobbles.lastfmStart();
      window.location.assign(start.url);
    } catch (error) {
      setMessage(
        error instanceof SonarApiError
          ? `${error.code} — ${error.detail}`
          : "Connexion Last.fm impossible",
      );
    }
  };

  const disconnectLastfm = async () => {
    await api.scrobbles.lastfmDisconnect().catch(() => undefined);
    await refresh();
  };

  onMount(() => {
    void refresh();
  });

  return (
    <section>
      <h1>{t("nav.settings")}</h1>
      <p class="sub">
        Le scrobble est opt-in. Les tokens sont chiffrés côté serveur et ne sont jamais renvoyés au
        client.
      </p>

      <Show when={message().length > 0}>
        <p class="error">{message()}</p>
      </Show>
      <Show when={notice().length > 0}>
        <p class="muted">{notice()}</p>
      </Show>

      <h2>Données</h2>
      <div class="panel">
        <p class="muted">
          Export JSON des facettes, tags, assertions, playlists et vues. Les fichiers audio ne sont
          pas inclus.
        </p>
        <button type="button" class="primary" onClick={() => void exportLibrary()}>
          Exporter la bibliothèque
        </button>
      </div>

      <h2>Navigation</h2>
      <div class="panel nav-list">
        <Link to="/artists">Artistes</Link>
        <Link to="/tags">Tags</Link>
        <Link to="/query">Requête</Link>
        <Link to="/queue">File d'attente</Link>
        <Link to="/offline">Hors-ligne</Link>
        <Link to="/imports">Imports</Link>
      </div>

      <Show when={status()} fallback={<p class="muted">{t("player.loading")}</p>}>
        {(current) => (
          <>
            <h2>Scrobble</h2>
            <div class="panel">
              <div class="row">
                <div class="title">
                  <span>{t("settings.scrobbling")}</span>
                  <small>Active l'envoi vers les services connectés.</small>
                </div>
                <button
                  type="button"
                  class="primary"
                  onClick={() => void apply({ enabled: !current().enabled })}
                >
                  {current().enabled ? "Désactiver" : "Activer"}
                </button>
              </div>
              <div class="row">
                <div class="title">
                  <span>En attente</span>
                  <small>
                    {current().lastDeliveredAt === null
                      ? "Aucun envoi réussi pour l'instant."
                      : `Dernier envoi : ${current().lastDeliveredAt}`}
                  </small>
                </div>
                <span class="mono">{current().pendingScrobbles}</span>
              </div>
            </div>

            <h2>ListenBrainz</h2>
            <form
              class="panel"
              onSubmit={(event) => {
                event.preventDefault();
                if (token().trim().length === 0) return;
                void apply({ listenbrainzToken: token().trim() });
              }}
            >
              <p class="muted">
                {current().listenbrainzConnected
                  ? "Token enregistré. Coller un nouveau token le remplace."
                  : "Aucun token. Colle ton token ListenBrainz (profil → API)."}
              </p>
              <div class="inline-form">
                <input
                  type="password"
                  placeholder="Token ListenBrainz"
                  value={token()}
                  onInput={(event) => setToken(event.currentTarget.value)}
                  autocomplete="off"
                />
                <button type="submit" class="primary">
                  Enregistrer
                </button>
                <Show when={current().listenbrainzConnected}>
                  <button
                    type="button"
                    class="link"
                    onClick={() => void apply({ listenbrainzToken: null })}
                  >
                    Effacer
                  </button>
                </Show>
              </div>
            </form>

            <h2>Last.fm</h2>
            <div class="panel">
              <Show
                when={current().lastfmConnected}
                fallback={
                  <>
                    <p class="muted">
                      Clés serveur requises (`LASTFM_API_KEY`, `LASTFM_SHARED_SECRET`). Sans elles,
                      l'API répond `503 lastfm_not_configured`.
                    </p>
                    <button type="button" class="primary" onClick={() => void connectLastfm()}>
                      Connecter Last.fm
                    </button>
                  </>
                }
              >
                <div class="row">
                  <div class="title">
                    <span>{current().lastfmUsername ?? "Last.fm"}</span>
                    <small>Session chiffrée côté serveur.</small>
                  </div>
                  <button type="button" class="link" onClick={() => void disconnectLastfm()}>
                    Déconnecter
                  </button>
                </div>
              </Show>
            </div>
          </>
        )}
      </Show>
    </section>
  );
}
