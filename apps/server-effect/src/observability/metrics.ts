import { Metric } from "effect";

export const httpRequests = Metric.counter("sonar_http_requests", {
  description: "HTTP requests handled by sonar",
  incremental: true,
});

export const httpRequestDuration = Metric.histogram("sonar_http_request_duration_ms", {
  description: "HTTP request duration in milliseconds",
  boundaries: [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000],
});

export const scanRuns = Metric.counter("sonar_library_scans", {
  description: "Library scan runs",
  incremental: true,
});

export const scanDuration = Metric.histogram("sonar_library_scan_duration_ms", {
  description: "Library scan duration in milliseconds",
  boundaries: [100, 500, 1000, 5000, 15000, 60000, 300000],
});

export const scrobbleDeliveries = Metric.counter("sonar_scrobble_deliveries", {
  description: "Scrobble delivery attempts",
  incremental: true,
});
