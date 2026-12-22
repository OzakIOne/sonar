import type { Locale } from "@sonar/i18n";
import { api } from "./client.ts";
import { currentLocale, hasStoredLocale, storeLocale } from "./locale.ts";
import { adoptAccountTheme, hasStoredTheme, selectTheme, theme } from "./theme.ts";

const saveAppearance = async (update: {
  readonly theme?: string;
  readonly locale?: Locale;
}): Promise<void> => {
  try {
    await api.appearance.update(update);
  } catch {
    return;
  }
};

export const chooseTheme = (id: string): void => {
  selectTheme(id);
  void saveAppearance({ theme: theme.state().activeId });
};

export const chooseLocale = async (locale: Locale): Promise<void> => {
  if (locale === currentLocale()) return;
  storeLocale(locale);
  await saveAppearance({ locale });
  window.location.reload();
};

export const syncAccountAppearance = async (): Promise<void> => {
  try {
    const settings = await api.appearance.settings();
    if (settings.locale !== null && settings.locale !== currentLocale()) {
      storeLocale(settings.locale);
      window.location.reload();
      return;
    }
    if (settings.theme !== null) adoptAccountTheme(settings.theme);
    const missing = {
      ...(settings.theme === null && hasStoredTheme() ? { theme: theme.state().activeId } : {}),
      ...(settings.locale === null && hasStoredLocale() ? { locale: currentLocale() } : {}),
    };
    if (Object.keys(missing).length > 0) await saveAppearance(missing);
  } catch {
    return;
  }
};
