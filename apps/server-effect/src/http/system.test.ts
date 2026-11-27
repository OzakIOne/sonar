import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { parse } from "yaml";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { databaseLayer } from "../db/database.ts";
import { runMigrations } from "../db/migrate.ts";
import { createWebHandler } from "./app.ts";

interface TestApp {
  readonly handle: (request: Request) => Promise<Response>;
  readonly dispose: () => Promise<void>;
  readonly cookie: string;
  readonly csrf: string;
  readonly base: string;
}

const base = join(tmpdir(), `sonar-system-${randomUUID()}`);

const readJson = async (response: Response): Promise<Record<string, unknown>> => {
  const parsed: unknown = await response.json();
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("expected an object");
  }
  return Object.fromEntries(Object.entries(parsed));
};

const createApp = async (): Promise<TestApp> => {
  const filename = join(base, "sonar.db");
  await mkdir(join(base, "library"), { recursive: true });
  await mkdir(join(base, "inbox"), { recursive: true });
  await mkdir(join(base, "cache"), { recursive: true });
  await Effect.runPromise(Effect.provide(runMigrations, databaseLayer({ filename })));
  const web = createWebHandler({
    filename,
    secret: "test-secret",
    config: {
      libraryDir: join(base, "library"),
      inboxDir: join(base, "inbox"),
      cacheDir: join(base, "cache"),
    },
  });
  const setup = await web.handler(
    new Request("http://localhost/api/v1/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: "owner", password: "correct horse" }),
    }),
  );
  const setCookie = setup.headers.getSetCookie();
  const cookie =
    (setCookie.find((value) => value.startsWith("sonar_session=")) ?? "").split(";")[0] ?? "";
  const body = await readJson(setup);
  return {
    handle: web.handler,
    dispose: web.dispose,
    cookie,
    csrf: String(body["csrfToken"]),
    base,
  };
};

describe("system and jobs API", () => {
  let app: TestApp;

  beforeEach(async () => {
    await rm(base, { recursive: true, force: true });
    app = await createApp();
  });

  afterEach(async () => {
    await app.dispose();
    await rm(base, { recursive: true, force: true });
  });

  test("reports health and version without auth", async () => {
    const health = await app.handle(new Request("http://localhost/health"));
    expect(health.status).toBe(200);
    const body = await readJson(health);
    expect(body["status"]).toBe("ok");
    expect(body["ffmpeg"]).toBe("ok");
    expect(body["db"]).toBe("ok");

    const version = await app.handle(new Request("http://localhost/version"));
    expect(await readJson(version)).toMatchObject({ contract: "v1" });
  });

  test("serves the frozen contract as JSON", async () => {
    const response = await app.handle(new Request("http://localhost/openapi.json"));
    expect(response.status).toBe(200);
    const served = await readJson(response);
    const frozen = parse(
      readFileSync(new URL("../../../../docs/spec/contract/openapi.yaml", import.meta.url), "utf8"),
    ) as Record<string, unknown>;
    expect(served).toEqual(frozen);
  });

  test("runs a scan job and exposes it", async () => {
    const denied = await app.handle(
      new Request("http://localhost/api/v1/library/scan", {
        method: "POST",
        headers: { cookie: app.cookie },
      }),
    );
    expect(denied.status).toBe(403);

    const scan = await app.handle(
      new Request("http://localhost/api/v1/library/scan?wait=true", {
        method: "POST",
        headers: { cookie: app.cookie, "x-sonar-csrf": app.csrf },
      }),
    );
    expect(scan.status).toBe(200);
    const job = await readJson(scan);
    expect(job["kind"]).toBe("scan");
    expect(job["state"]).toBe("succeeded");

    const list = await app.handle(
      new Request("http://localhost/api/v1/jobs", { headers: { cookie: app.cookie } }),
    );
    const listBody = await readJson(list);
    expect(listBody["total"]).toBeGreaterThanOrEqual(1);

    const fetched = await app.handle(
      new Request(`http://localhost/api/v1/jobs/${String(job["id"])}`, {
        headers: { cookie: app.cookie },
      }),
    );
    expect((await readJson(fetched))["state"]).toBe("succeeded");

    const unknown = await app.handle(
      new Request("http://localhost/api/v1/jobs/00000000-0000-7000-8000-000000000999", {
        headers: { cookie: app.cookie },
      }),
    );
    expect(unknown.status).toBe(404);
  });
});
