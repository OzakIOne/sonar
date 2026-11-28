import type { Component } from "solid-js";
import { ListeningStatsPage } from "./listening-stats.tsx";

export interface ClientPlugin {
  readonly id: string;
  readonly title: string;
  readonly component: Component;
}

export const clientPlugins: ReadonlyArray<ClientPlugin> = [
  { id: "listening-stats", title: "Listening stats", component: ListeningStatsPage },
];

export const clientPluginFor = (id: string): ClientPlugin | undefined =>
  clientPlugins.find((plugin) => plugin.id === id);
