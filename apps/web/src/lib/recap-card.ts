import { createTranslator } from "@sonar/i18n";
import { Effect, Schema } from "effect";
import type { Recap } from "./recap.ts";

const t = createTranslator("fr");

const CARD_WIDTH = 1080;
const CARD_HEIGHT = 1920;
const MARGIN = 80;
const CONTENT_WIDTH = CARD_WIDTH - MARGIN * 2;
const LIST_STEP = 76;
const FONT_STACK = '-apple-system, "SF Pro Text", Inter, system-ui, sans-serif';

const colors = {
  background: "#0b0c0e",
  foreground: "#eceef2",
  muted: "#8f96a1",
  accent: "rgb(124 156 255 / 45%)",
  warm: "rgb(232 180 92 / 30%)",
};

class RecapShareFailed extends Schema.TaggedError<
  RecapShareFailed,
  { readonly brand: unique symbol }
>()("sonar/web/RecapShareFailed", {
  cause: Schema.Defect(),
}) {}

class RecapCardError extends Schema.TaggedError<
  RecapCardError,
  { readonly brand: unique symbol }
>()("sonar/web/RecapCardError", {
  reason: Schema.String,
}) {}

const numberFormat = new Intl.NumberFormat("fr-FR");
const monthFormat = new Intl.DateTimeFormat("fr-FR", { month: "long" });

export const formatRecapNumber = (value: number): string => numberFormat.format(value);

const recapMonthName = (month: number): string => monthFormat.format(new Date(2000, month, 1));

export const recapFooter = (recap: Recap): string =>
  [
    recap.peakMonth === null
      ? undefined
      : t("recap.peakMonth", { month: recapMonthName(recap.peakMonth) }),
    recap.topGenre === null ? undefined : t("recap.topGenre", { genre: recap.topGenre }),
  ]
    .filter((part): part is string => part !== undefined)
    .join(" · ");

const recapFileName = (year: number): string => `sonar-recap-${year}.png`;

const fitText = (options: {
  readonly context: CanvasRenderingContext2D;
  readonly text: string;
  readonly width: number;
}): string => {
  if (options.context.measureText(options.text).width <= options.width) return options.text;
  const characters = Array.from(options.text);
  while (
    characters.length > 0 &&
    options.context.measureText(`${characters.join("")}…`).width > options.width
  ) {
    characters.pop();
  }
  return `${characters.join("").trimEnd()}…`;
};

const write = (options: {
  readonly context: CanvasRenderingContext2D;
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly font: string;
  readonly color: string;
  readonly width?: number;
}): number => {
  options.context.font = `${options.font} ${FONT_STACK}`;
  options.context.fillStyle = options.color;
  const text = fitText({
    context: options.context,
    text: options.text,
    width: options.width ?? CONTENT_WIDTH,
  });
  options.context.fillText(text, options.x, options.y);
  return options.context.measureText(text).width;
};

const paintBackground = (context: CanvasRenderingContext2D): void => {
  context.fillStyle = colors.background;
  context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  const glows = [
    { x: 0, y: 0, radius: 1300, color: colors.accent },
    { x: CARD_WIDTH, y: CARD_HEIGHT, radius: 1150, color: colors.warm },
  ];
  for (const glow of glows) {
    const gradient = context.createRadialGradient(glow.x, glow.y, 0, glow.x, glow.y, glow.radius);
    gradient.addColorStop(0, glow.color);
    gradient.addColorStop(1, "rgb(0 0 0 / 0%)");
    context.fillStyle = gradient;
    context.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  }
};

const paintList = (options: {
  readonly context: CanvasRenderingContext2D;
  readonly title: string;
  readonly top: number;
  readonly rows: ReadonlyArray<{ readonly primary: string; readonly secondary: string }>;
}): number => {
  write({
    context: options.context,
    text: options.title.toUpperCase(),
    x: MARGIN,
    y: options.top,
    font: "600 40px",
    color: colors.muted,
  });
  options.rows.forEach((row, index) => {
    const y = options.top + LIST_STEP * (index + 1);
    const rank = `${index + 1}`;
    write({
      context: options.context,
      text: rank,
      x: MARGIN,
      y,
      font: "600 48px",
      color: colors.muted,
    });
    const primaryWidth = write({
      context: options.context,
      text: row.primary,
      x: MARGIN + 64,
      y,
      font: "500 48px",
      color: colors.foreground,
      width: CONTENT_WIDTH - 64 - (row.secondary.length > 0 ? 240 : 0),
    });
    if (row.secondary.length === 0) return;
    write({
      context: options.context,
      text: ` · ${row.secondary}`,
      x: MARGIN + 64 + primaryWidth,
      y,
      font: "400 48px",
      color: colors.muted,
      width: CONTENT_WIDTH - 64 - primaryWidth,
    });
  });
  return options.top + LIST_STEP * (options.rows.length + 1);
};

