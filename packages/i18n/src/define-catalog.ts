export type Locale = "fr" | "en";

export const defineCatalog = <const French extends Record<string, string>>(catalog: {
  readonly fr: French;
  readonly en: { readonly [Key in keyof French]: string };
}) => catalog;
