export const cx = (...values: ReadonlyArray<string | false | null | undefined>): string =>
  values.filter(Boolean).join(" ");
