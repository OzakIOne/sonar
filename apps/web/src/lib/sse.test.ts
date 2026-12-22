import { describe, expect, it } from "vitest";
import { consumeSseStream, parseSseBlock, type SseFrame } from "./sse.ts";

describe("sse parser", () => {
  it("parses event and multiline data while ignoring comments", () => {
    expect(parseSseBlock(': keep-alive\nevent: offer.updated\ndata: {"a":1}\ndata: line2')).toEqual(
      {
        event: "offer.updated",
        data: '{"a":1}\nline2',
      },
    );
    expect(parseSseBlock(": heartbeat only")).toBeNull();
  });

  it("consumes chunked SSE frames from a ReadableStream", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('event: ping\ndata: {"n":'));
        controller.enqueue(encoder.encode("1}\n\nevent: pong\ndata: ok\n\n"));
        controller.close();
      },
    });
    const frames: Array<SseFrame> = [];
    const controller = new AbortController();
    await consumeSseStream({
      body: stream,
      signal: controller.signal,
      onFrame: (frame) => frames.push(frame),
    });
    expect(frames).toEqual([
      { event: "ping", data: '{"n":1}' },
      { event: "pong", data: "ok" },
    ]);
  });

  it("gives up on a stream that stays silent, as after a network switch", async () => {
    let cancelled = false;
    const silent = new ReadableStream<Uint8Array>({
      cancel: () => {
        cancelled = true;
      },
    });
    await consumeSseStream({
      body: silent,
      signal: new AbortController().signal,
      onFrame: () => undefined,
      idleTimeoutMs: 5,
    });
    expect(cancelled).toBe(true);
  });
});
