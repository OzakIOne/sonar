import { describe, expect, it } from "vitest";
import { EQUALIZER_FREQUENCIES, EQUALIZER_PRESETS } from "./equalizer.ts";
import { buildSvgEqGeometry, monotoneCubicArea, monotoneCubicLine } from "./equalizer-curve.ts";

describe("equalizer-curve", () => {
  it("builds a smooth monotone cubic line and closed area path", () => {
    const top = [
      [50, 40],
      [150, 90],
      [250, 60],
    ] as const;
    const bottom = [
      [50, 90],
      [150, 90],
      [250, 90],
    ] as const;

    const line = monotoneCubicLine(top);
    expect(line.startsWith("M50,40C")).toBe(true);
    expect(line.endsWith("250,60")).toBe(true);

    const area = monotoneCubicArea(top, bottom);
    expect(area.startsWith("M50,40C")).toBe(true);
    expect(area.endsWith("Z")).toBe(true);
  });

  it("aligns all 10 EQ nodes to column centers and spans bars from 0 dB", () => {
    const geometry = buildSvgEqGeometry(EQUALIZER_PRESETS.bass, {
      width: 1000,
      height: 180,
      paddingY: 12,
    });

    expect(geometry.nodes).toHaveLength(EQUALIZER_FREQUENCIES.length);
    expect(geometry.zeroY).toBe(90);
    expect(geometry.nodes[0]?.cx).toBe(50);
    expect(geometry.nodes[9]?.cx).toBe(950);
    expect(geometry.nodes[0]?.cy).toBeLessThan(geometry.zeroY);
    expect(geometry.nodes[0]?.bar.height).toBeGreaterThan(0);
    expect(geometry.linePath.startsWith("M50,")).toBe(true);
    expect(geometry.areaPath.endsWith("Z")).toBe(true);
  });
});
