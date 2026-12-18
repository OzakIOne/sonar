// @vitest-environment happy-dom
import { Effect } from "effect";
import { TestClock } from "effect/testing";
import { h } from "sigil/dom";
import { Scene } from "sigil/test";
import { renderToString } from "sigil/tree";
import { describe, expect, test } from "vitest";
import { CoverArt, type CoverArtOptions, coverHue } from "./cover-art.ts";

const render = (options: CoverArtOptions) =>
  Effect.runPromise(renderToString(h.div(CoverArt(options))));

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
    expect(html).toMatch(/<img[^>]*class="[^"]*cover cover--md/);
    expect(html).toContain("/api/v1/cover/album/c1");
    expect(html).toContain('alt="Lumière"');
    expect(html).toContain('loading="lazy"');
    expect(html).not.toContain("fetchpriority=");
  });

  test("supports direct url and rounded props", async () => {
    const html = await render({
      url: "https://cdn.example/cover.jpg",
      title: "Lumière",
      size: "sm",
      rounded: true,
    });
    expect(html).toContain('src="https://cdn.example/cover.jpg"');
    expect(html).toContain("cover--sm");
    expect(html).toContain("cover--circle");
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
    expect(html).toContain("cover cover--sm");
    expect(html).toContain("cover--circle");
    expect(html).toContain("cover--generated");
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

  test("falls back to the generated cover when the image fails to load", async () => {
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scene = yield* Scene.make(
            CoverArt({
              kind: "album",
              id: "al1",
              coverId: "missing",
              title: "Lumière",
              alt: "Lumière",
            }),
          );
          expect(scene.root.querySelector("img")).not.toBeNull();

          yield* scene.run(
            Effect.sync(() => {
              scene.root.querySelector("img")?.dispatchEvent(new Event("error"));
            }),
          );

          expect(scene.root.querySelector("img")).toBeNull();
          expect(scene.root.querySelector(".cover--generated")).not.toBeNull();
          expect(scene.root.querySelector('[data-initial="L"]')).not.toBeNull();
          const generated = scene.root.querySelector(".cover--generated");
          expect(generated?.classList.contains("false")).toBe(false);
        }),
      ).pipe(Effect.provide(TestClock.layer())),
    );
  });

  test("renders multiple items sharing the same album cover without key collisions", async () => {
    const shared: CoverArtOptions = {
      kind: "album",
      id: "al1",
      coverId: "c1",
      title: "Lumière",
      size: "sm",
    };
    const html = await Effect.runPromise(renderToString(h.div(CoverArt(shared), CoverArt(shared))));
    expect(html.match(/\/api\/v1\/cover\/album\/c1/g)).toHaveLength(2);
  });
});
