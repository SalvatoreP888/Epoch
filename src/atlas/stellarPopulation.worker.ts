import { buildStellarField } from "./StellarPopulations";

self.onmessage = (event: MessageEvent<number>) => {
  const field = buildStellarField(event.data);
  self.postMessage(field, { transfer: [field.stars.buffer] });
};
