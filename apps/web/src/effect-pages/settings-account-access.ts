import { Show } from "sigil/render";
import type { SettingsItemId } from "../lib/settings-search.ts";
import { SettingsApiTokens } from "./settings-api-tokens.ts";
import { SettingsSubsonic } from "./settings-subsonic.ts";

export const accountAccessPanels = (visible: () => ReadonlySet<SettingsItemId>) => [
  Show({
    when: () => visible().has("account.subsonic"),
    children: () => SettingsSubsonic(),
  }),
  Show({
    when: () => visible().has("account.apiTokens"),
    children: () => SettingsApiTokens(),
  }),
];
