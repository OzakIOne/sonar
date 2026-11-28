import { Effect } from "effect";
import { afterEach, describe, expect, test, vi } from "vitest";
import { loadServerConfig } from "./server-config.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("server config secret", () => {
  test("refuses to start in production with a default or short secret", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SONAR_SECRET", "dev-secret-change-me");
    await expect(Effect.runPromise(loadServerConfig())).rejects.toThrow(/SONAR_SECRET/);

    vi.stubEnv("SONAR_SECRET", "short");
    await expect(Effect.runPromise(loadServerConfig())).rejects.toThrow(/SONAR_SECRET/);
  });

  test("accepts a strong production secret", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SONAR_SECRET", "0123456789abcdef0123456789abcdef");
    const config = await Effect.runPromise(loadServerConfig());
    expect(config.secureCookies).toBe(true);
    expect(config.logFormat).toBe("pretty");
  });

  test("keeps the development fallback outside production", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SONAR_SECRET", "");
    const config = await Effect.runPromise(loadServerConfig());
    expect(config.secret).toBe("dev-secret-change-me");
  });
});
