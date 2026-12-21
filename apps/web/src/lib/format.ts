import type { FacetName, VersionFacet } from "@sonar/api-client/schemas";
import { translate, type Locale, type MessageKey } from "@sonar/i18n";
import { currentLocale } from "./locale.ts";

const wholeSeconds = (seconds: number): number =>
  Number.isFinite(seconds) ? Math.max(0, Math.round(seconds)) : 0;

const twoDigits = (value: number): string => String(value).padStart(2, "0");

export const formatDuration = (seconds: number): string => {
  const total = wholeSeconds(seconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = total % 60;
  if (hours === 0) return `${minutes}:${twoDigits(rest)}`;
  return `${hours}:${twoDigits(minutes)}:${twoDigits(rest)}`;
};

export const formatTotalDuration = (seconds: number, locale: Locale = currentLocale()): string => {
  const total = wholeSeconds(seconds);
  if (total > 0 && total < 60) return translate({ locale, key: "count.duration.underMinute" });
  const totalMinutes = Math.round(total / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return translate({ locale, key: "count.duration.minutes", params: { minutes } });
  if (minutes === 0) return translate({ locale, key: "count.duration.hours", params: { hours } });
  return translate({ locale, key: "count.duration.hoursMinutes", params: { hours, minutes } });
};

const pluralRules: Record<Locale, Intl.PluralRules> = {
  fr: new Intl.PluralRules("fr"),
  en: new Intl.PluralRules("en"),
};

const numberFormats: Record<Locale, Intl.NumberFormat> = {
  fr: new Intl.NumberFormat("fr-FR"),
  en: new Intl.NumberFormat("en-US"),
};

export const plural = (options: {
  readonly count: number;
  readonly one: MessageKey;
  readonly other: MessageKey;
  readonly locale?: Locale | undefined;
}): string => {
  const locale = options.locale ?? currentLocale();
  const key = pluralRules[locale].select(options.count) === "one" ? options.one : options.other;
  return translate({ locale, key, params: { count: numberFormats[locale].format(options.count) } });
};

type CountNoun = MessageKey extends infer Key
  ? Key extends `count.${infer Noun}.one`
    ? Noun
    : never
  : never;

export const countLabel = (options: {
  readonly count: number;
  readonly noun: CountNoun;
  readonly locale?: Locale | undefined;
}): string =>
  plural({
    count: options.count,
    one: `count.${options.noun}.one`,
    other: `count.${options.noun}.other`,
    locale: options.locale,
  });

const facetKeys: Readonly<Record<typeof FacetName.Type, MessageKey>> = {
  genre: "taxonomy.facet.genre",
  mood: "taxonomy.facet.mood",
  contexte: "taxonomy.facet.contexte",
  energie: "taxonomy.facet.energie",
  langue: "taxonomy.facet.langue",
  epoque: "taxonomy.facet.epoque",
  version: "taxonomy.facet.version",
  bpm: "taxonomy.facet.bpm",
  custom: "taxonomy.facet.custom",
};

const isFacetName = (value: string): value is typeof FacetName.Type =>
  Object.hasOwn(facetKeys, value);

export const facetLabel = (facet: string, locale: Locale = currentLocale()): string =>
  isFacetName(facet) ? translate({ locale, key: facetKeys[facet] }) : facet;

const versionKeys: Readonly<Record<typeof VersionFacet.Type, MessageKey>> = {
  original: "track.version.original",
  remix: "track.version.remix",
  live: "track.version.live",
  edit: "track.version.edit",
  "sped-up": "track.version.sped-up",
  slowed: "track.version.slowed",
  instrumental: "track.version.instrumental",
  acapella: "track.version.acapella",
  extended: "track.version.extended",
};

const isVersionFacet = (value: string): value is typeof VersionFacet.Type =>
  Object.hasOwn(versionKeys, value);

export const versionLabel = (version: string, locale: Locale = currentLocale()): string =>
  isVersionFacet(version) ? translate({ locale, key: versionKeys[version] }) : version;
