import { api } from "./client.ts";
import { adoptAccountTheme, hasStoredTheme, selectTheme, theme } from "./theme.ts";

const saveAccountTheme = async (id: string): Promise<void> => {
  try {
    await api.appearance.update({ theme: id });
  } catch {
    return;
  }
};

export const chooseTheme = (id: string): void => {
  selectTheme(id);
  void saveAccountTheme(theme.state().activeId);
};

export const syncAccountTheme = async (): Promise<void> => {
  try {
    const settings = await api.appearance.settings();
    if (settings.theme !== null) {
      adoptAccountTheme(settings.theme);
      return;
    }
    if (hasStoredTheme()) await saveAccountTheme(theme.state().activeId);
  } catch {
    return;
  }
};
