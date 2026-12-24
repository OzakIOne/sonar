import { AccountScope } from "./account-scope.ts";
import { SettingsContent } from "./settings.ts";

export const SettingsPage = () => AccountScope({ children: () => SettingsContent() });
