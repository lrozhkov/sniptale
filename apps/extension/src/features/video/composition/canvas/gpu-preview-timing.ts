type Reservation = { release(): void };
type Resources = {
  query: GPUQuerySet;
  resolve: GPUBuffer;
  read: GPUBuffer;
  reservation: Reservation;
};

const TIMESTAMP_BYTES = 16;

/** Keeps one advisory timestamp readback per execution slot, independent of pixel publication. */
export function createGpuPreviewTiming(device: GPUDevice, reserve: (bytes: number) => Reservation) {
  let resources: Resources | undefined;
  let busy: object | undefined;
  let disabled = false;
  let disposed = false;

  const release = () => {
    const current = resources;
    resources = undefined;
    if (!current) return;
    current.query.destroy();
    current.resolve.destroy();
    current.read.destroy();
    current.reservation.release();
  };
  const acquire = () => {
    if (resources) return resources;
    let reservation: Reservation | undefined;
    let query: GPUQuerySet | undefined;
    let resolve: GPUBuffer | undefined;
    let read: GPUBuffer | undefined;
    try {
      reservation = reserve(TIMESTAMP_BYTES * 3);
      query = device.createQuerySet({ type: 'timestamp', count: 2 });
      // QUERY_RESOLVE | COPY_SRC, COPY_DST | MAP_READ
      resolve = device.createBuffer({ size: TIMESTAMP_BYTES, usage: 0x204 });
      read = device.createBuffer({ size: TIMESTAMP_BYTES, usage: 0x9 });
      resources = { query, resolve, read, reservation };
      return resources;
    } catch {
      query?.destroy();
      resolve?.destroy();
      read?.destroy();
      reservation?.release();
      disabled = true;
      return undefined;
    }
  };

  return {
    begin(signal: AbortSignal, observe: (gpuMs: number | undefined) => void) {
      if (disposed || signal.aborted || busy) return;
      const notify = (gpuMs: number | undefined) => {
        if (disposed || signal.aborted) return;
        try {
          observe(gpuMs);
        } catch {
          // A measurement consumer cannot refuse a completed frame.
        }
      };
      const current = disabled ? undefined : acquire();
      if (!current) {
        notify(undefined);
        return;
      }
      const token = (busy = {});
      let submitted = false;
      let canceled = false;
      return {
        start(encoder: GPUCommandEncoder) {
          encoder
            .beginComputePass({
              timestampWrites: { querySet: current.query, beginningOfPassWriteIndex: 0 },
            })
            .end();
        },
        finish(encoder: GPUCommandEncoder) {
          encoder
            .beginComputePass({
              timestampWrites: { querySet: current.query, endOfPassWriteIndex: 1 },
            })
            .end();
          encoder.resolveQuerySet(current.query, 0, 2, current.resolve, 0);
          encoder.copyBufferToBuffer(current.resolve, 0, current.read, 0, TIMESTAMP_BYTES);
        },
        submitted() {
          if (submitted || canceled || busy !== token) return;
          submitted = true;
          void (async () => {
            let mapped = false;
            try {
              await current.read.mapAsync(0x1);
              mapped = true;
              if (disposed || canceled || signal.aborted) return;
              const values = new BigUint64Array(current.read.getMappedRange());
              const delta = values[1]! - values[0]!;
              notify(delta >= 0n ? Number(delta) / 1e6 : undefined);
            } catch {
              disabled = true;
              if (!canceled) notify(undefined);
            } finally {
              try {
                if (mapped && !disposed) current.read.unmap();
              } catch {
                disabled = true;
              } finally {
                if (busy === token) busy = undefined;
                if (disabled) release();
              }
            }
          })();
        },
        cancel() {
          canceled = true;
          if (!submitted && busy === token) busy = undefined;
        },
      };
    },
    dispose() {
      disposed = true;
      release();
    },
  };
}

export type GpuPreviewTimingSample = NonNullable<
  ReturnType<ReturnType<typeof createGpuPreviewTiming>['begin']>
>;
