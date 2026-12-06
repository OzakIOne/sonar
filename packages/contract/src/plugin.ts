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

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly apiVersion: 1;
  readonly enabled?: boolean;
  readonly actions?: ReadonlyArray<PluginActionInfo>;
  readonly themes?: ReadonlyArray<PluginThemeManifest>;
  readonly ui?: PluginUiManifest;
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

export interface PluginStorage {
  readonly read: () => Promise<unknown>;
  readonly write: (value: unknown) => Promise<void>;
}

export interface PluginHookContext {
  readonly storage: PluginStorage;
  readonly log: (message: string) => void;
}

export interface PluginContext extends PluginHookContext {
  readonly userId: string;
  readonly username: string;
  readonly role: UserRole;
}

export type PluginActionHandler = (input: unknown, context: PluginContext) => unknown;

export type PluginHookHandler = (
  payload: unknown,
  context: PluginHookContext,
) => void | Promise<void>;

export interface PluginModule {
  readonly actions?: Readonly<Record<string, PluginActionHandler>>;
  readonly hooks?: Partial<Record<PluginEventName, PluginHookHandler>>;
}
