/** Index of the last value that is <= target; `values` must be ascending. */
export function lastAtOrBelow(values: number[], target: number): number {
  let low = 0;
  let high = values.length - 1;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (values[middle]! <= target) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Reads `ys` at `x`, linearly between the points of `xs`. */
export function interpolate(xs: number[], ys: number[], x: number): number {
  const i = Math.min(lastAtOrBelow(xs, x), xs.length - 2);
  const span = xs[i + 1]! - xs[i]!;
  const share = span > 0 ? Math.min(1, Math.max(0, (x - xs[i]!) / span)) : 0;
  return ys[i]! + (ys[i + 1]! - ys[i]!) * share;
}
