type MenuPlacement = "below" | "above";

export const menuPlacementOf = (input: {
  readonly anchor: { readonly top: number; readonly bottom: number };
  readonly boundary: { readonly top: number; readonly bottom: number };
  readonly menuHeight: number;
}): MenuPlacement => {
  const roomBelow = input.boundary.bottom - input.anchor.bottom;
  const roomAbove = input.anchor.top - input.boundary.top;
  if (input.menuHeight <= roomBelow) return "below";
  return roomAbove > roomBelow ? "above" : "below";
};

const clipsVertically = (element: Element): boolean =>
  getComputedStyle(element).overflowY !== "visible";

const boundaryOf = (anchor: Element): { readonly top: number; readonly bottom: number } => {
  const viewport = { top: 0, bottom: globalThis.innerHeight };
  for (let ancestor = anchor.parentElement; ancestor !== null; ancestor = ancestor.parentElement) {
    if (!clipsVertically(ancestor)) continue;
    const rect = ancestor.getBoundingClientRect();
    return {
      top: Math.max(rect.top, viewport.top),
      bottom: Math.min(rect.bottom, viewport.bottom),
    };
  }
  return viewport;
};

export const placeMenu = (popup: HTMLElement): void => {
  queueMicrotask(() => {
    const anchor = popup.parentElement;
    if (anchor === null || !popup.isConnected) return;
    popup.dataset["placement"] = menuPlacementOf({
      anchor: anchor.getBoundingClientRect(),
      boundary: boundaryOf(anchor),
      menuHeight: popup.getBoundingClientRect().height,
    });
  });
};
