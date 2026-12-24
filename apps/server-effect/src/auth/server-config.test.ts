import { Effect } from "effect";
import { IpNetwork } from "effect/net";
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

describe("server config API token scope", () => {
  test("defaults to full, treats empty as full and accepts read and write", async () => {
    vi.stubEnv("SONAR_API_TOKEN_SCOPE", undefined);
    expect((await Effect.runPromise(loadServerConfig())).apiTokenScope).toBe("full");
    for (const scope of ["read", "write", "full"]) {
      vi.stubEnv("SONAR_API_TOKEN_SCOPE", scope);
      expect((await Effect.runPromise(loadServerConfig())).apiTokenScope).toBe(scope);
    }
    vi.stubEnv("SONAR_API_TOKEN_SCOPE", "");
    expect((await Effect.runPromise(loadServerConfig())).apiTokenScope).toBe("full");
  });

  test("refuses any other value", async () => {
    for (const value of ["admin", "READ", "read,write"]) {
      vi.stubEnv("SONAR_API_TOKEN_SCOPE", value);
      await expect(Effect.runPromise(loadServerConfig())).rejects.toThrow(/SONAR_API_TOKEN_SCOPE/);
    }
  });
});

describe("server config trusted proxies", () => {
  test("trusts no proxy by default", async () => {
    vi.stubEnv("SONAR_TRUSTED_PROXIES", "");
    expect((await Effect.runPromise(loadServerConfig())).trustedProxies).toEqual([]);
  });

  test("parses a comma-separated list of addresses and ranges", async () => {
    vi.stubEnv("SONAR_TRUSTED_PROXIES", "172.31.240.0/24, 10.9.0.2");
    const config = await Effect.runPromise(loadServerConfig());
    expect(config.trustedProxies.map(IpNetwork.format)).toEqual(["172.31.240.0/24", "10.9.0.2/32"]);
  });

  test("refuses to start with an entry that is not an address or a range", async () => {
    for (const value of ["172.31.240.0/24,caddy", "10.0.0.0/33", "172.31.240.1/24"]) {
      vi.stubEnv("SONAR_TRUSTED_PROXIES", value);
      await expect(Effect.runPromise(loadServerConfig())).rejects.toThrow(/SONAR_TRUSTED_PROXIES/);
    }
  });
});

describe("server config public URL", () => {
  test("has no public origin by default", async () => {
    vi.stubEnv("SONAR_PUBLIC_URL", "");
    expect((await Effect.runPromise(loadServerConfig())).publicOrigin).toBeUndefined();
  });

  test("keeps only the origin of a bare http(s) URL", async () => {
    vi.stubEnv("SONAR_PUBLIC_URL", " https://Sonar.Example.ts.net/ ");
    expect((await Effect.runPromise(loadServerConfig())).publicOrigin).toBe(
      "https://sonar.example.ts.net",
    );
    vi.stubEnv("SONAR_PUBLIC_URL", "http://192.168.1.20:8080");
    expect((await Effect.runPromise(loadServerConfig())).publicOrigin).toBe(
      "http://192.168.1.20:8080",
    );
  });

  test("refuses to start with a value that is not a bare http(s) origin", async () => {
    for (const value of [
      "sonar.example",
      "ftp://sonar.example",
      "https://sonar.example/sonar",
      "https://user:pass@sonar.example",
      "https://@sonar.example",
      "https://sonar.example/?next=evil",
      "https://sonar.example?",
      "https://sonar.example#",
      "https://sonar.\texample",
      "javascript:alert(1)",
    ]) {
      vi.stubEnv("SONAR_PUBLIC_URL", value);
      await expect(Effect.runPromise(loadServerConfig())).rejects.toThrow(/SONAR_PUBLIC_URL/);
    }
  });
});

describe("server config max body bytes", () => {
  test("defaults to 1 MiB", async () => {
    expect((await Effect.runPromise(loadServerConfig())).maxBodyBytes).toBe(1024 * 1024);
  });

  test("accepts a positive integer override", async () => {
    vi.stubEnv("SONAR_MAX_BODY_BYTES", "2097152");
    expect((await Effect.runPromise(loadServerConfig())).maxBodyBytes).toBe(2097152);
  });

  test("refuses non-positive or non-integer values", async () => {
    for (const value of ["0", "-10", "1.5", "1mb"]) {
      vi.stubEnv("SONAR_MAX_BODY_BYTES", value);
      await expect(Effect.runPromise(loadServerConfig())).rejects.toThrow();
    }
  });
});

describe("server config search providers", () => {
  test("queries Deezer and MusicBrainz by default", async () => {
    vi.stubEnv("SONAR_SEARCH_PROVIDERS", undefined);
    const config = await Effect.runPromise(loadServerConfig());
    expect(config.searchProviders).toEqual(["deezer", "musicbrainz"]);
  });

  test("an empty value turns every third-party search off", async () => {
    vi.stubEnv("SONAR_SEARCH_PROVIDERS", "");
    expect((await Effect.runPromise(loadServerConfig())).searchProviders).toEqual([]);
  });

  test("keeps only the listed providers", async () => {
    vi.stubEnv("SONAR_SEARCH_PROVIDERS", " musicbrainz , ");
    expect((await Effect.runPromise(loadServerConfig())).searchProviders).toEqual(["musicbrainz"]);
  });
});

describe("server config production secret guard", () => {
  test("refuses the .env.example placeholder secret in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("SONAR_SECRET", "change-me-to-a-long-random-secret");
    await expect(Effect.runPromise(loadServerConfig())).rejects.toThrow(/SONAR_SECRET must be set/);
  });
});
