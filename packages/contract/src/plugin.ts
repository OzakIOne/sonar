import type { UserRole } from "./domain.ts";

export type PluginEventName = "play.recorded" | "playlist.resolved";

export type PluginThemeColorScheme = "dark" | "light";

export type PluginUiSlotName =
  | "sidebar.footer"
  | "player.badge"
  | "home.banner"
  | "settings.banner";

export interface PluginActionInfo {
  readonly name: string;
  readonly description: string;
}

export interface PluginActionManifest extends PluginActionInfo {
  readonly queue?: string;
}

export interface PluginThemeManifest {
  readonly id: string;
  readonly name: string;
  readonly colorScheme: PluginThemeColorScheme;
  readonly themeColor?: string;
  readonly tokens: Readonly<Record<string, string>>;
  readonly cssFile?: string;
}

export interface PluginThemeDto {
  readonly id: string;
  readonly name: string;
  readonly colorScheme: PluginThemeColorScheme;
  readonly themeColor?: string;
  readonly tokens: Readonly<Record<string, string>>;
  readonly css?: string;
}

export interface PluginUiSlot {
  readonly slot: PluginUiSlotName;
  readonly title: string;
  readonly body?: string;
  readonly badge?: string;
  readonly href?: string;
  readonly action?: string;
  readonly actionLabel?: string;
}

export interface PluginUiManifest {
  readonly cssFile?: string;
  readonly slots?: ReadonlyArray<PluginUiSlot>;
}

export interface PluginUiDto {
  readonly css?: string;
  readonly slots?: ReadonlyArray<PluginUiSlot>;
}

export type PluginScrobblerField = "username" | "password" | "token";

export interface PluginScrobblerManifest {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly fields: ReadonlyArray<PluginScrobblerField>;
  readonly selfHosted?: boolean;
}

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly apiVersion: 1;
  readonly enabled?: boolean;
  readonly actions?: ReadonlyArray<PluginActionManifest>;
  readonly themes?: ReadonlyArray<PluginThemeManifest>;
  readonly ui?: PluginUiManifest;
  readonly scrobblers?: ReadonlyArray<PluginScrobblerManifest>;
}

export interface PluginInfoDto {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly actions: ReadonlyArray<PluginActionInfo>;
  readonly themes?: ReadonlyArray<PluginThemeDto>;
  readonly ui?: PluginUiDto;
}

export type PluginJson = null | number | boolean | string | PluginJsonArray | PluginJsonObject;

export interface PluginJsonArray extends ReadonlyArray<PluginJson> {}

export interface PluginJsonObject {
  readonly [key: string]: PluginJson;
}

export interface PluginStorage {
  readonly read: () => Promise<PluginJson>;
  readonly write: (value: PluginJson) => Promise<void>;
}

export interface PluginHookContext {
  readonly storage: PluginStorage;
  readonly log: (message: string) => void;
}

export interface PluginContext extends PluginHookContext {
  readonly userId: string;
  readonly username: string;
  readonly role: UserRole;
  readonly requestLibraryScan: () => Promise<void>;
  readonly inboxDir: string;
}

export type PluginActionHandler = (
  input: PluginJson,
  context: PluginContext,
) => PluginJson | Promise<PluginJson>;

export type PluginHookHandler = (
  payload: PluginJson,
  context: PluginHookContext,
) => void | Promise<void>;

export interface PluginScrobble {
  readonly playedAt: string;
  readonly title: string;
  readonly artist: string;
  readonly album: string | null;
  readonly durationMs: number;
  readonly recordingMbid: string | null;
  readonly releaseMbid: string | null;
  readonly artistMbids: ReadonlyArray<string>;
}

export interface PluginScrobblerContext {
  readonly address: string | null;
  readonly version: string;
  readonly signal: AbortSignal;
  readonly log: (message: string) => void;
}

export type PluginScrobblerCredentials = Readonly<Record<string, string>>;

export type PluginScrobblerConnectResult =
  | {
      readonly status: "connected";
      readonly username: string | null;
      readonly credentials: PluginScrobblerCredentials;
    }
  | { readonly status: "refused" };

export interface PluginScrobbler {
  readonly connect: (
    fields: Readonly<Partial<Record<PluginScrobblerField, string>>>,
    context: PluginScrobblerContext,
  ) => Promise<PluginScrobblerConnectResult>;
  readonly submit: (
    input: {
      readonly credentials: PluginScrobblerCredentials;
      readonly scrobble: PluginScrobble;
    },
    context: PluginScrobblerContext,
  ) => Promise<void>;
}

export interface PluginModule {
  readonly actions?: Readonly<Record<string, PluginActionHandler>>;
  readonly hooks?: Partial<Record<PluginEventName, PluginHookHandler>>;
  readonly scrobblers?: Readonly<Record<string, PluginScrobbler>>;
}
