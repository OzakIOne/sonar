import { expect, test } from "vitest";
import { preset } from "./design.ts";

test("design: hidden elements stay hidden even when a class sets display", () => {
  expect(preset.web?.globals?.["[hidden]"]).toEqual({ display: "none !important" });
});

test("design: the main column keeps a stable scrollbar gutter so page edges do not shift", () => {
  expect(preset.web?.globals?.["main.main"]).toMatchObject({ scrollbarGutter: "stable" });
});
