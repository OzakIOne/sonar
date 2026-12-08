import type { Html } from "effect/ui/html";
import { api } from "../lib/client.ts";

export type CoverKind = "album" | "artist" | "playlist";

export interface CoverArtOptions {
  readonly kind: CoverKind;
  readonly id: string;
  readonly coverId: string | null;
  readonly title: string;
  readonly size: "sm" | "md" | "lg";
  readonly shape?: "square" | "round";
  readonly alt?: string;
  readonly smart?: boolean;
  readonly priority?: "high" | "eager" | "lazy";
}

export const coverHue = (seed: string): number => {
  let hash = 0x811c9dc5;
  for (const character of seed) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 360;
};

const initialOf = (title: string): string =>
  Array.from(title.trim())[0]?.toLocaleUpperCase("fr") ?? "♪";

const COVER_DIMENSIONS: Record<CoverArtOptions["size"], string> = {
  sm: "40",
  md: "180",
  lg: "240",
};

export const CoverArt = <Msg>(h: Html.H<Msg>, options: CoverArtOptions) => {
  const size = `cover--${options.size}`;
  const round = options.shape === "round" && "cover--circle";
  const hue = String(coverHue(`${options.kind}:${options.id}`));
  if (options.coverId !== null) {
    const priority = options.priority ?? "lazy";
    const dimension = COVER_DIMENSIONS[options.size];
    return h.img
      .class("cover", size, round)
      .style({ "--cover-hue": hue })
      .attrs({
        src: api.urls.cover(options.kind, options.coverId),
        alt: options.alt ?? "",
        width: dimension,
        height: dimension,
        loading: priority === "lazy" ? "lazy" : undefined,
        fetchpriority: priority === "high" ? "high" : undefined,
        decoding: "async",
      });
  }
  const generated = h.div
    .class("cover", size, round, "cover--generated")
    .style({ "--cover-hue": hue })
    .attrs({
      "data-initial": initialOf(options.title),
      "data-variant": options.smart === true ? "auto" : undefined,
    });
  return options.alt === undefined
    ? generated.attr("aria-hidden", "true")
    : generated.attrs({ role: "img", "aria-label": options.alt });
};
