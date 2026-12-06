import { Query, QueryPersistence, Router } from "effect/ui";
import { BrowserHost, BrowserRouter } from "effect/ui/html";
import { Effect, Layer } from "effect";
import { App } from "./app.ts";
import { AppRoute } from "./app-route.ts";
import { browserKeyValueStore } from "./lib/kvs.ts";
import { queryPersistencePrefix } from "./lib/servers.ts";
import { bootstrapSession } from "./lib/session.ts";
import { initThemeMediaListener } from "./lib/theme.ts";
import { toastsLayer } from "./lib/toast.ts";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/components.css";
import "./styles/widgets.css";
import "./styles/shell.css";
import "./styles/player.css";
import "./styles/library.css";
import "./styles/playlists.css";
import "./styles/pages.css";
import "./styles/social.css";

const container = document.getElementById("app");
if (container === null) throw new Error("Missing Sonar mount point");

initThemeMediaListener();
window.addEventListener("vite:preloadError", () => {
  window.location.reload();
});
void bootstrapSession();
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

const devTools =
  import.meta.env.DEV && import.meta.env["VITE_SONAR_DEVTOOLS"] !== "off"
    ? await import("@effect/ui-devtools").then((module) =>
        module.DevTools.layer({ position: "TopRight" }),
      )
    : Layer.empty;

const persistence = QueryPersistence.layerKvs({
  prefix: queryPersistencePrefix(),
  maxAge: "1 hour",
  version: "1",
});

BrowserHost.mount(App, Router.props(AppRoute), container).pipe(
  Layer.provide(
    Layer.mergeAll(
      BrowserRouter.layer({ routes: AppRoute }),
      Query.layer().pipe(Layer.provide(persistence), Layer.provide(browserKeyValueStore)),
      toastsLayer,
      devTools,
    ),
  ),
  Layer.launch,
  Effect.runFork,
);
