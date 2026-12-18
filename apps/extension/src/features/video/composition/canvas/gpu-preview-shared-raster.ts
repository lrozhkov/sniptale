type Reservation = { release(): void };

type Entry = {
  source: HTMLCanvasElement;
  texture: GPUTexture;
  reservation: Reservation;
  bytes: number;
  readers: number;
  retired: boolean;
  ready: Promise<boolean>;
};

const MAX_BYTES = 32 * 1024 * 1024;
const MAX_RASTERS = 4;
// COPY_DST | TEXTURE_BINDING | RENDER_ATTACHMENT, required for external image copies.
const TEXTURE_USAGE = 0x02 | 0x04 | 0x10;

/** Retains immutable Canvas uploads across slots on one device. Each reader holds a GPU fence. */
export function createGpuPreviewSharedRasterStore(
  device: GPUDevice,
  reserve: (bytes: number) => Reservation
) {
  const entries = new Map<object, Entry>();
  let allocated = 0;
  const destroy = (entry: Entry) => {
    entry.texture.destroy();
    entry.reservation.release();
    allocated -= entry.bytes;
  };
  const retire = (revision: object, entry: Entry) => {
    if (entry.retired) return;
    entries.delete(revision);
    entry.retired = true;
    if (!entry.readers) destroy(entry);
  };
  const lease = (entry: Entry, finish?: (valid: boolean) => void) => {
    entry.readers++;
    let released = false;
    return {
      texture: entry.texture,
      ready: entry.ready,
      finish,
      release() {
        if (released) return;
        released = true;
        entry.readers--;
        if (entry.retired && !entry.readers) destroy(entry);
      },
    };
  };
  return {
    borrow(
      source: HTMLCanvasElement,
      revision: object,
      onTransfer?: (kind: 'upload' | 'texture', bytes: number) => void
    ) {
      const previous = entries.get(revision);
      if (previous) {
        if (
          previous.source !== source ||
          previous.texture.width !== source.width ||
          previous.texture.height !== source.height
        )
          return;
        entries.delete(revision);
        entries.set(revision, previous);
        return lease(previous);
      }
      const { width, height } = source;
      const bytes = width * height * 4;
      if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > MAX_BYTES) return;
      while (allocated + bytes > MAX_BYTES || entries.size >= MAX_RASTERS) {
        const idle = [...entries].find(([, entry]) => !entry.readers);
        if (!idle) return;
        retire(...idle);
      }
      let reservation: Reservation;
      try {
        reservation = reserve(bytes);
      } catch {
        return;
      }
      let texture: GPUTexture | undefined;
      try {
        texture = device.createTexture({
          size: [width, height],
          format: 'rgba8unorm',
          usage: TEXTURE_USAGE,
        });
        onTransfer?.('texture', bytes);
        device.queue.copyExternalImageToTexture({ source }, { texture, premultipliedAlpha: true }, [
          width,
          height,
        ]);
        onTransfer?.('upload', bytes);
        const validation = Promise.withResolvers<boolean>();
        const entry: Entry = {
          source,
          texture,
          reservation,
          bytes,
          readers: 0,
          retired: false,
          ready: validation.promise,
        };
        entries.set(revision, entry);
        allocated += bytes;
        let finished = false;
        return lease(entry, (valid) => {
          if (finished) return;
          finished = true;
          if (!valid) retire(revision, entry);
          validation.resolve(valid);
        });
      } catch (error) {
        texture?.destroy();
        reservation.release();
        throw error;
      }
    },
    clear() {
      for (const [revision, entry] of entries) retire(revision, entry);
    },
  };
}
