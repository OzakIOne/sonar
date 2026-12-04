import type { ChartCurve } from "@tanstack/charts";
import { EQUALIZER_FREQUENCIES, EQUALIZER_MAX_DB, EQUALIZER_MIN_DB } from "./equalizer.ts";

export type ChartPoint = readonly [number, number];

const roundCoord = (value: number): number => Math.round(value * 100) / 100;

const monotoneTangents = (points: ReadonlyArray<ChartPoint>): ReadonlyArray<number> => {
  const count = points.length;
  if (count <= 1) return points.map(() => 0);
  const slopes: Array<number> = [];
  for (let index = 0; index < count - 1; index++) {
    const current = points[index];
    const next = points[index + 1];
    if (current === undefined || next === undefined) continue;
    const dx = next[0] - current[0];
    slopes.push(dx === 0 ? 0 : (next[1] - current[1]) / dx);
  }
  const tangents: Array<number> = [slopes[0] ?? 0];
  for (let index = 1; index < count - 1; index++) {
    const prevSlope = slopes[index - 1] ?? 0;
    const nextSlope = slopes[index] ?? 0;
    if (prevSlope * nextSlope <= 0) {
      tangents.push(0);
      continue;
    }
    const prevDx = (points[index]?.[0] ?? 0) - (points[index - 1]?.[0] ?? 0);
    const nextDx = (points[index + 1]?.[0] ?? 0) - (points[index]?.[0] ?? 0);
    const common = prevDx + nextDx;
    tangents.push(
      common === 0
        ? 0
        : (3 * common) / ((common + nextDx) / prevSlope + (common + prevDx) / nextSlope),
    );
  }
  tangents.push(slopes[count - 2] ?? 0);
  return tangents;
};

const cubicSegments = (points: ReadonlyArray<ChartPoint>, startCommand: "M" | "L"): string => {
  const first = points[0];
  if (first === undefined) return "";
  let path = `${startCommand}${roundCoord(first[0])},${roundCoord(first[1])}`;
  if (points.length === 1) return path;
  const tangents = monotoneTangents(points);
  for (let index = 0; index < points.length - 1; index++) {
    const p0 = points[index];
    const p1 = points[index + 1];
    if (p0 === undefined || p1 === undefined) continue;
    const dx = (p1[0] - p0[0]) / 3;
    const c1x = p0[0] + dx;
    const c1y = p0[1] + (tangents[index] ?? 0) * dx;
    const c2x = p1[0] - dx;
    const c2y = p1[1] - (tangents[index + 1] ?? 0) * dx;
    path += `C${roundCoord(c1x)},${roundCoord(c1y)},${roundCoord(c2x)},${roundCoord(c2y)},${roundCoord(p1[0])},${roundCoord(p1[1])}`;
  }
  return path;
};

export const monotoneCubicLine = (points: ReadonlyArray<ChartPoint>): string =>
  cubicSegments(points, "M");

export const monotoneCubicArea = (
  top: ReadonlyArray<ChartPoint>,
  bottom: ReadonlyArray<ChartPoint>,
): string => {
  if (top.length === 0 || bottom.length === 0) return "";
  const reversedBottom = [...bottom].toReversed();
  return `${cubicSegments(top, "M")}${cubicSegments(reversedBottom, "L")}Z`;
};

export const smoothEqCurve: ChartCurve = {
  line: monotoneCubicLine,
  area: monotoneCubicArea,
};

export interface SvgEqBar {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface SvgEqNode {
  readonly frequency: number;
  readonly gain: number;
  readonly cx: number;
  readonly cy: number;
  readonly bar: SvgEqBar;
}

export interface SvgEqGeometry {
  readonly width: number;
  readonly height: number;
  readonly zeroY: number;
  readonly gridYs: ReadonlyArray<number>;
  readonly nodes: ReadonlyArray<SvgEqNode>;
  readonly linePath: string;
  readonly areaPath: string;
}

export const buildSvgEqGeometry = (
  bands: ReadonlyArray<number>,
  options: {
    readonly width: number;
    readonly height: number;
    readonly paddingY: number;
  },
): SvgEqGeometry => {
  const { width, height, paddingY } = options;
  const usableHeight = height - paddingY * 2;
  const dbSpan = EQUALIZER_MAX_DB - EQUALIZER_MIN_DB;
  const yForDb = (db: number): number =>
    roundCoord(paddingY + ((EQUALIZER_MAX_DB - db) / dbSpan) * usableHeight);

  const count = EQUALIZER_FREQUENCIES.length;
  const columnWidth = width / count;
  const barWidth = Math.min(12, Math.max(6, roundCoord(columnWidth * 0.14)));
  const zeroY = yForDb(0);

  const topPoints: Array<ChartPoint> = [];
  const bottomPoints: Array<ChartPoint> = [];
  const nodes: Array<SvgEqNode> = EQUALIZER_FREQUENCIES.map((frequency, index) => {
    const gain = bands[index] ?? 0;
    const cx = roundCoord((index + 0.5) * columnWidth);
    const cy = yForDb(gain);
    topPoints.push([cx, cy]);
    bottomPoints.push([cx, zeroY]);
    const barY = Math.min(cy, zeroY);
    const barHeight = roundCoord(Math.abs(cy - zeroY));
    return {
      frequency,
      gain,
      cx,
      cy,
      bar: {
        x: roundCoord(cx - barWidth / 2),
        y: barY,
        width: barWidth,
        height: barHeight,
      },
    };
  });

  return {
    width,
    height,
    zeroY,
    gridYs: [12, 6, 0, -6, -12].map(yForDb),
    nodes,
    linePath: monotoneCubicLine(topPoints),
    areaPath: monotoneCubicArea(topPoints, bottomPoints),
  };
};
