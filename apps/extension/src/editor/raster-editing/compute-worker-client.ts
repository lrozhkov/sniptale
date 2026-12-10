import { createRasterComputeClient } from './compute';

export function createRasterComputeWorkerClient() {
  return createRasterComputeClient({
    createWorker: () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }),
  });
}
