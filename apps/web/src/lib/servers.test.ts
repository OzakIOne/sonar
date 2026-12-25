import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  LOCAL_SERVER_ID,
  absoluteApiBaseUrl,
  activeApiBaseUrl,
  activeCredentials,
  activeRemoteServer,
  activeServerId,
  addRemoteServer,
  listRemoteServers,
  normalizeServerUrl,
  queryPersistencePrefix,
  removeRemoteServer,
  renameRemoteServer,
  setActiveServerId,
} from "./servers.ts";

const makeStorage = (): Storage => {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (key) => map.get(key) ?? null,
    key: (index) => Array.from(map.keys())[index] ?? null,
    removeItem: (key) => {
      map.delete(key);
    },
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
};

describe("multi-server registry (servers.ts)", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", makeStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("normalizes valid HTTP(S) URLs and rejects invalid or credentialed URLs", () => {
    expect(normalizeServerUrl("https://sonar-nas.taile111.ts.net/")).toBe(
      "https://sonar-nas.taile111.ts.net",
    );
    expect(normalizeServerUrl("  http://100.64.0.2:8080///  ")).toBe("http://100.64.0.2:8080");
    expect(normalizeServerUrl("ftp://example.com")).toBeNull();
    expect(normalizeServerUrl("https://user:pass@example.com")).toBeNull();
    expect(normalizeServerUrl("not a url")).toBeNull();
  });

  test("resolves the API base URL to an absolute address against the page", () => {
    const pageOrigin = "http://localhost:3000";
    expect(absoluteApiBaseUrl({ baseUrl: "", pageOrigin })).toBe("http://localhost:3000");
    expect(absoluteApiBaseUrl({ baseUrl: "/sonar-api", pageOrigin })).toBe(
      "http://localhost:3000/sonar-api",
    );
    expect(absoluteApiBaseUrl({ baseUrl: "https://nas.example.net/music/", pageOrigin })).toBe(
      "https://nas.example.net/music",
    );
    expect(absoluteApiBaseUrl({ baseUrl: "/sonar-api", pageOrigin: "" })).toBe("/sonar-api");
  });

  test("adds, activates, renames, isolates cache prefix, and removes remote servers", () => {
    expect(activeServerId()).toBe(LOCAL_SERVER_ID);
    expect(activeApiBaseUrl("/sonar-api")).toBe("/sonar-api");
    expect(activeCredentials()).toBe("same-origin");
    expect(queryPersistencePrefix()).toBe("sonar");

    const added = addRemoteServer({
      label: "Sonar NAS",
      url: "https://sonar-nas.taile111.ts.net/",
    });
    expect(added).not.toBeNull();
    if (added === null) return;
    expect(listRemoteServers()).toHaveLength(1);

    setActiveServerId(added.id);
    expect(activeServerId()).toBe(added.id);
    expect(activeRemoteServer()?.label).toBe("Sonar NAS");
    expect(activeApiBaseUrl("/sonar-api")).toBe("https://sonar-nas.taile111.ts.net");
    expect(activeCredentials()).toBe("include");
    expect(queryPersistencePrefix()).toBe(`sonar:${added.id}`);

    renameRemoteServer({ id: added.id, label: "NAS Maison" });
    expect(activeRemoteServer()?.label).toBe("NAS Maison");

    removeRemoteServer(added.id);
    expect(listRemoteServers()).toHaveLength(0);
    expect(activeServerId()).toBe(LOCAL_SERVER_ID);
    expect(activeCredentials()).toBe("same-origin");
  });
});
