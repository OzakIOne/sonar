import { h } from "sigil/dom";
import { css } from "../design.ts";

const stillBars = css.class({ "& i": { animation: { reducedMotion: "none" } } });

export const PlayingBars = (options: { readonly playing: () => boolean }) =>
  h.span(
    {
      class: `eq ${stillBars}`,
      "data-playing": () => (options.playing() ? "true" : "false"),
      "aria-hidden": "true",
    },
    h.i(),
    h.i(),
    h.i(),
  );
