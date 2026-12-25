import type { Locale, Translation } from "./define-catalog.ts";
import type { fr } from "./fr.ts";

export type { Locale } from "./define-catalog.ts";

export type MessageKey = keyof typeof fr;

export type Messages = Translation<typeof fr>;

export const defaultLocale: Locale = "en";

const loaders: { readonly [Key in Locale]: () => Promise<Messages> } = {
  fr: () => import("./fr.ts").then((module) => module.fr),
  en: () => import("./en.ts").then((module) => module.en),
};

const loaded = new Map<Locale, Messages>();

export const loadLocale = async (locale: Locale): Promise<void> => {
  if (loaded.has(locale)) return;
  loaded.set(locale, await loaders[locale]());
};

const interpolate = (template: string, params: Readonly<Record<string, string | number>>): string =>
  template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined ? match : String(value);
  });

export const translate = (input: {
  readonly locale: Locale;
  readonly key: MessageKey;
  readonly params?: Readonly<Record<string, string | number>> | undefined;
}): string => {
  const messages = loaded.get(input.locale);
  return messages === undefined ? input.key : interpolate(messages[input.key], input.params ?? {});
};

export const createTranslator =
  (locale: Locale) => (key: MessageKey, params?: Readonly<Record<string, string | number>>) =>
    translate({ locale, key, params });
