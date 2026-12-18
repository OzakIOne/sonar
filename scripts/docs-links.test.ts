import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fencedBlock = /```[\s\S]*?```/g;
const markdownLink = /\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const externalTarget = /^(?:https?:|mailto:|#|\/)/;

interface Document {
  readonly file: string;
  readonly source: string;
}

const relativeTargetsOf = (source: string): ReadonlyArray<string> =>
  [...source.replace(fencedBlock, "").matchAll(markdownLink)].flatMap((match) => {
    const target = match[1];
    if (target === undefined || externalTarget.test(target)) return [];
    const path = target.split("#")[0] ?? "";
    return path.length === 0 ? [] : [target];
  });

const deadTargetsOf = ({ file, source }: Document): ReadonlyArray<string> =>
  relativeTargetsOf(source)
    .filter((target) => !existsSync(resolve(repoRoot, dirname(file), target.split("#")[0] ?? "")))
    .map((target) => `${file} -> ${target}`);

const trackedMarkdown = (): ReadonlyArray<Document> =>
  execFileSync("git", ["ls-files", "*.md", ":(exclude)vendor"], { cwd: repoRoot, encoding: "utf8" })
    .split("\n")
    .filter((file) => file.length > 0)
    .map((file) => ({ file, source: readFileSync(resolve(repoRoot, file), "utf8") }));

describe("docs-links", () => {
  it("résout chaque lien relatif d'un document vers un fichier existant", () => {
    expect(trackedMarkdown().flatMap(deadTargetsOf)).toEqual([]);
  });

  it("signale le lien laissé vers du code supprimé", () => {
    expect(
      deadTargetsOf({
        file: "docs/spec/arena.md",
        source: "Écarts à combler : [le fork](apps/server-go/README.md).",
      }),
      "apps/server-go a été supprimé par l'ADR-0025 : ce test garde la preuve qu'un lien mort est détecté",
    ).toEqual(["docs/spec/arena.md -> apps/server-go/README.md"]);
  });

  it("laisse passer les liens externes, les ancres, les chemins absolus et les exemples de bloc de code", () => {
    const source = [
      "[ADR](https://example.org/adr.md) [ancre](#limites) [surface](/api/v1/tracks)",
      "```",
      "[exemple](chemin-inexistant.md)",
      "```",
    ].join("\n");
    expect(deadTargetsOf({ file: "docs/product.md", source })).toEqual([]);
  });
});
