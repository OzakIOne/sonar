import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, onTestFinished, test } from "vitest";

const packageDir = resolve(import.meta.dirname, "../packages/api-client");

test("keeps the generated files identical to the contract", { timeout: 60_000 }, () => {
  const outputDir = mkdtempSync(join(tmpdir(), "sonar-api-client-"));
  onTestFinished(() => rmSync(outputDir, { recursive: true, force: true }));
  execFileSync(
    join(packageDir, "node_modules/.bin/typed-openapi"),
    ["--output", join(outputDir, "generated.ts")],
    { cwd: packageDir, stdio: "pipe" },
  );
  for (const name of ["generated.ts", "generated.types.d.ts"]) {
    const committed = readFileSync(join(packageDir, "src", name), "utf8");
    const expected = readFileSync(join(outputDir, name), "utf8");
    expect(
      committed === expected,
      `packages/api-client/src/${name} differs from openapi.yaml: run \`pnpm --filter @sonar/api-client generate\``,
    ).toBe(true);
  }
});
