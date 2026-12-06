import { expect, it, vi } from 'vitest';
import { createGpuPreviewTiming } from './gpu-preview-timing';

function fixture() {
  const map = Promise.withResolvers<void>();
  const words = new BigUint64Array([1_000_000n, 8_500_000n]);
  const query = { destroy: vi.fn() };
  const resolve = { destroy: vi.fn() };
  const read = {
    destroy: vi.fn(),
    mapAsync: vi.fn(() => map.promise),
    getMappedRange: vi.fn(() => words.buffer),
    unmap: vi.fn(),
  };
  const device = {
    createQuerySet: vi.fn(() => query),
    createBuffer: vi.fn().mockReturnValueOnce(resolve).mockReturnValueOnce(read),
  };
  const encoder = {
    beginComputePass: vi.fn(() => ({ end: vi.fn() })),
    resolveQuerySet: vi.fn(),
    copyBufferToBuffer: vi.fn(),
  };
  const reservation = { release: vi.fn() };
  const reserve = vi.fn(() => reservation);
  const timing = createGpuPreviewTiming(device as unknown as GPUDevice, reserve);
  const signal = new AbortController();
  const sample = vi.fn();
  const encode = encoder as unknown as GPUCommandEncoder;
  const settle = async () => {
    map.resolve();
    await map.promise;
    await Promise.resolve();
    await Promise.resolve();
  };
  return {
    timing,
    map,
    query,
    resolve,
    read,
    device,
    encoder,
    reserve,
    reservation,
    signal,
    sample,
    encode,
    settle,
  };
}

it('encodes one bounded sample and does not block later work while its readback is pending', async () => {
  const f = fixture();
  const sample = f.timing.begin(f.signal.signal, f.sample)!;
  expect(sample).toBeDefined();
  sample.start(f.encode);
  sample.finish(f.encode);
  sample.submitted();

  expect(f.encoder.beginComputePass).toHaveBeenCalledTimes(2);
  expect(f.encoder.resolveQuerySet).toHaveBeenCalledWith(f.query, 0, 2, f.resolve, 0);
  expect(f.encoder.copyBufferToBuffer).toHaveBeenCalledWith(f.resolve, 0, f.read, 0, 16);
  expect(f.sample).not.toHaveBeenCalled();
  expect(f.timing.begin(f.signal.signal, vi.fn())).toBeUndefined();
  await f.settle();
  expect(f.sample).toHaveBeenCalledWith(7.5);
  expect(f.read.unmap).toHaveBeenCalledOnce();
  const next = f.timing.begin(f.signal.signal, vi.fn())!;
  expect(next).toBeDefined();
  next.cancel();
  f.timing.dispose();
  expect(f.device.createQuerySet).toHaveBeenCalledOnce();
  expect(f.query.destroy).toHaveBeenCalledOnce();
  expect(f.resolve.destroy).toHaveBeenCalledOnce();
  expect(f.read.destroy).toHaveBeenCalledOnce();
  expect(f.reservation.release).toHaveBeenCalledOnce();
});

it('does not report an aborted or canceled sample even after the readback completes', async () => {
  const f = fixture();
  const sample = f.timing.begin(f.signal.signal, f.sample)!;
  sample.start(f.encode);
  sample.finish(f.encode);
  sample.submitted();
  f.signal.abort();
  sample.cancel();
  await f.settle();
  expect(f.sample).not.toHaveBeenCalled();
  f.timing.dispose();
});

it('fails soft after a readback refusal and releases the bounded resources', async () => {
  const f = fixture();
  const sample = f.timing.begin(f.signal.signal, f.sample)!;
  sample.start(f.encode);
  sample.finish(f.encode);
  sample.submitted();
  f.map.reject(new Error('mapping refused'));
  await f.map.promise.catch(() => {});
  await Promise.resolve();
  await Promise.resolve();
  expect(f.sample).toHaveBeenCalledWith(undefined);
  const next = vi.fn();
  expect(f.timing.begin(f.signal.signal, next)).toBeUndefined();
  expect(next).toHaveBeenCalledWith(undefined);
  f.timing.dispose();
  expect(f.reservation.release).toHaveBeenCalledOnce();
});

it('does not acquire timestamp resources when their memory reservation is refused', () => {
  const f = fixture();
  f.reserve.mockImplementation(() => {
    throw new Error('budget');
  });
  expect(f.timing.begin(f.signal.signal, f.sample)).toBeUndefined();
  expect(f.sample).toHaveBeenCalledWith(undefined);
  expect(f.device.createQuerySet).not.toHaveBeenCalled();
  f.timing.dispose();
});

it('cancels an unsubmitted sample and suppresses a pending receipt at disposal', async () => {
  const f = fixture();
  const first = f.timing.begin(f.signal.signal, f.sample)!;
  first.cancel();
  expect(f.sample).not.toHaveBeenCalled();
  const next = f.timing.begin(f.signal.signal, f.sample)!;
  next.start(f.encode);
  next.finish(f.encode);
  next.submitted();
  f.timing.dispose();
  await f.settle();
  expect(f.sample).not.toHaveBeenCalled();
  expect(f.reservation.release).toHaveBeenCalledOnce();
});
