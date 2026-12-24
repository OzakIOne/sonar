import { DebugLayer } from "@slayers/effect-debug";
import * as TailSampling from "@slayers/tail-sampling";
import { Layer, Logger } from "effect";
import { FetchHttpClient } from "effect/http";
import { Otlp, OtlpSerialization } from "effect/observability";

export const telemetryLayer = (input: {
  readonly endpoint: string;
  readonly serviceVersion?: string;
}) => {
  if (input.endpoint.length === 0) return Layer.empty;
  const otlp = Otlp.layer({
    baseUrl: input.endpoint.replace(/\/+$/u, ""),
    resource: { serviceName: "sonar", serviceVersion: input.serviceVersion ?? "1.0.0" },
    metricsExportInterval: "15 seconds",
  }).pipe(Layer.provide(OtlpSerialization.layerJson), Layer.provide(FetchHttpClient.layer));
  return TailSampling.layer.pipe(Layer.provideMerge(otlp));
};

export const observabilityLayer = (input: {
  readonly otlpEndpoint: string;
  readonly logFormat: "json" | "pretty";
  readonly debug: boolean;
  readonly serviceVersion?: string;
}) => {
  const telemetry = telemetryLayer({
    endpoint: input.otlpEndpoint,
    ...(input.serviceVersion === undefined ? {} : { serviceVersion: input.serviceVersion }),
  });
  if (input.debug) {
    return DebugLayer.pipe(Layer.provideMerge(telemetry));
  }
  const logger =
    input.logFormat === "json"
      ? Logger.layer([Logger.consoleJson])
      : Logger.layer([Logger.consolePretty({ colors: false })]);
  return Layer.merge(logger, telemetry);
};
