export type ParsedRange =
  | { readonly kind: "full" }
  | { readonly kind: "partial"; readonly start: number; readonly end: number }
  | { readonly kind: "unsatisfiable" };

export const parseRange = (header: string | undefined, size: number): ParsedRange => {
  if (header === undefined || header.trim().length === 0) return { kind: "full" };
  if (size <= 0) return { kind: "unsatisfiable" };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (match === null) return { kind: "unsatisfiable" };
  const startText = match[1] ?? "";
  const endText = match[2] ?? "";
  if (startText.length === 0 && endText.length === 0) return { kind: "unsatisfiable" };

  if (startText.length === 0) {
    const suffix = Number.parseInt(endText, 10);
    if (!Number.isInteger(suffix) || suffix <= 0) return { kind: "unsatisfiable" };
    return { kind: "partial", start: Math.max(0, size - suffix), end: size - 1 };
  }

  const start = Number.parseInt(startText, 10);
  if (!Number.isInteger(start) || start < 0 || start >= size) return { kind: "unsatisfiable" };
  const end = endText.length === 0 ? size - 1 : Number.parseInt(endText, 10);
  if (!Number.isInteger(end) || end < start) return { kind: "unsatisfiable" };
  return { kind: "partial", start, end: Math.min(end, size - 1) };
};
