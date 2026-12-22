import { BrowserRuntime } from "@effect/platform-browser";
import { DevtoolsPanel } from "@sigil/devtools";
import { Layer } from "effect";
import { Reactivity } from "effect/reactivity";
import { render } from "sigil/dom";
import { EventLog } from "sigil/log";
import { QueryClient } from "sigil/query";
import { Replay } from "sigil/replay";
import { History, RouterView } from "sigil/router";
import { makeAppRouterLayer } from "./app-pages.ts";
import { currentLocale } from "./lib/locale.ts";
import { bootstrapSession } from "./lib/session.ts";
import { initThemeMediaListener } from "./lib/theme.ts";
import { toastsLayer } from "./lib/toast.ts";

const container = document.getElementById("app");
if (container === null) throw new Error("Missing Sonar mount point");

document.documentElement.lang = currentLocale();
initThemeMediaListener();
window.addEventListener("vite:preloadError", () => {
  if (navigator.onLine) window.location.reload();
});
void bootstrapSession();
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

const devtoolsEnabled = import.meta.env.DEV && import.meta.env["VITE_SONAR_DEVTOOLS"] !== "off";

if (devtoolsEnabled && localStorage.getItem("sonar.devtools") !== "visible") {
  const hideDevtools = document.createElement("style");
  hideDevtools.textContent = "sigil-devtools { display: none !important; }";
  document.head.append(hideDevtools);
}

const App = Layer.effectDiscard(render(RouterView(), container)).pipe(
  Layer.provide(makeAppRouterLayer()),
  Layer.provide(
    Layer.mergeAll(
      History.layerBrowser,
      QueryClient.layer,
      toastsLayer,
      devtoolsEnabled ? DevtoolsPanel.layer : Layer.empty,
    ),
  ),
  Layer.provide(Layer.mergeAll(Reactivity.layer, Replay.layer)),
  Layer.provide(EventLog.layer()),
);

Layer.launch(App).pipe(BrowserRuntime.runMain);
