import { navCatalog } from "./catalogs/nav.ts";
import { searchCatalog } from "./catalogs/search.ts";
import { libraryCatalog } from "./catalogs/library.ts";
import { playerCatalog } from "./catalogs/player.ts";
import { queueCatalog } from "./catalogs/queue.ts";
import { tagsCatalog } from "./catalogs/tags.ts";
import { trackCatalog } from "./catalogs/track.ts";
import { playlistCatalog } from "./catalogs/playlist.ts";
import { rulesCatalog } from "./catalogs/rules.ts";
import { offlineCatalog } from "./catalogs/offline.ts";
import { settingsCatalog } from "./catalogs/settings.ts";
import { errorCatalog } from "./catalogs/error.ts";
import { authCatalog } from "./catalogs/auth.ts";
import { homeCatalog } from "./catalogs/home.ts";
import { albumsCatalog } from "./catalogs/albums.ts";
import { artistsCatalog } from "./catalogs/artists.ts";
import { discoverCatalog } from "./catalogs/discover.ts";
import { taxonomyCatalog } from "./catalogs/taxonomy.ts";
import { importsCatalog } from "./catalogs/imports.ts";
import { pluginsCatalog } from "./catalogs/plugins.ts";
import { paletteCatalog } from "./catalogs/palette.ts";
import { countCatalog } from "./catalogs/count.ts";
import { uiCatalog } from "./catalogs/ui.ts";
import { historyCatalog } from "./catalogs/history.ts";
import { recapCatalog } from "./catalogs/recap.ts";
import { familyCatalog } from "./catalogs/family.ts";
import { socialCatalog } from "./catalogs/social.ts";
import { releasesCatalog } from "./catalogs/releases.ts";
import { videosCatalog } from "./catalogs/videos.ts";
import { ytdlpCatalog } from "./catalogs/ytdlp.ts";
import { streamripCatalog } from "./catalogs/streamrip.ts";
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
    ...trackCatalog.fr,
    ...playlistCatalog.fr,
    ...rulesCatalog.fr,
    ...offlineCatalog.fr,
    ...settingsCatalog.fr,
    ...errorCatalog.fr,
    ...authCatalog.fr,
    ...homeCatalog.fr,
    ...albumsCatalog.fr,
    ...artistsCatalog.fr,
    ...discoverCatalog.fr,
    ...taxonomyCatalog.fr,
    ...importsCatalog.fr,
    ...pluginsCatalog.fr,
    ...paletteCatalog.fr,
    ...countCatalog.fr,
    ...uiCatalog.fr,
    ...historyCatalog.fr,
    ...recapCatalog.fr,
    ...familyCatalog.fr,
    ...socialCatalog.fr,
    ...releasesCatalog.fr,
    ...videosCatalog.fr,
    ...ytdlpCatalog.fr,
    ...streamripCatalog.fr,
  },
  en: {
    ...navCatalog.en,
    ...searchCatalog.en,
    ...libraryCatalog.en,
    ...playerCatalog.en,
    ...queueCatalog.en,
    ...tagsCatalog.en,
    ...trackCatalog.en,
    ...playlistCatalog.en,
    ...rulesCatalog.en,
    ...offlineCatalog.en,
    ...settingsCatalog.en,
    ...errorCatalog.en,
    ...authCatalog.en,
    ...homeCatalog.en,
    ...albumsCatalog.en,
    ...artistsCatalog.en,
    ...discoverCatalog.en,
    ...taxonomyCatalog.en,
    ...importsCatalog.en,
    ...pluginsCatalog.en,
    ...paletteCatalog.en,
    ...countCatalog.en,
    ...uiCatalog.en,
    ...historyCatalog.en,
    ...recapCatalog.en,
    ...familyCatalog.en,
    ...socialCatalog.en,
    ...releasesCatalog.en,
    ...videosCatalog.en,
    ...ytdlpCatalog.en,
    ...streamripCatalog.en,
  },
};

export type MessageKey = keyof (typeof catalogs)["fr"];

export const defaultLocale: Locale = "fr";

const interpolate = (template: string, params: Readonly<Record<string, string | number>>): string =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });

export const translate = (input: {
  readonly locale: Locale;
  readonly key: MessageKey;
  readonly params?: Readonly<Record<string, string | number>> | undefined;
}): string => interpolate(catalogs[input.locale][input.key], input.params ?? {});

export const createTranslator =
  (locale: Locale) => (key: MessageKey, params?: Readonly<Record<string, string | number>>) =>
    translate({ locale, key, params });
