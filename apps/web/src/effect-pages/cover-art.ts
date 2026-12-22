import { h } from "sigil/dom";
import { component } from "sigil/render";
import { css } from "../design.ts";
import { api } from "../lib/client.ts";
import { currentLocale } from "../lib/locale.ts";

export type CoverKind = "album" | "artist" | "playlist";

export interface CoverArtProps {
  readonly url?: string | null | undefined;
  readonly kind?: CoverKind | undefined;
  readonly id?: string | undefined;
  readonly coverId?: string | null | undefined;
  readonly title: string;
  readonly size?: "sm" | "md" | "lg" | undefined;
  readonly rounded?: boolean | undefined;
  readonly shape?: "square" | "round" | undefined;
  readonly alt?: string | undefined;
  readonly smart?: boolean | undefined;
  readonly priority?: "high" | "eager" | "lazy" | undefined;
}

export type CoverArtOptions = CoverArtProps;

export const coverHue = (seed: string): number => {
  let hash = 0x811c9dc5;
  for (const character of seed) {
    hash ^= character.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 360;
};

const initialOf = (title: string): string =>
  Array.from(title.trim())[0]?.toLocaleUpperCase(currentLocale()) ?? "♪";

const COVER_DIMENSIONS: Record<"sm" | "md" | "lg", string> = {
  sm: "40",
  md: "180",
  lg: "240",
};

const styles = {
  cover: css.class({
    display: "block",
    objectFit: "cover",
    borderRadius: "sm",
    backgroundColor: "surface2",
    flexShrink: 0,
  }),
  sm: css.class({ width: "40px", height: "40px" }),
  md: css.class({ width: "full", aspectRatio: "1 / 1" }),
  lg: css.class({ width: "240px", height: "240px" }),
  circle: css.class({ borderRadius: "full" }),
  generated: css.class({
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    fontWeight: "semibold",
    color: "fgMuted",
    userSelect: "none",
  }),
};

const sizeStyle = (size: "sm" | "md" | "lg"): string => {
  switch (size) {
    case "sm":
      return styles.sm;
    case "md":
      return styles.md;
    case "lg":
      return styles.lg;
  }
};

const fallbackClasses = (classes: ReadonlyArray<string | false>): string =>
  [...classes, "cover--generated", styles.generated].filter(Boolean).join(" ");

export const CoverArt = component((props: CoverArtProps) => {
  const size = props.size ?? "md";
  const isRound = props.rounded === true || props.shape === "round";
  const src =
    props.url !== undefined
      ? props.url
      : props.kind !== undefined && props.coverId !== undefined && props.coverId !== null
        ? api.urls.cover(props.kind, props.coverId)
        : null;
  const seed =
    props.kind !== undefined && props.id !== undefined ? `${props.kind}:${props.id}` : props.title;
  const hue = String(coverHue(seed));
  const classes: Array<string | false> = [
    "cover",
    `cover--${size}`,
    styles.cover,
    sizeStyle(size),
    isRound ? `cover--circle ${styles.circle}` : false,
  ];

  if (src !== null && src !== "") {
    const priority = props.priority ?? "lazy";
    const dimension = COVER_DIMENSIONS[size];
    return h.el("img", {
      class: classes,
      style: { "--cover-hue": hue },
      src,
      alt: props.alt ?? "",
      width: dimension,
      height: dimension,
      onError: (event: Event) => {
        const doc = globalThis.document;
        const target = event.currentTarget;
        if (doc === undefined || !(target instanceof HTMLImageElement)) return;
        const replacement = doc.createElement("div");
        replacement.className = fallbackClasses(classes);
        replacement.style.setProperty("--cover-hue", hue);
        replacement.setAttribute("data-initial", initialOf(props.title));
        if (props.smart === true) replacement.setAttribute("data-variant", "auto");
        if (props.alt === undefined) {
          replacement.setAttribute("aria-hidden", "true");
        } else {
          replacement.setAttribute("role", "img");
          replacement.setAttribute("aria-label", props.alt);
        }
        target.replaceWith(replacement);
      },
      ...(priority === "lazy" ? { loading: "lazy" } : {}),
      ...(priority === "high" ? { fetchpriority: "high" } : {}),
      decoding: "async",
    });
  }

  return h.div({
    class: fallbackClasses(classes),
    style: { "--cover-hue": hue },
    "data-initial": initialOf(props.title),
    ...(props.smart === true ? { "data-variant": "auto" } : {}),
    ...(props.alt === undefined
      ? { "aria-hidden": "true" }
      : { role: "img", "aria-label": props.alt }),
  });
});
