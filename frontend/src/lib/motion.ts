/** Animations that CSS cannot do: those on the map and on the time slider. */

/** True when the system asks for less motion: things then change without travelling. */
export function prefersStillness(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

/**
 * Calls `draw` on every frame with a share that eases from 0 to 1. Returns a way to stop.
 * The clock starts with the first frame, so work done just before does not eat the start.
 */
export function animate(durationMs: number, draw: (share: number) => void): () => void {
  if (prefersStillness()) {
    draw(1);
    return () => {};
  }
  let start: number | undefined;
  let frame = requestAnimationFrame(function step(now) {
    start ??= now;
    const t = Math.min(1, (now - start) / durationMs);
    draw(easeInOut(t));
    if (t < 1) frame = requestAnimationFrame(step);
  });
  return () => cancelAnimationFrame(frame);
}
