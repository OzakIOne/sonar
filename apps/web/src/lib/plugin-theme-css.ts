import { PUBLIC_THEME_TOKENS } from "../design.ts";

const FORBIDDEN_TOKEN_VALUE = /[;{}<>]|@import|url\s*\(|expression\s*\(|javascript:/i;
const FORBIDDEN_CSS_PATTERN =
  /@import\b|expression\s*\(|javascript:|behavior\s*:|-moz-binding\s*:|<\/style/i;

export const ACCEPTED_PLUGIN_THEME_TOKENS: ReadonlySet<string> = PUBLIC_THEME_TOKENS;

export interface PluginThemeCssInput {
  readonly id: string;
  readonly colorScheme: "dark" | "light" | "auto";
  readonly tokens?: Readonly<Record<string, string>>;
  readonly css?: string;
}

export const buildPluginThemeCss = (descriptor: PluginThemeCssInput): string => {
  const lines: string[] = [];
  if (descriptor.colorScheme === "light" || descriptor.colorScheme === "dark") {
    lines.push(`  color-scheme: ${descriptor.colorScheme};`);
  }
  for (const [key, value] of Object.entries(descriptor.tokens ?? {})) {
    const trimmed = value.trim();
    if (!ACCEPTED_PLUGIN_THEME_TOKENS.has(key)) continue;
    if (trimmed.length === 0 || trimmed.length > 120) continue;
    if (FORBIDDEN_TOKEN_VALUE.test(trimmed)) continue;
    lines.push(`  ${key}: ${trimmed};`);
  }
  const tokenBlock = `:root[data-theme="${descriptor.id}"] {\n${lines.join("\n")}\n}`;
  const extra =
    descriptor.css !== undefined && !FORBIDDEN_CSS_PATTERN.test(descriptor.css)
      ? `\n${descriptor.css}`
      : "";
  return `${tokenBlock}${extra}`;
};
