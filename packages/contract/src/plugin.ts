import type { UserRole } from "./domain.ts";

export type PluginEventName = "play.recorded" | "playlist.resolved";

export interface PluginActionInfo {
  readonly name: string;
  readonly description: string;
}

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly apiVersion: 1;
  readonly enabled?: boolean;
  readonly actions?: ReadonlyArray<PluginActionInfo>;
}

export interface PluginInfoDto {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly actions: ReadonlyArray<PluginActionInfo>;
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
