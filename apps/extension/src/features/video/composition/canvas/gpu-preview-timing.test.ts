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

it('skips mapAsync and releases the slot when submitted after abort or disposal', () => {
  const f = fixture();
  const first = f.timing.begin(f.signal.signal, f.sample)!;
  first.start(f.encode);
  first.finish(f.encode);
  f.signal.abort();
  first.submitted();
  expect(f.read.mapAsync).not.toHaveBeenCalled();
  expect(f.sample).not.toHaveBeenCalled();

  const nextSignal = new AbortController();
  const second = f.timing.begin(nextSignal.signal, f.sample)!;
  expect(second).toBeDefined();
  second.start(f.encode);
  second.finish(f.encode);
  f.timing.dispose();
  second.submitted();
  expect(f.read.mapAsync).not.toHaveBeenCalled();
  expect(f.sample).not.toHaveBeenCalled();
  expect(f.reservation.release).toHaveBeenCalledOnce();
});

it('notifies quality callers once with undefined during pending readback without altering diagnostics', async () => {
  const f = fixture();
  const first = f.timing.begin(f.signal.signal, f.sample, 'quality')!;
  expect(first).toBeDefined();
  first.start(f.encode);
  first.finish(f.encode);
  first.submitted();

  const busyQuality = vi.fn();
  expect(f.timing.begin(f.signal.signal, busyQuality, 'quality')).toBeUndefined();
  expect(busyQuality).toHaveBeenCalledTimes(1);
  expect(busyQuality).toHaveBeenCalledWith(undefined);

  const busyDiagnostic = vi.fn();
  expect(f.timing.begin(f.signal.signal, busyDiagnostic, 'diagnostic')).toBeUndefined();
  expect(busyDiagnostic).not.toHaveBeenCalled();

  const aborted = new AbortController();
  aborted.abort();
  const abortedQuality = vi.fn();
  expect(f.timing.begin(aborted.signal, abortedQuality, 'quality')).toBeUndefined();
  expect(abortedQuality).not.toHaveBeenCalled();

  await f.settle();
  expect(f.sample).toHaveBeenCalledTimes(1);
  expect(f.sample).toHaveBeenCalledWith(7.5);
  expect(busyQuality).toHaveBeenCalledTimes(1);
  expect(f.read.unmap).toHaveBeenCalledOnce();

  const next = f.timing.begin(f.signal.signal, vi.fn(), 'quality');
  expect(next).toBeDefined();
  next?.cancel();
  f.timing.dispose();
});

it('reports pending quality readback only while a quality mapAsync is genuinely in flight', async () => {
  const f = fixture();
  expect(f.timing.hasPendingQualityReadback()).toBe(false);

  // Reserved and encoded quality query waiting for barriers is not yet mapped.
  const encoded = f.timing.begin(f.signal.signal, f.sample, 'quality')!;
  encoded.start(f.encode);
  encoded.finish(f.encode);
  expect(f.timing.hasPendingQualityReadback()).toBe(false);
  encoded.cancel();
  expect(f.timing.hasPendingQualityReadback()).toBe(false);

  // Aborted before submitted never starts mapAsync.
  const abortedSignal = new AbortController();
  const abortedSample = f.timing.begin(abortedSignal.signal, vi.fn(), 'quality')!;
  abortedSample.start(f.encode);
  abortedSample.finish(f.encode);
  abortedSignal.abort();
  abortedSample.submitted();
  expect(f.timing.hasPendingQualityReadback()).toBe(false);

  // Diagnostic mapAsync in flight must not count as a pending quality readback.
  const diagnosticMap = Promise.withResolvers<void>();
  f.read.mapAsync.mockReturnValueOnce(diagnosticMap.promise);
  f.read.unmap.mockImplementationOnce(() => {
    diagnosticMap.reject(new DOMException('Unmapped', 'AbortError'));
  });
  const diagnostic = f.timing.begin(f.signal.signal, vi.fn(), 'diagnostic')!;
  diagnostic.start(f.encode);
  diagnostic.finish(f.encode);
  diagnostic.submitted();
  expect(f.timing.hasPendingQualityReadback()).toBe(false);
  expect(f.timing.cancelDiagnosticReadback()).toBe(true);
  await diagnosticMap.promise.catch(() => {});
  expect(f.timing.hasPendingQualityReadback()).toBe(false);

  // Quality mapAsync in flight counts until it settles.
  const qualityMap = Promise.withResolvers<void>();
  f.read.mapAsync.mockReturnValueOnce(qualityMap.promise);
  const quality = f.timing.begin(f.signal.signal, f.sample, 'quality')!;
  quality.start(f.encode);
  quality.finish(f.encode);
  expect(f.timing.hasPendingQualityReadback()).toBe(false);
  quality.submitted();
  expect(f.timing.hasPendingQualityReadback()).toBe(true);
  qualityMap.resolve();
  await qualityMap.promise;
  await Promise.resolve();
  await Promise.resolve();
  expect(f.timing.hasPendingQualityReadback()).toBe(false);
  expect(f.sample).toHaveBeenCalledExactlyOnceWith(7.5);

  // Disposal clears pending quality readback status.
  const disposedMap = Promise.withResolvers<void>();
  f.read.mapAsync.mockReturnValueOnce(disposedMap.promise);
  const trailing = f.timing.begin(f.signal.signal, vi.fn(), 'quality')!;
  trailing.start(f.encode);
  trailing.finish(f.encode);
  trailing.submitted();
  expect(f.timing.hasPendingQualityReadback()).toBe(true);
  f.timing.dispose();
  expect(f.timing.hasPendingQualityReadback()).toBe(false);
  disposedMap.resolve();
});

