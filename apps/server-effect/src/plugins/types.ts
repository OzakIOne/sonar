export type PluginEventName = "play.recorded" | "playlist.resolved";

export interface PluginManifest {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly apiVersion: number;
  readonly enabled?: boolean;
  readonly actions?: ReadonlyArray<PluginActionInfo>;
}

export interface PluginActionInfo {
  readonly name: string;
  readonly description: string;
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

export interface PluginContext {
  readonly userId: string;
  readonly username: string;
  readonly role: "owner" | "member";
  readonly storage: PluginStorage;
  readonly log: (message: string) => void;
}

export type PluginActionHandler = (
  input: unknown,
  context: PluginContext,
) => unknown | Promise<unknown>;

export type PluginHookHandler = (
  payload: unknown,
  context: Omit<PluginContext, "userId" | "username" | "role">,
) => void | Promise<void>;

export interface PluginModule {
  readonly actions?: Readonly<Record<string, PluginActionHandler>>;
  readonly hooks?: Partial<Record<PluginEventName, PluginHookHandler>>;
}
