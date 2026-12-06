import * as NodeSdk from "@effect/opentelemetry/NodeSdk";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-http";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { BatchLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace";
import { Layer } from "effect";

const signalsUrl = (endpoint: string, signal: string): string =>
  `${endpoint.replace(/\/+$/u, "")}/v1/${signal}`;

export const telemetryLayer = (endpoint: string) => {
  if (endpoint.length === 0) return Layer.empty;
  return NodeSdk.layer(() => ({
    resource: { serviceName: "sonar", serviceVersion: "1.0.0" },
    spanProcessor: new BatchSpanProcessor({
      exporter: new OTLPTraceExporter({ url: signalsUrl(endpoint, "traces") }),
    }),
    metricReader: new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter({ url: signalsUrl(endpoint, "metrics") }),
      exportIntervalMillis: 15000,
    }),
    logRecordProcessor: new BatchLogRecordProcessor({
      exporter: new OTLPLogExporter({ url: signalsUrl(endpoint, "logs") }),
    }),
  }));
};