it('shares one relative device anchor when opt-in recording is enabled and omits timing when disabled', async () => {
  const createSlotDeviceMocks = (
    device: { createQuerySet: ReturnType<typeof vi.fn>; createBuffer: ReturnType<typeof vi.fn> },
    words: BigUint64Array
  ) => {
    const map = Promise.withResolvers<void>();
    const query = { destroy: vi.fn() };
    const resolve = { destroy: vi.fn() };
    const read = {
      destroy: vi.fn(),
      mapAsync: vi.fn(() => map.promise),
      getMappedRange: vi.fn(() => words.buffer),
      unmap: vi.fn(),
    };
    device.createQuerySet.mockReturnValueOnce(query);
    device.createBuffer.mockReturnValueOnce(resolve).mockReturnValueOnce(read);
    const encoder = {
      beginComputePass: vi.fn(() => ({ end: vi.fn() })),
      resolveQuerySet: vi.fn(),
      copyBufferToBuffer: vi.fn(),
    };
    return {
      map,
      query,
      resolve,
      read,
      encoder,
      encode: encoder as unknown as GPUCommandEncoder,
      settle: async () => {
        map.resolve();
        await map.promise;
        await Promise.resolve();
        await Promise.resolve();
      },
    };
  };

  const sharedDevice = {
    createQuerySet: vi.fn(),
    createBuffer: vi.fn(),
  };
  const reserve = vi.fn(() => ({ release: vi.fn() }));
  const slot0 = createGpuPreviewTiming(sharedDevice as unknown as GPUDevice, reserve);
  const slot1 = createGpuPreviewTiming(sharedDevice as unknown as GPUDevice, reserve);

  const slot0Words = new BigUint64Array([9_000_000_000n, 9_004_000_000n]);
  const s0 = createSlotDeviceMocks(sharedDevice, slot0Words);
  const disabledObserve = vi.fn();
  const disabledSample = slot0.begin(
    new AbortController().signal,
    disabledObserve,
    'quality',
    false
  )!;
  disabledSample.start(s0.encode);
  disabledSample.finish(s0.encode);
  disabledSample.submitted();
  await s0.settle();
  // Opt-in disabled: strictly 1 argument and must not set the device anchor.
  expect(disabledObserve).toHaveBeenCalledExactlyOnceWith(4);

  // Slot 1 settles first with opt-in recording enabled and establishes the shared device origin.
  const slot1Words = new BigUint64Array([9_020_000_000n, 9_026_000_000n]);
  const s1 = createSlotDeviceMocks(sharedDevice, slot1Words);
  const slot1Observe = vi.fn();
  const slot1Sample = slot1.begin(new AbortController().signal, slot1Observe, 'diagnostic', true)!;
  slot1Sample.start(s1.encode);
  slot1Sample.finish(s1.encode);
  slot1Sample.submitted();
  await s1.settle();
  expect(slot1Observe).toHaveBeenCalledExactlyOnceWith(6, { startMs: 0, endMs: 6 });

  // Slot 0 then observes an earlier GPU interval relative to the same device origin (signed values).
  slot0Words[0] = 9_010_000_000n;
  slot0Words[1] = 9_017_500_000n;
  const s0SecondMap = Promise.withResolvers<void>();
  s0.read.mapAsync.mockReturnValueOnce(s0SecondMap.promise);
  const slot0Observe = vi.fn();
  const slot0Sample = slot0.begin(new AbortController().signal, slot0Observe, 'quality', true)!;
  slot0Sample.start(s0.encode);
  slot0Sample.finish(s0.encode);
  slot0Sample.submitted();
  s0SecondMap.resolve();
  await s0SecondMap.promise;
  await Promise.resolve();
  await Promise.resolve();
  expect(slot0Observe).toHaveBeenCalledExactlyOnceWith(7.5, { startMs: -10, endMs: -2.5 });

  // No extra GPU timing queries or buffers were created.
  expect(sharedDevice.createQuerySet).toHaveBeenCalledTimes(2);
  expect(s0.encoder.resolveQuerySet).toHaveBeenCalledTimes(2);
  expect(s1.encoder.resolveQuerySet).toHaveBeenCalledTimes(1);

  // A distinct GPUDevice establishes its own independent relative origin.
  const otherDevice = {
    createQuerySet: vi.fn(),
    createBuffer: vi.fn(),
  };
  const otherTiming = createGpuPreviewTiming(otherDevice as unknown as GPUDevice, reserve);
  const otherWords = new BigUint64Array([50_000_000n, 53_000_000n]);
  const other = createSlotDeviceMocks(otherDevice, otherWords);
  const otherObserve = vi.fn();
  const otherSample = otherTiming.begin(
    new AbortController().signal,
    otherObserve,
    'quality',
    true
  )!;
  otherSample.start(other.encode);
  otherSample.finish(other.encode);
  otherSample.submitted();
  await other.settle();
  expect(otherObserve).toHaveBeenCalledExactlyOnceWith(3, { startMs: 0, endMs: 3 });

  slot0.dispose();
  slot1.dispose();
  otherTiming.dispose();
});

