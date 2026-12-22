// @vitest-environment happy-dom
import { describe, expect, test } from "vitest";
import { swipeDownToClose } from "./sheet-swipe.ts";

const touchAt = (options: { readonly target: Element; readonly x: number; readonly y: number }) =>
  new Touch({ identifier: 1, target: options.target, clientX: options.x, clientY: options.y });

const fire = (options: {
  readonly element: Element;
  readonly type: "touchstart" | "touchmove" | "touchend" | "touchcancel";
  readonly x: number;
  readonly y: number;
  readonly target?: Element;
  readonly time?: number;
}): TouchEvent => {
  const touch = touchAt({ target: options.target ?? options.element, x: options.x, y: options.y });
  const event = new TouchEvent(options.type, {
    bubbles: true,
    cancelable: true,
    touches: options.type === "touchend" || options.type === "touchcancel" ? [] : [touch],
    changedTouches: [touch],
  });
  if (options.time !== undefined) {
    Object.defineProperty(event, "timeStamp", { value: options.time });
  }
  (options.target ?? options.element).dispatchEvent(event);
  return event;
};

const settled = () => new Promise((resolve) => setTimeout(resolve, 400));

const mountSheet = () => {
  const sheet = document.createElement("div");
  const backdrop = document.createElement("div");
  const slider = document.createElement("input");
  slider.type = "range";
  sheet.append(slider);
  document.body.append(backdrop, sheet);
  Object.defineProperty(sheet, "clientHeight", { value: 800 });
  const closed = { count: 0 };
  const swipe = swipeDownToClose({
    sheet,
    backdrop: () => backdrop,
    onClose: () => {
      closed.count += 1;
    },
  });
  return { sheet, backdrop, slider, closed, swipe };
};

describe("swipeDownToClose", () => {
  test("a long drag down follows the finger and closes the sheet", async () => {
    const mounted = mountSheet();
    fire({ element: mounted.sheet, type: "touchstart", x: 100, y: 100 });
    const move = fire({ element: mounted.sheet, type: "touchmove", x: 102, y: 400 });
    expect(move.defaultPrevented).toBe(true);
    expect(mounted.sheet.style.transform).toBe("translate3d(0, 292px, 0)");
    expect(Number(mounted.backdrop.style.opacity)).toBeLessThan(1);
    fire({ element: mounted.sheet, type: "touchend", x: 102, y: 400 });
    await settled();
    expect(mounted.closed.count).toBe(1);
  });

  test("a short drag springs back without closing", async () => {
    const mounted = mountSheet();
    fire({ element: mounted.sheet, type: "touchstart", x: 100, y: 100 });
    fire({ element: mounted.sheet, type: "touchmove", x: 100, y: 130 });
    fire({ element: mounted.sheet, type: "touchend", x: 100, y: 130 });
    await settled();
    expect(mounted.closed.count).toBe(0);
    expect(mounted.sheet.style.transform).toBe("");
  });

  test("a sideways or upward swipe and a slider drag leave the sheet alone", () => {
    const mounted = mountSheet();
    fire({ element: mounted.sheet, type: "touchstart", x: 100, y: 100 });
    const sideways = fire({ element: mounted.sheet, type: "touchmove", x: 300, y: 120 });
    expect(sideways.defaultPrevented).toBe(false);
    fire({ element: mounted.sheet, type: "touchend", x: 300, y: 120 });

    fire({ element: mounted.sheet, type: "touchstart", x: 100, y: 400, target: mounted.slider });
    const onSlider = fire({
      element: mounted.sheet,
      type: "touchmove",
      x: 100,
      y: 700,
      target: mounted.slider,
    });
    expect(onSlider.defaultPrevented).toBe(false);
    fire({ element: mounted.sheet, type: "touchend", x: 100, y: 700, target: mounted.slider });
    expect(mounted.closed.count).toBe(0);
    expect(mounted.sheet.style.transform).toBe("");
  });

  test("a scrolled sheet scrolls instead of closing", () => {
    const mounted = mountSheet();
    mounted.sheet.scrollTop = 40;
    fire({ element: mounted.sheet, type: "touchstart", x: 100, y: 100 });
    const move = fire({ element: mounted.sheet, type: "touchmove", x: 100, y: 600 });
    expect(move.defaultPrevented).toBe(false);
    expect(mounted.closed.count).toBe(0);
  });

  test("a drag pulled back up before release springs back", async () => {
    const mounted = mountSheet();
    fire({ element: mounted.sheet, type: "touchstart", x: 100, y: 100, time: 1000 });
    fire({ element: mounted.sheet, type: "touchmove", x: 100, y: 500, time: 1200 });
    fire({ element: mounted.sheet, type: "touchmove", x: 100, y: 470, time: 1220 });
    fire({ element: mounted.sheet, type: "touchmove", x: 100, y: 440, time: 1240 });
    fire({ element: mounted.sheet, type: "touchend", x: 100, y: 440, time: 1245 });
    await settled();
    expect(mounted.closed.count).toBe(0);
  });

  test("dismiss slides the sheet and fades the backdrop before closing", async () => {
    const mounted = mountSheet();
    mounted.swipe.dismiss();
    expect(mounted.closed.count).toBe(0);
    expect(mounted.sheet.getAnimations()).toHaveLength(1);
    expect(mounted.backdrop.getAnimations()).toHaveLength(1);
    await settled();
    expect(mounted.closed.count).toBe(1);
  });
});
