/** Works out the pixel mix away from the page's own thread. */

import { mixPixels } from "./heatmap";

onmessage = ({ data }: MessageEvent<Parameters<typeof mixPixels>[0]>) => {
  const mix = mixPixels(data);
  const { pixels, fade, starts, neighbors, weights } = mix;
  const transfer = [pixels, fade, starts, neighbors, weights].map((list) => list.buffer);
  postMessage(mix, { transfer });
};
