import { Context, Layer } from "effect";

export interface ServerConfigShape {
  readonly secret: string;
  readonly sessionTtlMs: number;
  readonly sessionCookie: string;
  readonly csrfCookie: string;
  readonly csrfHeader: string;
  readonly secureCookies: boolean;
  readonly libraryDir: string;
  readonly inboxDir: string;
}

export class ServerConfig extends Context.Service<ServerConfig, ServerConfigShape>()(
  "sonar/ServerConfig",
) {}

export const serverConfigLayer = (
  overrides?: Partial<ServerConfigShape>,
): Layer.Layer<ServerConfig> =>
  Layer.succeed(ServerConfig, {
    secret: process.env.SONAR_SECRET ?? "dev-secret-change-me",
    sessionTtlMs: 30 * 24 * 60 * 60 * 1000,
    sessionCookie: "sonar_session",
    csrfCookie: "sonar_csrf",
    csrfHeader: "x-sonar-csrf",
    secureCookies: process.env.NODE_ENV === "production",
    libraryDir: process.env.SONAR_LIBRARY_DIR ?? "./data/library",
    inboxDir: process.env.SONAR_INBOX_DIR ?? "./data/inbox",
    ...overrides,
  });
