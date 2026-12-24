import * as TailSampling from "@slayers/tail-sampling";
import { ConfigProvider, Effect, Layer, Option, Tracer } from "effect";
import { describe, expect, test } from "vitest";
import { loadServerConfig } from "../auth/server-config.ts";
import { observabilityLayer } from "./telemetry.ts";

const recordingTracer = () => {
  let seq = 0;
  const ended: Array<{ readonly name: string; readonly attributes: ReadonlyMap<string, unknown> }> =
    [];
  const tracer = Tracer.make({
    span: (options) => {
      seq += 1;
      const attributes = new Map<string, unknown>();
      const traceId = Option.isSome(options.parent)
        ? options.parent.value.traceId
        : seq.toString(16).padStart(32, "0");
      const span: Tracer.Span = {
        _tag: "Span",
        name: options.name,
        spanId: `span-${seq}`,
        traceId,
        parent: options.parent,
        annotations: options.annotations,
        status: { _tag: "Started", startTime: options.startTime },
        attributes,
        links: options.links,
        sampled: true,
        kind: options.kind,
        end: () => {
          ended.push({ name: options.name, attributes: new Map(attributes) });
        },
        attribute: (key, value) => {
          attributes.set(key, value);
        },
        event: () => undefined,
        addLinks: () => undefined,
      };
      return span;
    },
  });
  return { ended, layer: Layer.succeed(Tracer.Tracer, tracer) };
};

describe("observability layers", () => {
  test("SONAR_DEBUG defaults to false and honors explicit overrides", async () => {
    const prev = process.env["SONAR_DEBUG"];
    delete process.env["SONAR_DEBUG"];
    try {
      const off = await Effect.runPromise(loadServerConfig());
      expect(off.debug).toBe(false);
      process.env["SONAR_DEBUG"] = "true";
      const on = await Effect.runPromise(loadServerConfig());
      expect(on.debug).toBe(true);
    } finally {
      if (prev === undefined) delete process.env["SONAR_DEBUG"];
      else process.env["SONAR_DEBUG"] = prev;
    }
  });

  test("tail sampling drops healthy traces at rate 0 and keeps failed or marked traces", async () => {
    const sink = recordingTracer();
    const sampled = TailSampling.layer.pipe(
      Layer.provideMerge(sink.layer),
      Layer.provide(
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { EFFECT_SAMPLE_RATE: "0" } })),
      ),
    );

    await Effect.runPromise(
      Effect.gen(function* () {
        yield* Effect.void.pipe(Effect.withSpan("healthy.request"));
        yield* Effect.void.pipe(TailSampling.keep, Effect.withSpan("marked.request"));
        yield* Effect.fail("boom").pipe(Effect.withSpan("failed.request"), Effect.ignore);
      }).pipe(Effect.provide(sampled)),
    );

    const names = sink.ended.map((entry) => entry.name);
    expect(names).not.toContain("healthy.request");
    expect(names).toContain("marked.request");
    expect(names).toContain("failed.request");
  });

  test("observabilityLayer builds cleanly with debug disabled", async () => {
    await Effect.runPromise(
      Effect.void.pipe(
        Effect.provide(observabilityLayer({ otlpEndpoint: "", logFormat: "pretty", debug: false })),
      ),
    );
  });
});
