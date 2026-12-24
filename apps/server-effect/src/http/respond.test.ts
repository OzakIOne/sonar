import { HttpRouter, HttpServerResponse } from "effect/http";
import { describe, expect, test } from "vitest";
import { respond } from "./respond.ts";

const makeHandler = () => {
  const app = HttpRouter.add("GET", "/ping", respond(HttpServerResponse.json({ ok: true })));
  return HttpRouter.toWebHandler(app);
};

describe("respond x-request-id sanitization", () => {
  test("preserves valid bounded request ids and replaces oversized or invalid ones", async () => {
    const { handler, dispose } = makeHandler();
    try {
      const valid = await handler(
        new Request("http://localhost/ping", { headers: { "x-request-id": "req-abc_1.2" } }),
      );
      expect(valid.headers.get("x-request-id")).toBe("req-abc_1.2");

      const oversized = await handler(
        new Request("http://localhost/ping", { headers: { "x-request-id": "a".repeat(200) } }),
      );
      const replaced = oversized.headers.get("x-request-id") ?? "";
      expect(replaced.length).toBeGreaterThan(0);
      expect(replaced.length).toBeLessThanOrEqual(128);
      expect(replaced).not.toBe("a".repeat(200));

      const injected = await handler(
        new Request("http://localhost/ping", { headers: { "x-request-id": "bad id with spaces" } }),
      );
      expect(injected.headers.get("x-request-id")).not.toBe("bad id with spaces");
    } finally {
      await dispose();
    }
  });
});
