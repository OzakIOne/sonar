import { Html, HtmlServer } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { describe, expect, test } from "vitest";
import { CoverArt, type CoverArtOptions, coverHue } from "./cover-art.ts";

const render = (options: CoverArtOptions) =>
  Effect.runPromise(
    HtmlServer.renderToHtml(
      Html.component({ name: "CoverHarness", model: Schema.Null, message: Schema.Never }).make({
        init: () => null,
        update: ($) => $.model,
        view: (h) => h.div(CoverArt(h, options)),
      }),
      {},
    ),
  ).then(({ html }) => html);

describe("coverHue", () => {
  test("is stable for a seed and spreads seeds over the wheel", () => {
    expect(coverHue("album:al1")).toBe(coverHue("album:al1"));
    const hues = new Set(["al1", "al2", "al3", "al4", "al5", "al6"].map(coverHue));
    expect(hues.size).toBeGreaterThan(4);
    for (const hue of hues) {
      expect(hue).toBeGreaterThanOrEqual(0);
      expect(hue).toBeLessThan(360);
    }
  });
});

describe("CoverArt", () => {
  test("shows the real cover with lazy loading", async () => {
    const html = await render({
      kind: "album",
      id: "al1",
      coverId: "c1",
      title: "Lumière",
      size: "md",
      alt: "Lumière",
    });
    expect(html).toMatch(/<img[^>]*class="cover cover--md"/);
    expect(html).toContain("/api/v1/cover/album/c1");
    expect(html).toContain('alt="Lumière"');
    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain("fetchpriority=");
  });

  test("elevates LCP hero covers with high fetchpriority and no lazy loading", async () => {
    const html = await render({
      kind: "album",
      id: "al1",
      coverId: "c1",
      title: "Lumière",
      size: "lg",
      alt: "Lumière",
      priority: "high",
    });
    expect(html).toContain('fetchpriority="high"');
    expect(html).not.toContain('loading="lazy"');
  });

  test("omits loading and fetchpriority for eager standard-priority covers", async () => {
    const html = await render({
      kind: "album",
      id: "al1",
      coverId: "c1",
      title: "Lumière",
      size: "sm",
      priority: "eager",
    });
    expect(html).not.toContain("loading=");
    expect(html).not.toContain("fetchpriority=");
  });

  test("draws a decorative generated cover from the id and the first letter", async () => {
    const html = await render({
      kind: "artist",
      id: "ar1",
      coverId: null,
      title: "  éole",
      size: "sm",
      shape: "round",
    });
    expect(html).toContain('class="cover cover--sm cover--circle cover--generated"');
    expect(html).toContain(`--cover-hue:${coverHue("artist:ar1")}`);
    expect(html).toContain('data-initial="É"');
    expect(html).toContain('aria-hidden="true"');
  });

  test("labels a generated cover when it stands alone", async () => {
    const html = await render({
      kind: "playlist",
      id: "pl1",
      coverId: null,
      title: "",
      size: "lg",
      alt: "Sans titre",
    });
    expect(html).toContain('role="img"');
    expect(html).toContain('aria-label="Sans titre"');
    expect(html).toContain('data-initial="♪"');
  });

  test("renders multiple items sharing the same album cover without key collisions", async () => {
    const shared: CoverArtOptions = {
      kind: "album",
      id: "al1",
      coverId: "c1",
      title: "Lumière",
      size: "sm",
    };
    const { html } = await Effect.runPromise(
      HtmlServer.renderToHtml(
        Html.component({
          name: "CoverListHarness",
          model: Schema.Null,
          message: Schema.Never,
        }).make({
          init: () => null,
          update: ($) => $.model,
          view: (h) => h.div.children(CoverArt(h, shared), CoverArt(h, shared)),
        }),
        {},
      ),
    );
    expect(html.match(/\/api\/v1\/cover\/album\/c1/g)).toHaveLength(2);
  });
});
