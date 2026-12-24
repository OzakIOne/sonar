import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dockerfiles = ["Dockerfile", "apps/web/Dockerfile"];

interface WorkspaceManifest {
  readonly name: string;
  readonly workspaceDependencies: ReadonlyArray<string>;
}

const workspaceProtocol = /^workspace:/u;

const parseManifest = (text: string): WorkspaceManifest => {
  const parsed: unknown = JSON.parse(text);
  const fields = new Map(Object.entries(parsed ?? {}));
  const name = fields.get("name");
  const workspaceDependencies = ["dependencies", "devDependencies", "peerDependencies"]
    .flatMap((field) => Object.entries(fields.get(field) ?? {}))
    .filter(([, version]) => workspaceProtocol.test(String(version)))
    .map(([dependency]) => dependency);
  return { name: String(name), workspaceDependencies };
};

const read = (file: string): string => readFileSync(join(repoRoot, file), "utf8");

const workspaceDirs = (): ReadonlyArray<string> =>
  [...read("pnpm-workspace.yaml").matchAll(/^ {2}- (\S+)\/\*$/gmu)].flatMap((match) => {
    const parent = match[1] ?? "";
    return readdirSync(join(repoRoot, parent))
      .map((child) => `${parent}/${child}`)
      .filter((dir) => existsSync(join(repoRoot, dir, "package.json")));
  });

const workspace = new Map(
  workspaceDirs().map((dir) => {
    const manifest = parseManifest(read(`${dir}/package.json`));
    return [manifest.name, { dir, workspaceDependencies: manifest.workspaceDependencies }];
  }),
);

const closureOf = (roots: ReadonlyArray<string>): ReadonlySet<string> => {
  const seen = new Set<string>();
  const pending = [...roots];
  for (let name = pending.pop(); name !== undefined; name = pending.pop()) {
    const member = workspace.get(name);
    if (member === undefined || seen.has(name)) continue;
    seen.add(name);
    pending.push(...member.workspaceDependencies);
  }
  return seen;
};

const copiedSources = (dockerfile: string): ReadonlyArray<string> =>
  [...read(dockerfile).matchAll(/^COPY (?!--from)(?:--\S+ )*(.+) \S+$/gmu)].flatMap((match) =>
    (match[1] ?? "").split(" "),
  );

const isCopied = (sources: ReadonlyArray<string>, dir: string): boolean =>
  sources.some(
    (source) => source === `${dir}/package.json` || source === dir || dir.startsWith(`${source}/`),
  );

describe("Dockerfiles copy every workspace package their install needs", () => {
  test.each(dockerfiles)("%s", (dockerfile) => {
    const filters = [...read(dockerfile).matchAll(/--filter "([^"]+)\.\.\."/gu)].map(
      (match) => match[1] ?? "",
    );
    expect(filters.length).toBeGreaterThan(0);
    const sources = copiedSources(dockerfile);
    const missing = [...closureOf(filters)]
      .map((name) => workspace.get(name)?.dir ?? name)
      .filter((dir) => !isCopied(sources, dir))
      .map((dir) => `${dockerfile}: COPY ${dir}/package.json before pnpm install`);
    expect(missing).toEqual([]);
  });
});

const patchFiles = [...read("pnpm-workspace.yaml").matchAll(/^ {2}\S+: (patches\/\S+)$/gmu)].map(
  (match) => match[1] ?? "",
);

describe("Dockerfiles copy every pnpm patch their frozen install applies", () => {
  test.each(dockerfiles)("%s", (dockerfile) => {
    expect(patchFiles.length).toBeGreaterThan(0);
    const sources = copiedSources(dockerfile);
    const missing = patchFiles
      .filter((patch) => !isCopied(sources, patch))
      .map((patch) => `${dockerfile}: COPY ${patch} before pnpm install`);
    expect(missing).toEqual([]);
  });
});

describe("Dockerfiles pin the same pnpm version as package.json", () => {
  const packageManager = /"packageManager"\s*:\s*"([^"]+)"/u.exec(read("package.json"))?.[1] ?? "";

  test.each(dockerfiles)("%s", (dockerfile) => {
    expect(packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/u);
    expect(read(dockerfile)).toContain(`npm install -g ${packageManager}`);
  });
});
