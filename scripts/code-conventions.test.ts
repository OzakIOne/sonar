import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { preset } from "../apps/web/src/design.ts";
import { ACCEPTED_PLUGIN_THEME_TOKENS } from "../apps/web/src/lib/plugin-theme-css.ts";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const tracked = (pattern: string): ReadonlyArray<string> =>
  execFileSync("git", ["ls-files", pattern, ":(exclude)vendor"], {
    cwd: repoRoot,
    encoding: "utf8",
  })
    .split("\n")
    .filter((file) => file.length > 0 && existsSync(join(repoRoot, file)));

const sourceOf = (file: string): string => readFileSync(join(repoRoot, file), "utf8");

const webSources = (): ReadonlyArray<string> =>
  tracked("apps/web/src")
    .filter((file) => /\.[jt]sx?$/u.test(file))
    .filter((file) => !/\.test\.[jt]sx?$/u.test(file));

const webStyleSources = (): ReadonlyArray<string> => webSources();

const visibleTextLiteral = /\.(children|text)\(\s*"([^"]*[A-Za-z\u00C0-\u00FF]{2,}[^"]*)"\s*\)/gu;

const classAttribute = /\b(?:class|className)\s*[:=]\s*\[?\s*(["'`])((?:(?!\1)[^\\]|\\.)*)\1/gu;

const adBlockedClassWord =
  /(?:^|[-_])(?:social|share|sharing|ads?|advert|adverts|advertisement|sponsor|sponsored|banner|promo|promoted|newsletter|cookies?)(?:[-_]|$)/u;

const spacingDeclaration =
  /\b((?:padding|margin|scrollPadding|scrollMargin)(?:Inline|Block)?(?:Start|End|Top|Bottom|Left|Right)?|gap|rowGap|columnGap|inset(?:Inline|Block)?(?:Start|End)?)\s*:\s*"(-?\d*\.?\d+|px)"/gu;

describe("conventions that no other check enforces", () => {
  test("never points source code at one machine's home directory", () => {
    const machinePath = /["'`](?:\/Users\/|\/home\/)[^"'`]+["'`]/u;
    const offenders = tracked("*")
      .filter((file) => /\.(?:[cm]?[jt]sx?)$/u.test(file))
      .filter((file) => !/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(file))
      .filter((file) => machinePath.test(sourceOf(file)));
    expect(offenders).toEqual([]);
  });

  test("names every TypeScript file in kebab-case", () => {
    const offenders = [...tracked("*.ts"), ...tracked("*.tsx")].filter((file) =>
      /[A-Z]/.test(basename(file)),
    );
    expect(offenders).toEqual([]);
  });

  test("keeps one backend behind the contract", () => {
    const apps = readdirSync(resolve(repoRoot, "apps"))
      .filter((name) => !name.startsWith("."))
      .sort();
    expect(apps).toEqual(["mcp", "server-effect", "web"]);
    const leaks = tracked("apps/web")
      .filter((file) => /\.[jt]sx?$/u.test(file))
      .filter((file) => /(?:from|import)\s*\(?\s*["'][^"']*server-effect/u.test(sourceOf(file)));
    expect(leaks).toEqual([]);
  });

  test("routes visible text through the i18n catalog", () => {
    const allowed = new Set(["sonar"]);
    const offenders: Array<string> = [];
    for (const file of webSources()) {
      for (const match of sourceOf(file).matchAll(visibleTextLiteral)) {
        const value = match[2] ?? "";
        if (!allowed.has(value)) offenders.push(`${file}: ${value}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  test("names no class with a word that ad-block cosmetic filters hide", () => {
    const offenders: Array<string> = [];
    for (const file of webSources()) {
      for (const match of sourceOf(file).matchAll(classAttribute)) {
        const classNames = (match[2] ?? "").replaceAll(/\$\{[^}]*\}/gu, " ").split(/\s+/u);
        for (const className of classNames) {
          if (adBlockedClassWord.test(className)) offenders.push(`${file}: ${className}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  test("styles the web client with css() from the design system, never a CSS file", () => {
    const offenders = tracked("apps/web")
      .filter((file) => file.endsWith(".css"))
      .map((file) => `${file}: style it with css() from apps/web/src/design.ts`);
    expect(offenders).toEqual([]);
  });

  test("reads only CSS variables that something declares, unless it gives a fallback", () => {
    const sources = webStyleSources().map((file) => ({ file, text: sourceOf(file) }));
    const declared = new Set([
      ...Object.keys(preset.cssVariables).map((name) => `--${name}`),
      ...sources.flatMap((source) => [
        ...[...source.text.matchAll(/(--[\w-]+)\s*:/gu)].map((match) => match[1]),
        ...[...source.text.matchAll(/["'`](--[\w-]+)["'`]/gu)].map((match) => match[1]),
      ]),
    ]);
    const offenders = sources.flatMap((source) =>
      [...source.text.matchAll(/var\((--[\w-]+)\s*\)/gu)]
        .map((match) => match[1] ?? "")
        .filter((name) => !declared.has(name))
        .map((name) => `${source.file}: var(${name}) is never declared`),
    );
    expect([...new Set(offenders)]).toEqual([]);
  });

  test("spaces with a spacing token or a value with a unit, never a bare number", () => {
    const spacingTokens = new Set(Object.keys(preset.tokens.spacing));
    const offenders = webStyleSources().flatMap((file) =>
      [...sourceOf(file).matchAll(spacingDeclaration)]
        .filter((match) => !spacingTokens.has(match[2] ?? ""))
        .map((match) => `${file}: ${match[1]}: "${match[2]}" is not a spacing token`),
    );
    expect(offenders).toEqual([]);
  });

  test("reads every public plugin theme token in the generated design tokens", () => {
    const semanticValues = Object.values(preset.tokens.semantic).flatMap((entry) =>
      Object.values(entry),
    );
    const readTokens = new Set(
      semanticValues.flatMap((value) =>
        [...value.matchAll(/var\((--[a-z0-9-]+)\s*,/gu)].map((match) => match[1] ?? ""),
      ),
    );
    const unread = [...ACCEPTED_PLUGIN_THEME_TOKENS].filter((token) => !readTokens.has(token));
    expect(unread).toEqual([]);
  });
});
