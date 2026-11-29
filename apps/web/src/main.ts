import { Query, Router } from "@effect/ui";
import { BrowserHost, BrowserRouter } from "@effect/ui/html";
import { Effect, Layer } from "effect";
import { App } from "./app.ts";
import { AppRoute } from "./app-route.ts";
import { bootstrapSession } from "./lib/session.ts";
import "./styles/app.css";

const container = document.getElementById("app");
if (container === null) throw new Error("Missing Sonar mount point");

void bootstrapSession();
if (import.meta.env.PROD && "serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js").catch(() => undefined);
}

BrowserHost.mount(App, Router.props(AppRoute), container).pipe(
  Layer.provide(Layer.merge(BrowserRouter.layer({ routes: AppRoute }), Query.layer())),
  Layer.launch,
  Effect.runFork,
);
