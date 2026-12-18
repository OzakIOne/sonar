import { Effect, Schema } from "effect";
import { expect, test } from "vitest";
import { clampInteger, decodePluginResult, failureDetail } from "./plugin-action.ts";
import { ApiFailure } from "./queries.ts";

const Ok = Schema.Struct({ ok: Schema.Boolean });

const failureOf = (result: unknown) =>
  Effect.runPromise(Effect.flip(decodePluginResult(Ok)(result)));

test("keeps the plugin's own error code", async () => {
  const failure = await failureOf({ error: "token expired", code: "auth_required" });
  expect(failure).toMatchObject({ code: "auth_required", detail: "token expired" });
});

test("falls back to plugin_error when the plugin gives no code", async () => {
  const failure = await failureOf({ error: "boom" });
  expect(failure).toMatchObject({ code: "plugin_error", detail: "boom" });
});

test("keeps a success whose payload carries its own error field", async () => {
  const outcome = Schema.Struct({ status: Schema.String, error: Schema.NullOr(Schema.String) });
  await expect(
    Effect.runPromise(decodePluginResult(outcome)({ status: "failed", error: "geo-blocked" })),
  ).resolves.toEqual({ status: "failed", error: "geo-blocked" });
});

test("reports a decode failure when the result is neither success nor plugin failure", async () => {
  const failure = await failureOf({ unexpected: true });
  expect(failure).toBeInstanceOf(ApiFailure);
  expect(failure).not.toMatchObject({ code: "plugin_error" });
});

test("decodes a successful result", async () => {
  await expect(Effect.runPromise(decodePluginResult(Ok)({ ok: true }))).resolves.toEqual({
    ok: true,
  });
});

test("prefers the failure detail and falls back to its code", () => {
  expect(failureDetail(new ApiFailure({ code: "x", detail: "", status: 500 }))).toBe("x");
  expect(failureDetail(new ApiFailure({ code: "x", detail: "why", status: 500 }))).toBe("why");
});

test("clamps integers and falls back on garbage", () => {
  const bounds = { fallback: 3, minimum: 1, maximum: 10 };
  expect(clampInteger({ raw: "42", ...bounds })).toBe(10);
  expect(clampInteger({ raw: "0", ...bounds })).toBe(1);
  expect(clampInteger({ raw: "nope", ...bounds })).toBe(3);
});
