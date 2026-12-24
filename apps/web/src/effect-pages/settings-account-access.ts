import { Show } from "sigil/render";
import type { SettingsItemId } from "../lib/settings-search.ts";
import { SettingsApiTokens } from "./settings-api-tokens.ts";
import { SettingsSecurityLog } from "./settings-security-log.ts";
import { SettingsServerKey } from "./settings-server-key.ts";
import { SettingsSubsonic } from "./settings-subsonic.ts";

export const accountAccessPanels = (
  visible: () => ReadonlySet<SettingsItemId>,
  owner: () => boolean,
) => [
  Show({
    when: () => visible().has("account.subsonic"),
    children: () => SettingsSubsonic(),
  }),
  Show({
    when: () => visible().has("account.apiTokens"),
    children: () => SettingsApiTokens(),
  }),
  Show({
    when: () => visible().has("account.securityLog"),
    children: () => SettingsSecurityLog(),
  }),
  Show({
    when: () => visible().has("account.serverKey") && owner(),
    children: () => SettingsServerKey(),
  }),
];
