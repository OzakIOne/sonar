const AXIS_LOCK_PX = 8;
const DISMISS_FRACTION = 0.22;
const DISMISS_VELOCITY = 0.6;
const FLICK_MIN_PX = 60;
const SETTLE_MS = 220;
const ignoredTargets = "input, textarea, select, [role='slider'], .player-timeline";

interface Gesture {
  readonly startX: number;
  readonly startY: number;
  lastY: number;
  lastTime: number;
  velocity: number;
  dragging: boolean;
}

const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const settle = (options: {
  readonly element: HTMLElement;
  readonly from: string;
  readonly to: string;
  readonly done: () => void;
}): void => {
  if (prefersReducedMotion()) {
    options.done();
    return;
  }
  const animation = options.element.animate(
    [{ transform: options.from }, { transform: options.to }],
    { duration: SETTLE_MS, easing: "cubic-bezier(0.32, 0.72, 0, 1)", fill: "forwards" },
  );
  animation.onfinish = () => {
    options.done();
    animation.cancel();
  };
};

export const swipeDownToClose = (options: {
  readonly sheet: HTMLElement;
  readonly backdrop: () => HTMLElement | null;
  readonly onClose: () => void;
}): void => {
  const sheet = options.sheet;
  let gesture: Gesture | null = null;

  const paint = (offset: number): void => {
    sheet.style.transform = offset === 0 ? "" : `translate3d(0, ${offset}px, 0)`;
    const backdrop = options.backdrop();
    if (backdrop === null) return;
    backdrop.style.opacity = offset === 0 ? "" : `${Math.max(0, 1 - offset / sheet.clientHeight)}`;
  };

  sheet.addEventListener(
    "touchstart",
    (event) => {
      const touch = event.touches[0];
      const target = event.target;
      if (event.touches.length !== 1 || touch === undefined) return;
      if (target instanceof Element && target.closest(ignoredTargets) !== null) return;
      if (sheet.scrollTop > 0) return;
      gesture = {
        startX: touch.clientX,
        startY: touch.clientY,
        lastY: touch.clientY,
        lastTime: event.timeStamp,
        velocity: 0,
        dragging: false,
      };
    },
    { passive: true },
  );

  sheet.addEventListener(
    "touchmove",
    (event) => {
      const touch = event.touches[0];
      if (gesture === null || touch === undefined) return;
      const offsetY = touch.clientY - gesture.startY;
      if (!gesture.dragging) {
        const offsetX = touch.clientX - gesture.startX;
        if (Math.max(Math.abs(offsetX), Math.abs(offsetY)) < AXIS_LOCK_PX) return;
        if (offsetY <= 0 || Math.abs(offsetX) > offsetY) {
          gesture = null;
          return;
        }
        gesture.dragging = true;
      }
      event.preventDefault();
      const elapsed = Math.max(1, event.timeStamp - gesture.lastTime);
      gesture.velocity = (touch.clientY - gesture.lastY) / elapsed;
      gesture.lastY = touch.clientY;
      gesture.lastTime = event.timeStamp;
      paint(Math.max(0, offsetY));
    },
    { passive: false },
  );

  const release = (cancelled: boolean): void => {
    const finished = gesture;
    gesture = null;
    if (finished === null || !finished.dragging) return;
    const offset = Math.max(0, finished.lastY - finished.startY);
    const from = `translate3d(0, ${offset}px, 0)`;
    const dismiss =
      !cancelled &&
      (offset > sheet.clientHeight * DISMISS_FRACTION ||
        (offset > FLICK_MIN_PX && finished.velocity > DISMISS_VELOCITY));
    if (dismiss) {
      settle({ element: sheet, from, to: "translate3d(0, 100%, 0)", done: options.onClose });
      return;
    }
    paint(0);
    settle({ element: sheet, from, to: "translate3d(0, 0, 0)", done: () => undefined });
  };

  sheet.addEventListener("touchend", () => release(false));
  sheet.addEventListener("touchcancel", () => release(true));
};
