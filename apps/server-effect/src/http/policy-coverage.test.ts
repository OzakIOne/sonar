import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";

const httpDir = resolve(dirname(fileURLToPath(import.meta.url)));

const DIRECT_GUARDS = [
  "requireUser",
  "requireUserSession",
  "requireReader",
  "requirePostReader",
  "requireWriter",
  "requireOwnerWriter",
  "requireFullRead",
  "requireFullWrite",
  "requireOwnerFullRead",
  "requireOwnerFullWrite",
  "requireServerOperator",
  "withOwnerFullWritePolicy",
  "requireFederationGrant",
] as const;

const SELF_AUTHENTICATING_HANDLERS = ["handleSubsonic"] as const;

const PUBLIC_ROUTES: Readonly<Record<string, string>> = {
  "auth-routes.ts GET /api/v1/auth/status": "Public bootstrap check for setupRequired and login UI",
  "auth-routes.ts POST /api/v1/auth/setup": "Single-use owner creation when no users exist",
  "auth-routes.ts POST /api/v1/auth/login": "Credential login endpoint (rate-limited)",
  "share-routes.ts GET /api/v1/public/shares/:token": "Public capability-token share JSON",
  "share-routes.ts GET /share/:token": "Public capability-token Open Graph HTML page",
  "system-routes.ts GET /health": "Unauthenticated health probe",
  "system-routes.ts GET /version": "Unauthenticated version metadata",
  "system-routes.ts GET /openapi.json": "Frozen OpenAPI contract",
  "system-routes.ts GET /api/docs": "HTML rendering of the public OpenAPI contract",
  "system-routes.ts GET /prototypes/*": "Dev-only prototypes (404 unless SONAR_PROTOTYPES=1)",
};

const guardCallPattern = (names: ReadonlyArray<string>): RegExp =>
  new RegExp(`\\b(?:${names.join("|")})\\s*(?:<[^>]*>)?\\(`, "u");

const directGuardPattern = guardCallPattern(DIRECT_GUARDS);

const guardReferencePattern = (names: ReadonlyArray<string>): RegExp =>
  new RegExp(`\\b(?:${names.join("|")})\\b`, "u");

const withoutComments = (source: string): string =>
  source.replaceAll(/\/\*[\s\S]*?\*\//gu, "").replaceAll(/(^|\s)\/\/.*$/gmu, "$1");

const localGuardHelpers = (source: string): ReadonlyArray<string> => {
  const decls = [...source.matchAll(/^(?:export )?const ([a-zA-Z0-9_]+)\s*=/gmu)];
  const helpers: Array<string> = [];
  for (let i = 0; i < decls.length; i += 1) {
    const current = decls[i];
    if (current === undefined) continue;
    const name = current[1] ?? "";
    const start = current.index;
    const end = i + 1 < decls.length ? (decls[i + 1]?.index ?? source.length) : source.length;
    const body = source.slice(start, end);
    if (!body.includes("HttpRouter.add(") && directGuardPattern.test(body)) {
      helpers.push(name);
    }
  }
  return helpers;
};

describe("HTTP route policy coverage", () => {
  test("every registered HttpRouter route is either policy-guarded or explicitly declared public", () => {
    const files = readdirSync(httpDir)
      .filter((name) => name.endsWith("-routes.ts"))
      .sort();

    const unguarded: Array<string> = [];
    const seenPublic = new Set<string>();
    let totalRoutes = 0;

    for (const file of files) {
      const source = withoutComments(readFileSync(join(httpDir, file), "utf8"));
      const helpers = localGuardHelpers(source);
      const helperReference = guardReferencePattern([...SELF_AUTHENTICATING_HANDLERS, ...helpers]);
      const routes = [
        ...source.matchAll(
          /HttpRouter\.add\(\s*(?:"([A-Z]+)"|([a-zA-Z0-9_.]+))\s*,\s*(?:"([^"]+)"|([a-zA-Z0-9_.]+))/gu,
        ),
      ];
      for (let i = 0; i < routes.length; i += 1) {
        const match = routes[i];
        if (match === undefined) continue;
        totalRoutes += 1;
        const start = match.index;
        const end = i + 1 < routes.length ? (routes[i + 1]?.index ?? source.length) : source.length;
        const body = source.slice(start, end);
        const key = `${file} ${match[1] ?? match[2] ?? "?"} ${match[3] ?? match[4] ?? "?"}`;
        if (directGuardPattern.test(body) || helperReference.test(body)) continue;
        if (Object.hasOwn(PUBLIC_ROUTES, key)) {
          seenPublic.add(key);
          continue;
        }
        unguarded.push(key);
      }
    }

    const stalePublic = Object.keys(PUBLIC_ROUTES).filter((key) => !seenPublic.has(key));
    expect(totalRoutes).toBeGreaterThan(100);
    expect(unguarded).toEqual([]);
    expect(stalePublic).toEqual([]);
  });
});
