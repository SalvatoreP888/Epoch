import { buildDisk } from "./StellarPopulations";

self.onmessage = (event: MessageEvent<number>) => {
  const field = buildDisk(event.data);
  const buffers: Transferable[] = [field.population.buffer];
  for (const layer of field.slices) {
    buffers.push(layer.stars.buffer);
    if (layer.image instanceof ImageBitmap) buffers.push(layer.image);
  }
  self.postMessage(field, { transfer: buffers });
};
