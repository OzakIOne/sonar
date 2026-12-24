import { readFileSync } from "node:fs";
import { Effect, Schema } from "effect";
import { describe, expect, test } from "vitest";
import { parse } from "yaml";
import { renderApiDocs } from "./api-docs-page.ts";
import { createWebHandler } from "./app.ts";

const contract = Schema.decodeUnknownSync(Schema.Json)(
  parse(
    readFileSync(
      new URL("../../../../docs/spec/contract/openapi.yaml", import.meta.url).pathname,
      "utf8",
    ),
  ),
);

const minimal = (summary: string): Schema.Json => ({
  info: { title: "Sonar", version: "1", description: "" },
  security: [],
  tags: [{ name: "Library", description: "" }],
  paths: { "/x": { get: { tags: ["Library"], summary, responses: {} } } },
  components: { parameters: {}, responses: {}, schemas: {} },
});

describe("API documentation page", () => {
  test("lists every operation of the contract with its access", async () => {
    const page = await Effect.runPromise(renderApiDocs(contract));
    const Paths = Schema.Struct({
      paths: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Json)),
    });
    const operations = Object.entries(Schema.decodeUnknownSync(Paths)(contract).paths).flatMap(
      ([path, item]) =>
        Object.keys(item)
          .filter((method) => method !== "parameters")
          .map((method) => `<b>${method.toUpperCase()}</b> <code>${path}</code>`),
    );
    expect(operations.length).toBeGreaterThan(100);
    expect(operations.filter((operation) => !page.includes(operation))).toEqual([]);

    const accessOf = (operation: string) =>
      page.slice(page.indexOf(operation)).match(/<i>([^<]*)<\/i>/)?.[1];
    expect(accessOf("<b>GET</b> <code>/api/v1/tracks</code>")).toBe("Personal token: read");
    expect(accessOf("<b>POST</b> <code>/api/v1/playlists</code>")).toBe("Personal token: write");
    expect(accessOf("<b>GET</b> <code>/api/v1/users</code>")).toBe("Personal token: full");
    expect(accessOf("<b>POST</b> <code>/api/v1/library/scan</code>")).toBe("Personal token: full");
    expect(accessOf("<b>POST</b> <code>/api/v1/auth/logout</code>")).toBe("Web session only");
    expect(accessOf("<b>GET</b> <code>/health</code>")).toBe("Public");

    const anchors = new Set([...page.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]));
    const broken = [...page.matchAll(/href="#([^"]+)"/g)]
      .map((match) => match[1])
      .filter((anchor) => !anchors.has(anchor));
    expect(broken).toEqual([]);
  });

  test("escapes text from the contract", async () => {
    const page = await Effect.runPromise(renderApiDocs(minimal("<script>alert(1)</script>")));
    expect(page).not.toContain("<script>");
    expect(page).toContain("&lt;script&gt;");
  });

  test("is served without a session and without scripts", async () => {
    const web = createWebHandler({ filename: ":memory:", secret: "test-secret" });
    const response = await web.handler(new Request("http://localhost/api/docs"));
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(await response.text()).toContain("<title>Sonar API");
    await web.dispose();
  });
});
