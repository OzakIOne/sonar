import { Layer } from "effect";
import { FetchHttpClient } from "effect/http";
import { Otlp, OtlpSerialization } from "effect/observability";

export const telemetryLayer = (endpoint: string) => {
  if (endpoint.length === 0) return Layer.empty;
  return Otlp.layer({
    baseUrl: endpoint.replace(/\/+$/u, ""),
    resource: { serviceName: "sonar", serviceVersion: "1.0.0" },
    metricsExportInterval: "15 seconds",
  }).pipe(Layer.provide(OtlpSerialization.layerJson), Layer.provide(FetchHttpClient.layer));
};
