import { defaultLocale, translate, type Locale, type MessageKey } from "@sonar/i18n";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { readStoredString, writeStoredString } from "./kvs.ts";

const STORAGE_KEY = "sonar.locale";

export const LOCALES: ReadonlyArray<Locale> = ["en", "fr"];

const decodeLocale = Schema.decodeUnknownOption(Schema.Literals(["fr", "en"]));

const storedLocale = (): Option.Option<Locale> => decodeLocale(readStoredString(STORAGE_KEY));

const state = { active: Option.getOrElse(storedLocale(), () => defaultLocale) };

export const currentLocale = (): Locale => state.active;

export const hasStoredLocale = (): boolean => Option.isSome(storedLocale());

export const applyLocale = (locale: Locale): void => {
  state.active = locale;
};

export const storeLocale = (locale: Locale): void => {
  writeStoredString(STORAGE_KEY, locale);
  applyLocale(locale);
};

export const t = (key: MessageKey, params?: Readonly<Record<string, string | number>>): string =>
  translate({ locale: state.active, key, params });

export const intlLocale = (): string => (state.active === "fr" ? "fr-FR" : "en-US");
