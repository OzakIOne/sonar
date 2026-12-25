import { Option, Schema } from "effect";
import { readStoredString, removeStoredKey, writeStoredString } from "./kvs.ts";

export const LOCAL_SERVER_ID = "local";

const SERVERS_STORAGE_KEY = "sonar.servers.list";
const ACTIVE_SERVER_STORAGE_KEY = "sonar.servers.active";

export const ServerEntrySchema = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  url: Schema.String,
});

export type ServerEntry = typeof ServerEntrySchema.Type;

const ServerListJsonSchema = Schema.fromJsonString(Schema.Array(ServerEntrySchema));
const decodeServerList = Schema.decodeUnknownOption(ServerListJsonSchema);

export const normalizeServerUrl = (raw: string): string | null => {
  const trimmed = raw.trim().replace(/\/+$/u, "");
  if (trimmed.length === 0 || /[\t\r\n?#@]/u.test(trimmed)) return null;
  if (!URL.canParse(trimmed)) return null;
  const parsed = new URL(trimmed);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username !== "" || parsed.password !== "") return null;
  if (parsed.search !== "" || parsed.hash !== "") return null;
  const pathname = parsed.pathname.replace(/\/+$/u, "");
  return `${parsed.origin}${pathname}`;
};

export const listRemoteServers = (): ReadonlyArray<ServerEntry> => {
  const raw = readStoredString(SERVERS_STORAGE_KEY);
  if (raw === null) return [];
  return Option.getOrElse(decodeServerList(raw), () => []);
};

const writeRemoteServers = (servers: ReadonlyArray<ServerEntry>): void => {
  if (servers.length === 0) {
    removeStoredKey(SERVERS_STORAGE_KEY);
    return;
  }
  writeStoredString(SERVERS_STORAGE_KEY, JSON.stringify([...servers]));
};

export const activeServerId = (): string => {
  const stored = readStoredString(ACTIVE_SERVER_STORAGE_KEY);
  if (stored === null || stored === LOCAL_SERVER_ID) return LOCAL_SERVER_ID;
  const exists = listRemoteServers().some((entry) => entry.id === stored);
  return exists ? stored : LOCAL_SERVER_ID;
};

export const activeRemoteServer = (): ServerEntry | null => {
  const id = activeServerId();
  if (id === LOCAL_SERVER_ID) return null;
  return listRemoteServers().find((entry) => entry.id === id) ?? null;
};

export const isRemoteServer = (): boolean => activeRemoteServer() !== null;

export const activeApiBaseUrl = (defaultBaseUrl: string): string => {
  const remote = activeRemoteServer();
  return remote === null ? defaultBaseUrl : remote.url;
};

export const absoluteApiBaseUrl = (input: { baseUrl: string; pageOrigin: string }): string => {
  if (!URL.canParse(input.baseUrl, input.pageOrigin)) return input.baseUrl;
  const resolved = new URL(input.baseUrl, input.pageOrigin);
  return `${resolved.origin}${resolved.pathname.replace(/\/+$/u, "")}`;
};

export const activeCredentials = (): RequestCredentials =>
  isRemoteServer() ? "include" : "same-origin";

export const queryPersistencePrefix = (): string => {
  const id = activeServerId();
  return id === LOCAL_SERVER_ID ? "sonar" : `sonar:${id}`;
};

const makeServerId = (url: string): string => {
  const slug = url
    .replace(/^https?:\/\//u, "")
    .replace(/[^a-zA-Z0-9]+/gu, "-")
    .replace(/^-|-$/gu, "")
    .toLowerCase();
  const suffix =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : String(Date.now());
  return `${slug.slice(0, 24) || "server"}-${suffix}`;
};

export const addRemoteServer = (input: {
  readonly label: string;
  readonly url: string;
}): ServerEntry | null => {
  const normalizedUrl = normalizeServerUrl(input.url);
  if (normalizedUrl === null) return null;
  const trimmedLabel = input.label.trim();
  const fallbackLabel = new URL(normalizedUrl).host;
  const entry: ServerEntry = {
    id: makeServerId(normalizedUrl),
    label: trimmedLabel.length > 0 ? trimmedLabel : fallbackLabel,
    url: normalizedUrl,
  };
  const current = listRemoteServers();
  const existing = current.find((candidate) => candidate.url === normalizedUrl);
  if (existing !== undefined) {
    const updated = current.map((candidate) =>
      candidate.id === existing.id ? { ...candidate, label: entry.label } : candidate,
    );
    writeRemoteServers(updated);
    return { ...existing, label: entry.label };
  }
  writeRemoteServers([...current, entry]);
  return entry;
};

export const renameRemoteServer = (input: {
  readonly id: string;
  readonly label: string;
}): void => {
  const trimmed = input.label.trim();
  if (trimmed.length === 0) return;
  const updated = listRemoteServers().map((entry) =>
    entry.id === input.id ? { ...entry, label: trimmed } : entry,
  );
  writeRemoteServers(updated);
};

export const removeRemoteServer = (id: string): void => {
  const remaining = listRemoteServers().filter((entry) => entry.id !== id);
  writeRemoteServers(remaining);
  if (readStoredString(ACTIVE_SERVER_STORAGE_KEY) === id) {
    removeStoredKey(ACTIVE_SERVER_STORAGE_KEY);
  }
};

export const setActiveServerId = (id: string): void => {
  if (id === LOCAL_SERVER_ID) {
    removeStoredKey(ACTIVE_SERVER_STORAGE_KEY);
    return;
  }
  if (!listRemoteServers().some((entry) => entry.id === id)) return;
  writeStoredString(ACTIVE_SERVER_STORAGE_KEY, id);
};

export const switchServer = (id: string): void => {
  setActiveServerId(id);
  if (typeof window !== "undefined") {
    window.location.assign("/");
  }
};
