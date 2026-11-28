/// <reference types="vite/client" />
import { HeadContent, Link, Scripts, createRootRoute } from "@tanstack/solid-router";
import { Show, onMount } from "solid-js";
import type * as Solid from "solid-js";
import { HydrationScript } from "solid-js/web";
import { createTranslator } from "@sonar/i18n";
import appCss from "../styles/app.css?url";
import { PlayerBar } from "../components/player-bar.tsx";
import { RuleEditor } from "../components/rule-editor.tsx";
import { CommandPalette } from "../components/command-palette.tsx";
import { bootstrapSession, session, signOut } from "../lib/session.ts";

const t = createTranslator("fr");

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charset: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#0b0c0e" },
      { title: "sonar" },
      { name: "description", content: "Musique auto-hébergée, tags et playlists sans compromis." },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "icon", href: "/icon.svg", type: "image/svg+xml" },
      { rel: "apple-touch-icon", href: "/icon.svg" },
    ],
  }),
  shellComponent: RootDocument,
  notFoundComponent: () => <p class="muted">Page introuvable.</p>,
});

function RootDocument(props: { children: Solid.JSX.Element }) {
  onMount(() => {
    void bootstrapSession();
    if ("serviceWorker" in navigator && import.meta.env.PROD) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
  });

  return (
    <html lang="fr">
      <head>
        <HydrationScript />
      </head>
      <body>
        <HeadContent />
        <div class="console">
          <aside class="rail">
            <Link to="/" class="brand">
              sonar
            </Link>
            <nav class="rail-nav">
              <Link to="/" activeOptions={{ exact: true }} activeProps={{ class: "active" }}>
                Accueil
              </Link>
              <Link to="/library" activeProps={{ class: "active" }}>
                {t("nav.library")}
              </Link>
              <Link to="/albums" activeProps={{ class: "active" }}>
                Albums
              </Link>
              <Link to="/artists" activeProps={{ class: "active" }}>
                Artistes
              </Link>
              <Link to="/tags" activeProps={{ class: "active" }}>
                {t("nav.tags")}
              </Link>
              <Link to="/playlists" activeProps={{ class: "active" }}>
                {t("nav.playlists")}
              </Link>
              <Link to="/discover" activeProps={{ class: "active" }}>
                Découvrir
              </Link>
              <Link to="/query" activeProps={{ class: "active" }}>
                {t("nav.query")}
              </Link>
              <Link to="/queue" activeProps={{ class: "active" }}>
                {t("nav.queue")}
              </Link>
              <Link to="/offline" activeProps={{ class: "active" }}>
                Hors-ligne
              </Link>
              <Link to="/imports" activeProps={{ class: "active" }}>
                Imports
              </Link>
              <Link to="/plugins" activeProps={{ class: "active" }}>
                Plugins
              </Link>
              <Link to="/settings" activeProps={{ class: "active" }}>
                {t("nav.settings")}
              </Link>
            </nav>
            <div class="rail-footer">
              <Show when={session.user()} fallback={<Link to="/login">{t("auth.signIn")}</Link>}>
                {(user) => (
                  <>
                    <span class="mono muted">{user().username}</span>
                    <button type="button" class="link" onClick={() => void signOut()}>
                      {t("auth.signOut")}
                    </button>
                  </>
                )}
              </Show>
            </div>
          </aside>
          <main class="main">{props.children}</main>
          <aside class="inspector">
            <RuleEditor />
          </aside>
        </div>
        <CommandPalette />
        <PlayerBar />
        <nav class="tabs">
          <Link to="/" activeOptions={{ exact: true }} activeProps={{ class: "active" }}>
            Accueil
          </Link>
          <Link to="/library" activeProps={{ class: "active" }}>
            {t("nav.library")}
          </Link>
          <Link to="/playlists" activeProps={{ class: "active" }}>
            {t("nav.playlists")}
          </Link>
          <Link to="/discover" activeProps={{ class: "active" }}>
            Découvrir
          </Link>
          <Link to="/settings" activeProps={{ class: "active" }}>
            {t("nav.settings")}
          </Link>
        </nav>
        <Scripts />
      </body>
    </html>
  );
}
