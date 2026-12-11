import type { GpuPreviewPhase, GpuPreviewPhaseObserver } from './gpu-preview-types';

/** Diagnostic callbacks cannot change the render or failure path. */
export function beginGpuPreviewPhase(
  observe: GpuPreviewPhaseObserver | undefined,
  phase: GpuPreviewPhase
) {
  try {
    const finish = observe?.(phase);
    if (!finish) return;
    return (outcome: 'completed' | 'failed') => {
      try {
        finish(outcome);
      } catch {
        // Keep the frame outcome independent of the diagnostic receiver.
      }
    };
  } catch {
    return undefined;
  }
}

type Reservation = { release(): void };
type Resources = {
  query: GPUQuerySet;
  resolve: GPUBuffer;
  read: GPUBuffer;
  reservation: Reservation;
};

type TimingPurpose = 'quality' | 'diagnostic';
type Readback = { purpose: TimingPurpose; unmapPending(): boolean };

const TIMESTAMP_BYTES = 16;

/** Keeps one advisory timestamp readback per execution slot, independent of pixel publication. */
export function createGpuPreviewTiming(device: GPUDevice, reserve: (bytes: number) => Reservation) {
  let resources: Resources | undefined;
  let busy: Readback | undefined;
  let disabled: TimingPurpose | undefined;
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
      return undefined;
    }
  };

  const cancelDiagnosticReadback = () => {
    if (busy?.purpose !== 'diagnostic') return false;
    try {
      if (!busy.unmapPending()) return false;
      busy = undefined;
      return true;
    } catch {
      return false;
    }
  };

  return {
    begin(
      signal: AbortSignal,
      observe: (gpuMs: number | undefined) => void,
      purpose: TimingPurpose = 'quality'
    ) {
      if (disposed || signal.aborted) return;
      if (busy && (purpose !== 'quality' || busy.purpose !== 'diagnostic')) return;
      const notify = (gpuMs: number | undefined) => {
        if (disposed || signal.aborted) return;
        try {
          observe(gpuMs);
        } catch {
          // A measurement consumer cannot refuse a completed frame.
        }
      };
      const isDisabled = () => disabled === 'quality' || disabled === purpose;
      if (isDisabled()) {
        notify(undefined);
        return;
      }
      if (busy && !cancelDiagnosticReadback()) {
        notify(undefined);
        return;
      }
      const current = acquire();
      if (!current) {
        disabled = purpose;
        notify(undefined);
        return;
      }
      let submitted = false;
      let canceled = false;
      const token = (busy = {
        purpose,
        unmapPending() {
          if (!submitted) return false;
          current.read.unmap();
          return true;
        },
      });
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
              if (disposed || canceled || signal.aborted || busy !== token) return;
              const values = new BigUint64Array(current.read.getMappedRange());
              const delta = values[1]! - values[0]!;
              notify(delta >= 0n ? Number(delta) / 1e6 : undefined);
            } catch {
              if (busy === token && !disposed) {
                disabled = purpose;
                if (!canceled) notify(undefined);
              }
            } finally {
              if (busy === token) {
                try {
                  if (mapped && !disposed) current.read.unmap();
                } catch {
                  disabled = purpose;
                } finally {
                  busy = undefined;
                  if (isDisabled()) release();
                }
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
    cancelDiagnosticReadback,
    dispose() {
      disposed = true;
      release();
    },
  };
}

export type GpuPreviewTimingSample = NonNullable<
  ReturnType<ReturnType<typeof createGpuPreviewTiming>['begin']>
>;
