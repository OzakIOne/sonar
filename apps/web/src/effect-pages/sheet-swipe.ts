const AXIS_LOCK_PX = 8;
const DISMISS_FRACTION = 0.22;
const DISMISS_VELOCITY = 0.4;
const REVERSE_VELOCITY = 0.15;
const FLICK_MIN_PX = 40;
const VELOCITY_WINDOW_MS = 100;
const STALE_RELEASE_MS = 80;
const SETTLE_MS = 220;
const SETTLE_EASING = "cubic-bezier(0.32, 0.72, 0, 1)";
const ignoredTargets = "input, textarea, select, [role='slider'], .player-timeline";

interface Sample {
  readonly y: number;
  readonly time: number;
}

interface Gesture {
  readonly startX: number;
  readonly startY: number;
  readonly baseOffset: number;
  readonly height: number;
  samples: Array<Sample>;
  dragging: boolean;
}

export interface SheetSwipe {
  readonly dismiss: () => void;
}

const prefersReducedMotion = (): boolean =>
  globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

const releaseVelocity = (options: {
  readonly samples: ReadonlyArray<Sample>;
  readonly releasedAt: number;
}): number => {
  const latest = options.samples.at(-1);
  if (latest === undefined || options.releasedAt - latest.time > STALE_RELEASE_MS) return 0;
  const recent = options.samples.filter(
    (sample) => latest.time - sample.time <= VELOCITY_WINDOW_MS,
  );
  const earliest = recent[0] ?? latest;
  const elapsed = latest.time - earliest.time;
  return elapsed <= 0 ? 0 : (latest.y - earliest.y) / elapsed;
};

const cancellable = (animation: Animation): Animation => {
  animation.finished.catch(() => undefined);
  return animation;
};

const translateYOf = (element: HTMLElement): number => {
  const transform = getComputedStyle(element).transform;
  if (transform === "" || transform === "none") return 0;
  const matrix = new DOMMatrixReadOnly(transform);
  return Math.max(0, matrix.m42);
};

export const swipeDownToClose = (options: {
  readonly sheet: HTMLElement;
  readonly backdrop: () => HTMLElement | null;
  readonly onClose: () => void;
}): SheetSwipe => {
  const sheet = options.sheet;
  let gesture: Gesture | null = null;
  let running: ReadonlyArray<Animation> = [];

  const backdropOpacity = (offset: number, height: number): number =>
    Math.max(0, 1 - offset / Math.max(1, height));

  const paint = (offset: number, height: number): void => {
    sheet.style.transform = offset === 0 ? "" : `translate3d(0, ${offset}px, 0)`;
    const backdrop = options.backdrop();
    if (backdrop === null) return;
    backdrop.style.opacity = offset === 0 ? "" : `${backdropOpacity(offset, height)}`;
  };

  const stopRunning = (): void => {
    for (const animation of [...running, ...sheet.getAnimations()]) animation.cancel();
    running = [];
  };

  const settle = (settleOptions: {
    readonly offset: number;
    readonly height: number;
    readonly close: boolean;
  }): void => {
    stopRunning();
    if (prefersReducedMotion()) {
      paint(0, settleOptions.height);
      if (settleOptions.close) options.onClose();
      return;
    }
    const timing = { duration: SETTLE_MS, easing: SETTLE_EASING, fill: "forwards" as const };
    const sheetAnimation = cancellable(
      sheet.animate(
        [
          { transform: `translate3d(0, ${settleOptions.offset}px, 0)` },
          { transform: settleOptions.close ? "translate3d(0, 100%, 0)" : "translate3d(0, 0, 0)" },
        ],
        timing,
      ),
    );
    const backdrop = options.backdrop();
    const backdropAnimation =
      backdrop === null
        ? null
        : cancellable(
            backdrop.animate(
              [
                { opacity: backdropOpacity(settleOptions.offset, settleOptions.height) },
                { opacity: settleOptions.close ? 0 : 1 },
              ],
              timing,
            ),
          );
    paint(0, settleOptions.height);
    running = backdropAnimation === null ? [sheetAnimation] : [sheetAnimation, backdropAnimation];
    sheetAnimation.onfinish = () => {
      if (!settleOptions.close) {
        stopRunning();
        return;
      }
      running = [];
      options.onClose();
    };
  };

  sheet.addEventListener(
    "touchstart",
    (event) => {
      const touch = event.touches[0];
      const target = event.target;
      if (event.touches.length !== 1 || touch === undefined) return;
      if (target instanceof Element && target.closest(ignoredTargets) !== null) return;
      if (sheet.scrollTop > 0) return;
      const height = sheet.clientHeight;
      const animating = running.length > 0 || sheet.getAnimations().length > 0;
      const baseOffset = animating ? translateYOf(sheet) : 0;
      if (animating) {
        stopRunning();
        paint(baseOffset, height);
      }
      gesture = {
        startX: touch.clientX,
        startY: touch.clientY,
        baseOffset,
        height,
        samples: [{ y: touch.clientY, time: event.timeStamp }],
        dragging: baseOffset > 0,
      };
    },
    { passive: true },
  );

  sheet.addEventListener(
    "touchmove",
    (event) => {
      const touch = event.touches[0];
      if (gesture === null || touch === undefined) return;
      const deltaY = touch.clientY - gesture.startY;
      if (!gesture.dragging) {
        const deltaX = touch.clientX - gesture.startX;
        if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < AXIS_LOCK_PX) return;
        if (deltaY <= 0 || Math.abs(deltaX) > deltaY) {
          gesture = null;
          return;
        }
        gesture.dragging = true;
      }
      event.preventDefault();
      gesture.samples = [
        ...gesture.samples.filter((sample) => event.timeStamp - sample.time <= VELOCITY_WINDOW_MS),
        { y: touch.clientY, time: event.timeStamp },
      ];
      const lockOffset = gesture.baseOffset > 0 ? 0 : AXIS_LOCK_PX;
      paint(Math.max(0, gesture.baseOffset + deltaY - lockOffset), gesture.height);
    },
    { passive: false },
  );

  const release = (releaseOptions: { readonly cancelled: boolean; readonly at: number }): void => {
    const finished = gesture;
    gesture = null;
    if (finished === null || !finished.dragging) return;
    const offset = translateYOf(sheet);
    const velocity = releaseVelocity({ samples: finished.samples, releasedAt: releaseOptions.at });
    const close =
      !releaseOptions.cancelled &&
      velocity > -REVERSE_VELOCITY &&
      (offset > finished.height * DISMISS_FRACTION ||
        (offset > FLICK_MIN_PX && velocity > DISMISS_VELOCITY));
    settle({ offset, height: finished.height, close });
  };

  sheet.addEventListener("touchend", (event) => release({ cancelled: false, at: event.timeStamp }));
  sheet.addEventListener("touchcancel", (event) =>
    release({ cancelled: true, at: event.timeStamp }),
  );

  return {
    dismiss: () => {
      gesture = null;
      settle({ offset: translateYOf(sheet), height: sheet.clientHeight, close: true });
    },
  };
};
