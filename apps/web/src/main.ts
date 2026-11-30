import { Query, QueryPersistence, Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { App } from "./app.ts";
import { AppRoute } from "./app-route.ts";
import { browserKeyValueStore } from "./lib/kvs.ts";
import { bootstrapSession } from "./lib/session.ts";
import "./styles/app.css";

const container = document.getElementById("app");
if (container === null) throw new Error("Missing Sonar mount point");

void bootstrapSession();
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

const devTools = import.meta.env.DEV
  ? await import("@effect/ui-devtools").then((module) =>
      module.DevTools.layer({ position: "BottomRight" }),
    )
  : Layer.empty;

const persistence = QueryPersistence.layerKvs({
  prefix: "sonar",
  maxAge: "1 hour",
  version: "1",
});

BrowserHost.mount(App, Router.props(AppRoute), container).pipe(
  Layer.provide(
    Layer.mergeAll(
      BrowserRouter.layer({ routes: AppRoute }),
      Query.layer().pipe(Layer.provide(persistence), Layer.provide(browserKeyValueStore)),
      devTools,
    ),
  ),
  Layer.launch,
  Effect.runFork,
);
