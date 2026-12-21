const playerScopes = [".player", ".player-panel", ".player-sheet-dialog", ".player-idle"];

const inPlayer = (element: string): string =>
  `:where(${playerScopes.join(", ")}) :where(${element})`;

const coverGradient = (gradient: {
  readonly hue: string;
  readonly near: string;
  readonly far: string;
}): string =>
  [
    `radial-gradient(120% 90% at ${gradient.near}, oklch(0.66 0.14 ${gradient.hue}) 0%, transparent 62%)`,
    `radial-gradient(90% 80% at ${gradient.far}, oklch(0.48 0.13 calc(${gradient.hue} + 55)) 0%, transparent 66%)`,
    `oklch(0.27 0.05 calc(${gradient.hue} + 25))`,
  ].join(", ");

const eqInCover = (suffix: string): string =>
  [".track-art", ".home-track-cover"].map((scope) => `${scope} .eq${suffix}`).join(", ");

export const sharedGlobals = {
  ".visually-hidden": {
    position: "absolute",
    width: "1px",
    height: "1px",
    margin: "-1px",
    padding: "0",
    overflow: "hidden",
    clipPath: "inset(50%)",
    whiteSpace: "nowrap",
    border: "0",
  },
  [inPlayer("button")]: {
    padding: "0",
    border: "0",
    background: "none",
    color: "inherit",
    font: "inherit",
    cursor: "pointer",
  },
  [inPlayer("button:disabled")]: { cursor: "not-allowed" },
  [inPlayer("a")]: { color: "inherit", textDecoration: "none" },
  [inPlayer("svg")]: { display: "block", maxWidth: "100%" },
  [playerScopes.map((scope) => `${scope} .icon`).join(", ")]: {
    width: "var(--icon-md)",
    height: "var(--icon-md)",
  },
  ".player .kbd, .player-panel .kbd": {
    display: "inline-block",
    minWidth: "18px",
    padding: "1px var(--space-1)",
    border: "1px solid var(--border)",
    borderRadius: "var(--radius-xs)",
    boxShadow: "inset 0 -1px 0 var(--border)",
    color: "var(--fg-muted)",
    fontFamily: "var(--font-mono)",
    fontSize: "var(--text-2xs)",
    lineHeight: "var(--leading-snug)",
    textAlign: "center",
  },
  ".player-panel .muted": { color: "var(--fg-muted)" },
  ".player .cover": {
    display: "block",
    width: "100%",
    aspectRatio: "1",
    borderRadius: "var(--radius-md)",
    outline: "1px solid rgb(255 255 255 / 6%)",
    outlineOffset: "-1px",
    background: coverGradient({ hue: "var(--cover-hue, 230)", near: "18% 12%", far: "88% 92%" }),
    objectFit: "cover",
  },
  ".player .cover--circle": { borderRadius: "50%" },
  ".cover.cover--generated": {
    "--hue": "var(--cover-hue, 230)",
    position: "relative",
    overflow: "hidden",
    containerType: "inline-size",
    background: coverGradient({ hue: "var(--hue)", near: "18% 12%", far: "88% 92%" }),
  },
  '.cover.cover--generated[data-variant="auto"]': {
    background: coverGradient({ hue: "var(--hue)", near: "82% 88%", far: "12% 8%" }),
  },
  ".cover.cover--generated::after": {
    content: 'attr(data-initial) / ""',
    position: "absolute",
    left: "10%",
    bottom: "6%",
    color: "rgb(255 255 255 / 26%)",
    font: "var(--weight-bold) clamp(14px, 38cqi, 72px) / 1 var(--font-sans)",
    letterSpacing: "-0.04em",
  },
  ".cover.cover--circle.cover--generated::after": {
    left: "50%",
    bottom: "50%",
    transform: "translate(-50%, 50%)",
  },
  ".player-room-badge": {
    alignSelf: "flex-start",
    padding: "0 var(--space-1-5)",
    borderRadius: "var(--radius-full)",
    background: "var(--accent-soft)",
    color: "var(--fg)",
    fontSize: "var(--text-2xs)",
    fontWeight: "var(--weight-semibold)",
    textDecoration: "none",
  },
  ".player:has(.player-sheet-dialog)": { zIndex: 60 },
  ".eq": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: "2px",
    pointerEvents: "none",
  },
  ".eq i": {
    display: "block",
    width: "2px",
    height: "8px",
    borderRadius: "var(--radius-full)",
    background: "currentColor",
    animation: "sonar-eq 700ms ease-in-out infinite alternate",
  },
  ".eq i:nth-child(2)": { height: "11px", animationDelay: "120ms" },
  ".eq i:nth-child(3)": { height: "6px", animationDelay: "240ms" },
  '.eq[data-playing="false"] i': { animationPlayState: "paused", opacity: 0.6 },
  [eqInCover("")]: {
    position: "absolute",
    inset: "0",
    borderRadius: "inherit",
    background: "rgb(0 0 0 / 55%)",
    color: "var(--fg)",
  },
  [eqInCover(" i")]: { width: "3px", height: "10px" },
  [eqInCover(" i:nth-child(2)")]: { height: "14px" },
  [eqInCover(" i:nth-child(3)")]: { height: "8px" },
};

export const sharedKeyframes = {
  "sonar-eq": {
    "0%": { transform: "scaleY(0.45)" },
    "100%": { transform: "scaleY(1)" },
  },
};
