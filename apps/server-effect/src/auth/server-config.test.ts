import { afterEach, describe, expect, test, vi } from "vitest";
import { serverConfigLayer } from "./server-config.ts";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("server config secret", () => {
  test("refuses to start in production with a default or short secret", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SONAR_SECRET", "dev-secret-change-me");
    expect(() => serverConfigLayer()).toThrow(/SONAR_SECRET/);

    vi.stubEnv("SONAR_SECRET", "short");
    expect(() => serverConfigLayer()).toThrow(/SONAR_SECRET/);
  });

  test("accepts a strong production secret", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SONAR_SECRET", "0123456789abcdef0123456789abcdef");
    expect(() => serverConfigLayer()).not.toThrow();
  });

  test("keeps the development fallback outside production", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SONAR_SECRET", "");
    expect(() => serverConfigLayer()).not.toThrow();
  });
});
