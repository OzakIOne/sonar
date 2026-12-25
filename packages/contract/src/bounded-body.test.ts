import { describe, expect, test } from "vitest";
import { readBoundedBody, readBoundedText } from "./bounded-body.ts";

const streamOf = (chunks: ReadonlyArray<string>): ReadableStream<Uint8Array> =>
  new ReadableStream({
    start: (controller) => {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });

describe("readBoundedBody", () => {
  test("reads a body within the limit", async () => {
    const response = new Response(streamOf(["ab", "cd"]));
    expect(await readBoundedText({ response, maxBytes: 4 })).toBe("abcd");
  });

  test("refuses a declared length above the limit without reading", async () => {
    const response = new Response("abcdef", { headers: { "content-length": "6" } });
    expect((await readBoundedBody({ response, maxBytes: 4 })).kind).toBe("too_large");
  });

  test("stops a streamed body once it passes the limit", async () => {
    const response = new Response(streamOf(["abc", "def"]));
    expect((await readBoundedBody({ response, maxBytes: 4 })).kind).toBe("too_large");
    expect(
      await readBoundedText({ response: new Response(streamOf(["abcdef"])), maxBytes: 4 }),
    ).toBeNull();
  });
});
