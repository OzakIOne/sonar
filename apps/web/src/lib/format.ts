import { translate, type Locale, type MessageKey } from "@sonar/i18n";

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

export const formatTotalDuration = (seconds: number): string => {
  const total = wholeSeconds(seconds);
  if (total > 0 && total < 60) return "< 1 min";
  const totalMinutes = Math.round(total / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return `${hours} h`;
  return `${hours} h ${minutes} min`;
};

const pluralRules: Record<Locale, Intl.PluralRules> = {
  fr: new Intl.PluralRules("fr"),
  en: new Intl.PluralRules("en"),
};

export const plural = (options: {
  readonly count: number;
  readonly one: MessageKey;
  readonly other: MessageKey;
  readonly locale?: Locale | undefined;
}): string => {
  const locale = options.locale ?? "fr";
  const key = pluralRules[locale].select(options.count) === "one" ? options.one : options.other;
  return translate(locale, key, { count: options.count });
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
