export type Locale = "fr" | "en";

export const defineFrench = <const Messages extends Record<string, string>>(messages: Messages) =>
  messages;

export type Translation<French> = { readonly [Key in keyof French]: string };
