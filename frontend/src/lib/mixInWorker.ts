import type { HeatmapData } from "../api/types";
import { mixPixels, type PixelMix } from "./heatmap";

/**
 * On a long trip the mix takes a fifth of a second on a fast laptop. In a worker that
 * passes unnoticed; on the page's own thread the routes would stop drawing meanwhile.
 */
export function mixInWorker({ points, bounds, cell_deg }: HeatmapData): Promise<PixelMix> {
  const input = { points, bounds, cell_deg };
  return new Promise((resolve) => {
    const worker = new Worker(new URL("./heatmapWorker.ts", import.meta.url), { type: "module" });
    const finish = (mix: PixelMix) => {
      worker.terminate();
      resolve(mix);
    };
    worker.onmessage = ({ data }: MessageEvent<PixelMix>) => finish(data);
    worker.onerror = () => finish(mixPixels(input)); // no workers here: do it on the spot
    worker.postMessage(input);
  });
}