const paintCard = (options: {
  readonly context: CanvasRenderingContext2D;
  readonly recap: Recap;
}): void => {
  const context = options.context;
  const recap = options.recap;
  context.textBaseline = "alphabetic";
  paintBackground(context);
  write({
    context,
    text: t("recap.brand").toUpperCase(),
    x: MARGIN,
    y: 128,
    font: "600 40px",
    color: colors.muted,
  });
  write({
    context,
    text: String(recap.year),
    x: MARGIN - 8,
    y: 360,
    font: "700 224px",
    color: colors.foreground,
  });
  const figures = [
    { value: recap.minutes, label: t("recap.minutes"), x: MARGIN },
    { value: recap.distinctTracks, label: t("recap.tracks"), x: CARD_WIDTH / 2 },
  ];
  for (const figure of figures) {
    write({
      context,
      text: formatRecapNumber(figure.value),
      x: figure.x,
      y: 540,
      font: "700 104px",
      color: colors.foreground,
      width: CARD_WIDTH / 2 - MARGIN,
    });
    write({
      context,
      text: figure.label.toUpperCase(),
      x: figure.x,
      y: 600,
      font: "600 40px",
      color: colors.muted,
    });
  }
  const lists = [
    {
      title: t("recap.topTracks"),
      rows: recap.topTracks.map((track) => ({ primary: track.title, secondary: track.artists })),
    },
    {
      title: t("recap.topArtists"),
      rows: recap.topArtists.map((artist) => ({ primary: artist.name, secondary: "" })),
    },
  ].filter((list) => list.rows.length > 0);
  let top = 720;
  for (const list of lists) {
    top = paintList({ context, title: list.title, top, rows: list.rows }) + 40;
  }
  write({
    context,
    text: recapFooter(recap),
    x: MARGIN,
    y: CARD_HEIGHT - 90,
    font: "500 40px",
    color: colors.muted,
  });
};

const renderRecapCard = Effect.fn("RecapCard.render")(function* (recap: Recap) {
  const canvas = document.createElement("canvas");
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const context = canvas.getContext("2d");
  if (context === null) {
    return yield* new RecapCardError({ reason: "Canvas 2D context unavailable" });
  }
  paintCard({ context, recap });
  return yield* Effect.callback<Blob, RecapCardError>((resume) => {
    canvas.toBlob((blob) => {
      resume(
        blob === null
          ? Effect.fail(new RecapCardError({ reason: "Canvas export returned no image" }))
          : Effect.succeed(blob),
      );
    }, "image/png");
  });
});

const saveBlob = (options: { readonly blob: Blob; readonly year: number }) => {
  const url = URL.createObjectURL(options.blob);
  return Effect.sync(() => {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = recapFileName(options.year);
    anchor.click();
  }).pipe(Effect.ensuring(Effect.sync(() => setTimeout(() => URL.revokeObjectURL(url), 1000))));
};

export const downloadRecapCard = Effect.fn("RecapCard.download")(function* (recap: Recap) {
  const blob = yield* renderRecapCard(recap);
  yield* saveBlob({ blob, year: recap.year });
});

const recapFile = (options: { readonly blob: Blob; readonly year: number }): File =>
  new File([options.blob], recapFileName(options.year), { type: "image/png" });

export const canShareRecapImage = (): boolean =>
  typeof navigator !== "undefined" &&
  navigator.canShare !== undefined &&
  navigator.canShare({
    files: [recapFile({ blob: new Blob([], { type: "image/png" }), year: 0 })],
  });

const shareErrorName = (error: unknown): string | undefined =>
  Schema.is(Schema.instanceOf(DOMException))(error) ? error.name : undefined;

export const shareRecapCard = Effect.fn("RecapCard.share")(function* (recap: Recap) {
  const blob = yield* renderRecapCard(recap);
  yield* Effect.tryPromise({
    try: () =>
      navigator.share({
        files: [recapFile({ blob, year: recap.year })],
        title: t("recap.shareTitle", { year: recap.year }),
      }),
    catch: (cause) => new RecapShareFailed({ cause }),
  }).pipe(
    Effect.catch((failure) => {
      const name = shareErrorName(failure.cause);
      if (name === "AbortError") return Effect.void;
      if (name === "NotAllowedError") return saveBlob({ blob, year: recap.year });
      return Effect.fail(new RecapCardError({ reason: String(failure.cause) }));
    }),
  );
});
