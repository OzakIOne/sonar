import { navCatalog } from "./catalogs/nav.ts";
import { searchCatalog } from "./catalogs/search.ts";
import { libraryCatalog } from "./catalogs/library.ts";
import { playerCatalog } from "./catalogs/player.ts";
import { queueCatalog } from "./catalogs/queue.ts";
import { tagsCatalog } from "./catalogs/tags.ts";
import { playlistCatalog } from "./catalogs/playlist.ts";
import { offlineCatalog } from "./catalogs/offline.ts";
import { settingsCatalog } from "./catalogs/settings.ts";
import { errorCatalog } from "./catalogs/error.ts";
import { authCatalog } from "./catalogs/auth.ts";
import { countCatalog } from "./catalogs/count.ts";
import { uiCatalog } from "./catalogs/ui.ts";
import type { Locale } from "./define-catalog.ts";

export type { Locale } from "./define-catalog.ts";

export const catalogs = {
  fr: {
    ...navCatalog.fr,
    ...searchCatalog.fr,
    ...libraryCatalog.fr,
    ...playerCatalog.fr,
    ...queueCatalog.fr,
    ...tagsCatalog.fr,
    ...playlistCatalog.fr,
    ...offlineCatalog.fr,
    ...settingsCatalog.fr,
    ...errorCatalog.fr,
    ...authCatalog.fr,
    ...countCatalog.fr,
    ...uiCatalog.fr,
  },
  en: {
    ...navCatalog.en,
    ...searchCatalog.en,
    ...libraryCatalog.en,
    ...playerCatalog.en,
    ...queueCatalog.en,
    ...tagsCatalog.en,
    ...playlistCatalog.en,
    ...offlineCatalog.en,
    ...settingsCatalog.en,
    ...errorCatalog.en,
    ...authCatalog.en,
    ...countCatalog.en,
    ...uiCatalog.en,
  },
};

export type MessageKey = keyof (typeof catalogs)["fr"];

export const defaultLocale: Locale = "fr";

const interpolate = (template: string, params: Readonly<Record<string, string | number>>): string =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });

export const translate = (
  locale: Locale,
  key: MessageKey,
  params: Readonly<Record<string, string | number>> = {},
): string => interpolate(catalogs[locale][key], params);

export const createTranslator =
  (locale: Locale) => (key: MessageKey, params?: Readonly<Record<string, string | number>>) =>
    translate(locale, key, params);