it('omits timing spans on pending busy, aborted, or failed readbacks when opt-in recording is enabled', async () => {
  const f = fixture();
  const firstObserve = vi.fn();
  const first = f.timing.begin(f.signal.signal, firstObserve, 'quality', true)!;
  first.start(f.encode);
  first.finish(f.encode);
  first.submitted();

  // Busy quality caller receives undefined with strictly 1 argument (no false timing span).
  const busyObserve = vi.fn();
  expect(f.timing.begin(f.signal.signal, busyObserve, 'quality', true)).toBeUndefined();
  expect(busyObserve).toHaveBeenCalledExactlyOnceWith(undefined);

  // Aborted readback neither reports nor pollutes the device origin.
  f.signal.abort();
  await f.settle();
  expect(firstObserve).not.toHaveBeenCalled();

  // Mapping refusal reports undefined with strictly 1 argument and disables subsequent samples cleanly.
  const failedMap = Promise.withResolvers<void>();
  f.read.mapAsync.mockReturnValueOnce(failedMap.promise);
  const failedObserve = vi.fn();
  const nextSignal = new AbortController();
  const failing = f.timing.begin(nextSignal.signal, failedObserve, 'quality', true)!;
  failing.start(f.encode);
  failing.finish(f.encode);
  failing.submitted();
  failedMap.reject(new Error('map refused'));
  await failedMap.promise.catch(() => {});
  await Promise.resolve();
  await Promise.resolve();
  expect(failedObserve).toHaveBeenCalledExactlyOnceWith(undefined);

  const disabledObserve = vi.fn();
  expect(f.timing.begin(nextSignal.signal, disabledObserve, 'quality', true)).toBeUndefined();
  expect(disabledObserve).toHaveBeenCalledExactlyOnceWith(undefined);
  f.timing.dispose();
});
