export interface RowMetric {
  readonly key: string;
  readonly top: number;
  readonly height: number;
}

export interface DropTarget {
  readonly key: string;
  readonly side: "before" | "after";
}

export const measureRows = (
  elements: ReadonlyArray<{ readonly key: string; readonly element: HTMLElement | undefined }>,
): ReadonlyArray<RowMetric> =>
  elements.flatMap((entry) =>
    entry.element === undefined
      ? []
      : [{ key: entry.key, top: entry.element.offsetTop, height: entry.element.offsetHeight }],
  );

export const previewOffsets = (input: {
  readonly metrics: ReadonlyArray<RowMetric>;
  readonly dragging: ReadonlySet<string>;
  readonly target: DropTarget | null;
}): ReadonlyMap<string, number> => {
  const first = input.metrics[0];
  const second = input.metrics[1];
  if (input.target === null || first === undefined || input.dragging.size === 0) return new Map();
  const gap = second === undefined ? 0 : Math.max(0, second.top - first.top - first.height);
  const moving = input.metrics.filter((row) => input.dragging.has(row.key));
  const resting = input.metrics.filter((row) => !input.dragging.has(row.key));
  const anchor = resting.findIndex((row) => row.key === input.target?.key);
  if (anchor < 0) return new Map();
  const slot = input.target.side === "before" ? anchor : anchor + 1;
  const order = [...resting.slice(0, slot), ...moving, ...resting.slice(slot)];
  const offsets = new Map<string, number>();
  let cursor = first.top;
  for (const row of order) {
    if (cursor !== row.top) offsets.set(row.key, cursor - row.top);
    cursor += row.height + gap;
  }
  return offsets;
};
