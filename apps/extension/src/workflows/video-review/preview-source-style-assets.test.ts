import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { afterEach, expect, it, vi } from 'vitest';
import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import type { PreviewScene } from './preview-scene';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import {
  assertDecodedStyleBackgroundSize,
  assertValidStyleBackgroundSize,
  collectReviewPreviewAllowedStyleAssets,
  collectReviewPreviewStyleAssetDemands,
  createReviewPreviewStyleAssetCache,
  hasStyleBackgroundAssetReference,
} from './preview-source-style-assets';

function createTrackedResources() {
  let liveBytes = 0;
  let peakBytes = 0;
  const releases: ReturnType<typeof vi.fn>[] = [];
  const resources: RenderResources = {
    canvas: vi.fn(),
    bytes: vi.fn((_role: string, count: number) => {
      liveBytes += count;
      peakBytes = Math.max(peakBytes, liveBytes);
      let released = false;
      const release = vi.fn(() => {
        if (released) return;
        released = true;
        liveBytes -= count;
      });
      releases.push(release);
      return { release };
    }),
  };
  return {
    resources,
    releases,
    get liveBytes() {
      return liveBytes;
    },
    get peakBytes() {
      return peakBytes;
    },
  };
}

function makeBitmap(width: number, height: number) {
  let closed = false;
  const close = vi.fn(() => {
    closed = true;
  });
  return {
    bitmap: { width, height, close } as unknown as ImageBitmap,
    close,
    get closed() {
      return closed;
    },
  };
}

function makePngBlob(width: number, height: number, type = 'image/png'): Blob {
  const bytes = new Uint8Array(33);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13, false);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  view.setUint32(16, width, false);
  view.setUint32(20, height, false);
  bytes[24] = 8;
  bytes[25] = 6;
  return type ? new Blob([bytes], { type }) : new Blob([bytes]);
}

function makeJpegBlob(width: number, height: number): Blob {
  const bytes = new Uint8Array(17);
  const view = new DataView(bytes.buffer);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xc0;
  view.setUint16(4, 11, false);
  bytes[6] = 8;
  view.setUint16(7, height, false);
  view.setUint16(9, width, false);
  bytes[11] = 1;
  bytes[12] = 1;
  bytes[13] = 0x11;
  bytes[14] = 0;
  bytes[15] = 0xff;
  bytes[16] = 0xd9;
  return new Blob([bytes], { type: 'image/jpeg' });
}

function makeWebpVp8lBlob(width: number, height: number): Blob {
  const bytes = new Uint8Array(30);
  const view = new DataView(bytes.buffer);
  bytes.set([0x52, 0x49, 0x46, 0x46], 0);
  view.setUint32(4, 22, true);
  bytes.set([0x57, 0x45, 0x42, 0x50], 8);
  bytes.set([0x56, 0x50, 0x38, 0x4c], 12);
  view.setUint32(16, 10, true);
  bytes[20] = 0x2f;
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  view.setUint32(21, bits >>> 0, true);
  return new Blob([bytes], { type: 'image/webp' });
}

afterEach(() => {
  vi.restoreAllMocks();
});

it('bounds decoded bitmaps and memory across >100 authored assets without dropping legal slots', async () => {
  const tracker = createTrackedResources();
  const liveBitmaps = new Set<ImageBitmap>();
  let peakLiveBitmaps = 0;
  let decodedBackgrounds = 0;
  let decodedHeaders = 0;

  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    maxEntries: 8,
    maxBytes: 1024 * 1024,
    readAsset: async () => makePngBlob(100, 50),
    decodeBackground: async () => {
      decodedBackgrounds++;
      const handle = makeBitmap(100, 50);
      liveBitmaps.add(handle.bitmap);
      peakLiveBitmaps = Math.max(peakLiveBitmaps, liveBitmaps.size);
      const originalClose = handle.bitmap.close;
      handle.bitmap.close = vi.fn(() => {
        liveBitmaps.delete(handle.bitmap);
        originalClose();
      });
      return handle.bitmap;
    },
    loadHeader: async (_url, _signal, options) => {
      decodedHeaders++;
      const handle = makeBitmap(options.backing.width, options.backing.height);
      liveBitmaps.add(handle.bitmap);
      peakLiveBitmaps = Math.max(peakLiveBitmaps, liveBitmaps.size);
      const originalClose = handle.bitmap.close;
      handle.bitmap.close = vi.fn(() => {
        liveBitmaps.delete(handle.bitmap);
        originalClose();
      });
      return handle.bitmap;
    },
  });

  const signal = new AbortController().signal;
  // Step through 120 distinct slots (each with unique background and unique header).
  for (let i = 0; i < 120; i++) {
    const lease = await cache.acquire(
      [
        {
          backgroundAssetId: `asset:bg-${i}`,
          header: {
            key: `hdr-${i}`,
            backing: { width: 100, height: 10 },
            createUrl: () => `data:image/svg+xml,${i}`,
          },
        },
      ],
      signal
    );
    expect(lease.resources.backgrounds.get(`asset:bg-${i}`)).toBeDefined();
    expect(lease.resources.headers.get(`hdr-${i}`)).toBeDefined();
    lease.release();
  }

  expect(decodedBackgrounds).toBe(120);
  expect(decodedHeaders).toBe(120);
  // Peak live bitmaps stays strictly bounded by maxEntries (plus 1 in-flight transition), never 240.
  expect(peakLiveBitmaps).toBeLessThanOrEqual(9);
  expect(cache.snapshot().backgroundEntries + cache.snapshot().headerEntries).toBeLessThanOrEqual(
    8
  );
  expect(cache.snapshot().totalBytes).toBeLessThanOrEqual(1024 * 1024);

  // Revisiting an earlier evicted slot re-decodes cleanly without dropping legal assets.
  const revisit = await cache.acquire([{ backgroundAssetId: 'asset:bg-0', header: null }], signal);
  expect(revisit.resources.backgrounds.get('asset:bg-0')).toBeDefined();
  revisit.release();
  expect(decodedBackgrounds).toBe(121);

  cache.dispose();
  expect(liveBitmaps.size).toBe(0);
  expect(tracker.liveBytes).toBe(0);
  expect(cache.snapshot().totalBytes).toBe(0);
});

it('deduplicates in-flight decodes, accounts for in-flight bytes, and protects concurrent leases', async () => {
  const tracker = createTrackedResources();
  const bgGate = Promise.withResolvers<ImageBitmap>();
  const hdrGate = Promise.withResolvers<ImageBitmap>();
  const readAsset = vi.fn(async () => makePngBlob(32, 16));
  const decodeBackground = vi.fn(() => bgGate.promise);
  const loadHeader = vi.fn(() => hdrGate.promise);

  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    maxEntries: 4,
    readAsset,
    decodeBackground,
    loadHeader,
  });

  const signal = new AbortController().signal;
  const demand = [
    {
      backgroundAssetId: 'asset:shared',
      header: {
        key: 'hdr:shared',
        backing: { width: 100, height: 20 },
        createUrl: () => 'data:image/svg+xml,shared',
      },
    },
  ];

  const first = cache.acquire(demand, signal);
  const second = cache.acquire(demand, signal);
  await vi.waitFor(() => {
    expect(decodeBackground).toHaveBeenCalledTimes(1);
    expect(loadHeader).toHaveBeenCalledTimes(1);
  });

  // In-flight bytes are accounted immediately for both probed background and known header backing.
  const during = cache.snapshot();
  expect(during.inFlightCount).toBe(2);
  expect(during.activeDecodeCount).toBe(2);
  expect(during.inFlightBytes).toBe(32 * 16 * 4 + 100 * 20 * 4);
  expect(during.backgroundSizes).toEqual([{ width: 32, height: 16 }]);
  expect(during.headerSizes).toEqual([{ width: 100, height: 20 }]);
  expect(tracker.liveBytes).toBe(32 * 16 * 4 + 100 * 20 * 4);
  expect(readAsset).toHaveBeenCalledTimes(1);
  expect(loadHeader).toHaveBeenCalledTimes(1);

  const bg = makeBitmap(32, 16);
  const hdr = makeBitmap(100, 20);
  bgGate.resolve(bg.bitmap);
  hdrGate.resolve(hdr.bitmap);

  const [leaseA, leaseB] = await Promise.all([first, second]);
  expect(decodeBackground).toHaveBeenCalledTimes(1);
  expect(leaseA.resources.backgrounds.get('asset:shared')).toBe(bg.bitmap);
  expect(leaseB.resources.backgrounds.get('asset:shared')).toBe(bg.bitmap);
  expect(leaseA.resources.headers.get('hdr:shared')).toBe(hdr.bitmap);
  expect(leaseB.resources.headers.get('hdr:shared')).toBe(hdr.bitmap);

  const after = cache.snapshot();
  expect(after.inFlightCount).toBe(0);
  expect(after.inFlightBytes).toBe(0);
  expect(after.cachedBytes).toBe(32 * 16 * 4 + 100 * 20 * 4);
  expect(after.activeBorrowers).toBe(4);
  expect(tracker.liveBytes).toBe(32 * 16 * 4 + 100 * 20 * 4);

  // Disposing while both leases are active defers closing until both leases release.
  cache.dispose();
  expect(bg.closed).toBe(false);
  expect(hdr.closed).toBe(false);
  expect(tracker.liveBytes).toBe(32 * 16 * 4 + 100 * 20 * 4);

  leaseA.release();
  expect(bg.closed).toBe(false);
  expect(hdr.closed).toBe(false);

  leaseB.release();
  expect(bg.closed).toBe(true);
  expect(hdr.closed).toBe(true);
  expect(tracker.liveBytes).toBe(0);
  expect(cache.snapshot().totalBytes).toBe(0);
});

it('retains both transition endpoint leases simultaneously and trims promptly on release', async () => {
  const tracker = createTrackedResources();
  const bitmaps = new Map<string, ReturnType<typeof makeBitmap>>();
  const blobIds = new WeakMap<Blob, string>();

  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    maxEntries: 1,
    maxBytes: 40 * 40 * 4,
    readAsset: async (id) => {
      const blob = makePngBlob(40, 40);
      blobIds.set(blob, id);
      return blob;
    },
    decodeBackground: async (blob) => {
      const id = blobIds.get(blob)!;
      const handle = makeBitmap(40, 40);
      bitmaps.set(id, handle);
      return handle.bitmap;
    },
  });

  const signal = new AbortController().signal;
  // Transition needs both left and right endpoint backgrounds simultaneously despite maxEntries=1.
  const lease = await cache.acquire(
    [
      { backgroundAssetId: 'asset:left', header: null },
      { backgroundAssetId: 'asset:right', header: null },
    ],
    signal
  );

  expect(bitmaps.get('asset:left')!.closed).toBe(false);
  expect(bitmaps.get('asset:right')!.closed).toBe(false);
  expect(cache.snapshot().activeBorrowers).toBe(2);
  expect(tracker.liveBytes).toBe(2 * 40 * 40 * 4);

  // Releasing the transition lease trims immediately back to maxEntries=1 / maxBytes.
  lease.release();
  expect(bitmaps.get('asset:left')!.closed).toBe(true);
  expect(bitmaps.get('asset:right')!.closed).toBe(false);
  expect(cache.snapshot().backgroundEntries).toBe(1);
  expect(tracker.liveBytes).toBe(40 * 40 * 4);

  cache.dispose();
  expect(bitmaps.get('asset:right')!.closed).toBe(true);
  expect(tracker.liveBytes).toBe(0);
});

it('handles partial and full aborts promptly and closes late decoded bitmaps', async () => {
  const tracker = createTrackedResources();
  const gate1 = Promise.withResolvers<ImageBitmap>();
  const gate2 = Promise.withResolvers<ImageBitmap>();
  let headerSignal1: AbortSignal | undefined;
  let headerSignal2: AbortSignal | undefined;

  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    readAsset: async () => null,
    loadHeader: vi
      .fn()
      .mockImplementationOnce((_url: string, signal: AbortSignal) => {
        headerSignal1 = signal;
        return gate1.promise;
      })
      .mockImplementationOnce((_url: string, signal: AbortSignal) => {
        headerSignal2 = signal;
        return gate2.promise;
      }),
  });

  // Case 1: Two waiters share one in-flight decode; aborting waiter A keeps decode alive for waiter B.
  const abortA = new AbortController();
  const keepB = new AbortController();
  const demand1 = [
    {
      backgroundAssetId: null,
      header: { key: 'h1', backing: { width: 80, height: 10 }, createUrl: () => 'u1' },
    },
  ];
  const reqA = cache.acquire(demand1, abortA.signal);
  const reqB = cache.acquire(demand1, keepB.signal);
  abortA.abort();
  await expect(reqA).rejects.toMatchObject({ name: 'AbortError' });
  expect(headerSignal1?.aborted).toBe(false);
  expect(tracker.liveBytes).toBe(80 * 10 * 4);

  const bmp1 = makeBitmap(80, 10);
  gate1.resolve(bmp1.bitmap);
  const leaseB = await reqB;
  expect(leaseB.resources.headers.get('h1')).toBe(bmp1.bitmap);
  leaseB.release();

  // Case 2: Aborting the only waiter promptly rejects the caller, keeps charge & permit until
  // settlement, closes the stale bitmap, and releases the reservation on settlement.
  const abortOnly = new AbortController();
  const demand2 = [
    {
      backgroundAssetId: null,
      header: { key: 'h2', backing: { width: 100, height: 10 }, createUrl: () => 'u2' },
    },
  ];
  const reqOnly = cache.acquire(demand2, abortOnly.signal);
  expect(tracker.liveBytes).toBe(80 * 10 * 4 + 100 * 10 * 4);
  abortOnly.abort();
  await expect(reqOnly).rejects.toMatchObject({ name: 'AbortError' });
  expect(headerSignal2?.aborted).toBe(true);
  expect(tracker.liveBytes).toBe(80 * 10 * 4 + 100 * 10 * 4);
  expect(cache.snapshot().inFlightCount).toBe(1);
  expect(cache.snapshot().activeDecodeCount).toBe(1);

  const lateBmp = makeBitmap(100, 10);
  gate2.resolve(lateBmp.bitmap);
  await Promise.resolve();
  await Promise.resolve();
  expect(lateBmp.closed).toBe(true);
  expect(tracker.liveBytes).toBe(80 * 10 * 4);
  expect(cache.snapshot().inFlightCount).toBe(0);
  expect(cache.snapshot().activeDecodeCount).toBe(0);

  cache.dispose();
  expect(bmp1.closed).toBe(true);
  expect(tracker.liveBytes).toBe(0);
});

it('releases deferred sibling leases when another demand in the same acquire rejects', async () => {
  const tracker = createTrackedResources();
  const slowHeaderGate = Promise.withResolvers<ImageBitmap>();
  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    readAsset: async (assetId) => (assetId === 'asset:missing' ? null : makePngBlob(40, 40)),
    loadHeader: vi.fn(() => slowHeaderGate.promise),
  });

  const signal = new AbortController().signal;
  const req = cache.acquire(
    [
      {
        backgroundAssetId: 'asset:missing',
        header: { key: 'hdr:slow', backing: { width: 80, height: 10 }, createUrl: () => 'u:slow' },
      },
    ],
    signal
  );

  await expect(req).rejects.toThrow();
  // Resolve the deferred sibling after the batch already rejected; it must not leak a borrower.
  const lateHeader = makeBitmap(80, 10);
  slowHeaderGate.resolve(lateHeader.bitmap);
  await Promise.resolve();
  await Promise.resolve();

  expect(lateHeader.closed).toBe(true);
  expect(cache.snapshot().activeBorrowers).toBe(0);
  expect(cache.snapshot().headerEntries).toBe(0);
  expect(tracker.liveBytes).toBe(0);

  // Also prove a shared sibling (kept alive by waiter B) does not leak waiter A's borrow when A fails.
  const sharedGate = Promise.withResolvers<ImageBitmap>();
  const cache2 = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    readAsset: async (assetId) => (assetId === 'asset:missing' ? null : makePngBlob(40, 40)),
    loadHeader: vi.fn(() => sharedGate.promise),
  });
  const keepB = cache2.acquire(
    [
      {
        backgroundAssetId: null,
        header: { key: 'hdr:shared', backing: { width: 40, height: 10 }, createUrl: () => 'u:sh' },
      },
    ],
    signal
  );
  const failA = cache2.acquire(
    [
      {
        backgroundAssetId: 'asset:missing',
        header: { key: 'hdr:shared', backing: { width: 40, height: 10 }, createUrl: () => 'u:sh' },
      },
    ],
    signal
  );
  await expect(failA).rejects.toThrow();
  const sharedBmp = makeBitmap(40, 10);
  sharedGate.resolve(sharedBmp.bitmap);
  const leaseB = await keepB;
  expect(cache2.snapshot().activeBorrowers).toBe(1);
  leaseB.release();
  expect(cache2.snapshot().activeBorrowers).toBe(0);
  cache.dispose();
  cache2.dispose();
  expect(sharedBmp.closed).toBe(true);
  expect(tracker.liveBytes).toBe(0);
});

it('retires pending in-flight decodes on retainAllowed so obsolete bitmaps never enter scene cache', async () => {
  const tracker = createTrackedResources();
  const bgGate = Promise.withResolvers<ImageBitmap>();
  const decodeBackground = vi.fn(() => bgGate.promise);
  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    readAsset: async () => makePngBlob(50, 50),
    decodeBackground,
  });

  const signal = new AbortController().signal;
  const req = cache.acquire([{ backgroundAssetId: 'asset:obsolete', header: null }], signal);
  await vi.waitFor(() => expect(decodeBackground).toHaveBeenCalledTimes(1));
  expect(cache.snapshot().activeDecodeCount).toBe(1);

  // Scene edits remove asset:obsolete before its decode settles.
  cache.retainAllowed(new Set(), new Set());

  const bmp = makeBitmap(50, 50);
  bgGate.resolve(bmp.bitmap);
  const lease = await req;
  // Existing reader finishes with its lease, but the obsolete bitmap is detached, not retained in cache.
  expect(lease.resources.backgrounds.get('asset:obsolete')).toBe(bmp.bitmap);
  expect(cache.snapshot().backgroundEntries).toBe(0);
  expect(cache.snapshot().cachedBytes).toBe(0);
  expect(cache.snapshot().detachedBorrowedBytes).toBe(50 * 50 * 4);
  expect(cache.snapshot().activeBorrowers).toBe(1);
  expect(bmp.closed).toBe(false);

  lease.release();
  expect(bmp.closed).toBe(true);
  expect(cache.snapshot().activeBorrowers).toBe(0);
  expect(cache.snapshot().totalBytes).toBe(0);
  expect(tracker.liveBytes).toBe(0);
  cache.dispose();
});

it('bounds abandoned decodes, retains charges, and reuses in-flight keys', async () => {
  const tracker = createTrackedResources();
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<ImageBitmap>>>();
  const blobIds = new WeakMap<Blob, string>();
  let activePhysical = 0;
  let peakPhysical = 0;
  const decodedOrder: string[] = [];

  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    maxConcurrentDecodes: 2,
    readAsset: async (assetId) => {
      const blob = makePngBlob(100, 100);
      blobIds.set(blob, assetId);
      return blob;
    },
    decodeBackground: vi.fn((blob) => {
      const id = blobIds.get(blob)!;
      decodedOrder.push(id);
      activePhysical++;
      peakPhysical = Math.max(peakPhysical, activePhysical);
      const gate = Promise.withResolvers<ImageBitmap>();
      gates.set(id, gate);
      return gate.promise.finally(() => {
        activePhysical--;
      });
    }),
  });

  // 12 rapid seeks, each aborting the previous seek while createImageBitmap is still pending.
  for (let i = 0; i < 12; i++) {
    const controller = new AbortController();
    const id = `asset:seek-${i}`;
    const pending = cache.acquire([{ backgroundAssetId: id, header: null }], controller.signal);
    if (i < 2) {
      await vi.waitFor(() => expect(gates.has(id)).toBe(true));
    } else {
      await Promise.resolve();
    }
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  }

  // Only the first 2 seeks ever entered physical createImageBitmap; seeks 2..11 were cancelled in queue.
  expect(peakPhysical).toBe(2);
  expect(decodedOrder).toEqual(['asset:seek-0', 'asset:seek-1']);
  expect(cache.snapshot().activeDecodeCount).toBe(2);
  expect(cache.snapshot().queuedDecodeCount).toBe(0);
  // Both orphaned physical decodes stay charged in RenderResources until actual settlement.
  expect(tracker.liveBytes).toBe(2 * 100 * 100 * 4);
  expect(cache.snapshot().inFlightBytes).toBe(2 * 100 * 100 * 4);

  // Seeking back to asset:seek-0 before it settles reuses the existing in-flight decode (no duplicate).
  const keepController = new AbortController();
  const reuseReq = cache.acquire(
    [{ backgroundAssetId: 'asset:seek-0', header: null }],
    keepController.signal
  );
  // Seeking to a new key queues behind the 2 active permits.
  const queuedReq = cache.acquire(
    [{ backgroundAssetId: 'asset:seek-final', header: null }],
    keepController.signal
  );
  await Promise.resolve();
  expect(decodedOrder).toEqual(['asset:seek-0', 'asset:seek-1']);
  expect(cache.snapshot().queuedDecodeCount).toBe(1);

  // Settle seek-0 (delivered to reuseReq) -> frees 1 permit -> seek-final starts.
  const bmp0 = makeBitmap(100, 100);
  gates.get('asset:seek-0')!.resolve(bmp0.bitmap);
  const lease0 = await reuseReq;
  expect(lease0.resources.backgrounds.get('asset:seek-0')).toBe(bmp0.bitmap);
  expect(bmp0.closed).toBe(false);

  await vi.waitFor(() =>
    expect(decodedOrder).toEqual(['asset:seek-0', 'asset:seek-1', 'asset:seek-final'])
  );
  expect(peakPhysical).toBe(2);

  // Settle orphaned seek-1 -> stale bitmap is closed and its reservation released.
  const stale1 = makeBitmap(100, 100);
  gates.get('asset:seek-1')!.resolve(stale1.bitmap);
  await vi.waitFor(() => expect(stale1.closed).toBe(true));

  // Settle seek-final -> succeeds cleanly.
  const bmpFinal = makeBitmap(100, 100);
  gates.get('asset:seek-final')!.resolve(bmpFinal.bitmap);
  const leaseFinal = await queuedReq;
  expect(leaseFinal.resources.backgrounds.get('asset:seek-final')).toBe(bmpFinal.bitmap);

  lease0.release();
  leaseFinal.release();
  expect(cache.snapshot().activeDecodeCount).toBe(0);
  expect(cache.snapshot().inFlightCount).toBe(0);
  cache.dispose();
  expect(bmp0.closed).toBe(true);
  expect(bmpFinal.closed).toBe(true);
  expect(tracker.liveBytes).toBe(0);
});

it('reserves probed sizes and permits two 40MP endpoints', async () => {
  const tracker = createTrackedResources();
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<ImageBitmap>>>();
  const blobs = new Map<string, Blob>([
    ['asset:left-40mp', makePngBlob(8000, 5000)],
    ['asset:right-40mp', makePngBlob(8000, 5000)],
    ['asset:png', makePngBlob(1920, 1080)],
    ['asset:jpeg', makeJpegBlob(1280, 720)],
    ['asset:webp', makeWebpVp8lBlob(800, 600)],
  ]);

  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    maxBytes: 128 * 1024 * 1024,
    readAsset: async (assetId) => blobs.get(assetId) ?? null,
    decodeBackground: vi.fn((blob) => {
      const key = [...blobs.entries()].find(([, value]) => value === blob)![0];
      const gate = Promise.withResolvers<ImageBitmap>();
      gates.set(key, gate);
      return gate.promise;
    }),
  });

  const signal = new AbortController().signal;
  // Two legal 40MP endpoints (160,000,000 bytes each = 320,000,000 bytes > 128 MiB soft retention).
  const transitionReq = cache.acquire(
    [
      { backgroundAssetId: 'asset:left-40mp', header: null },
      { backgroundAssetId: 'asset:right-40mp', header: null },
    ],
    signal
  );
  await vi.waitFor(() => {
    expect(gates.has('asset:left-40mp')).toBe(true);
    expect(gates.has('asset:right-40mp')).toBe(true);
  });

  // Probed 40MP reservations (160,000,000 bytes each) are charged BEFORE createImageBitmap settles.
  const during = cache.snapshot();
  expect(during.backgroundSizes).toEqual([
    { width: 8000, height: 5000 },
    { width: 8000, height: 5000 },
  ]);
  expect(during.inFlightBytes).toBe(2 * 40_000_000 * 4);
  expect(tracker.liveBytes).toBe(2 * 40_000_000 * 4);

  const left40 = makeBitmap(8000, 5000);
  const right40 = makeBitmap(8000, 5000);
  gates.get('asset:left-40mp')!.resolve(left40.bitmap);
  gates.get('asset:right-40mp')!.resolve(right40.bitmap);
  const transitionLease = await transitionReq;
  expect(left40.closed).toBe(false);
  expect(right40.closed).toBe(false);
  expect(tracker.liveBytes).toBe(2 * 40_000_000 * 4);

  // Releasing the transition lease retires both oversized 40MP bitmaps promptly back under 128 MiB.
  transitionLease.release();
  expect(left40.closed).toBe(true);
  expect(right40.closed).toBe(true);
  expect(cache.snapshot().backgroundEntries).toBe(0);
  expect(tracker.liveBytes).toBe(0);

  // PNG, JPEG, and WebP headers reserve their exact decoded dimensions before createImageBitmap settles.
  for (const [id, width, height] of [
    ['asset:png', 1920, 1080],
    ['asset:jpeg', 1280, 720],
    ['asset:webp', 800, 600],
  ] as const) {
    const req = cache.acquire([{ backgroundAssetId: id, header: null }], signal);
    await vi.waitFor(() => expect(gates.has(id)).toBe(true));
    const snap = cache.snapshot();
    expect(snap.backgroundSizes).toContainEqual({ width, height });
    expect(snap.inFlightBytes).toBe(width * height * 4);
    const bmp = makeBitmap(width, height);
    gates.get(id)!.resolve(bmp.bitmap);
    const lease = await req;
    lease.release();
  }

  cache.dispose();
  expect(tracker.liveBytes).toBe(0);
});

it('rejects unverified or oversized backgrounds before decode and probes typeless files', async () => {
  const tracker = createTrackedResources();
  const gates = new Map<string, ReturnType<typeof Promise.withResolvers<ImageBitmap>>>();
  const blobs = new Map<string, Blob>([
    ['asset:oversized-side', makePngBlob(16_385, 100, '')],
    ['asset:oversized-area', makePngBlob(8000, 5001)],
    ['asset:typeless-png', makePngBlob(1200, 800, '')],
    ['asset:unprobed', new Blob(['opaque-unverified-asset'])],
  ]);
  const decodeBackground = vi.fn((blob: Blob) => {
    const key = [...blobs.entries()].find(([, value]) => value === blob)![0];
    const gate = Promise.withResolvers<ImageBitmap>();
    gates.set(key, gate);
    return gate.promise;
  });

  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    maxConcurrentDecodes: 1,
    readAsset: async (assetId) => blobs.get(assetId) ?? null,
    decodeBackground,
  });

  const signal = new AbortController().signal;
  for (const badId of ['asset:oversized-side', 'asset:oversized-area', 'asset:unprobed']) {
    await expect(
      cache.acquire([{ backgroundAssetId: badId, header: null }], signal)
    ).rejects.toThrow();
  }

  expect(decodeBackground).not.toHaveBeenCalled();
  expect(tracker.liveBytes).toBe(0);
  expect(tracker.peakBytes).toBe(0);
  expect(cache.snapshot().activeDecodeCount).toBe(0);
  expect(cache.snapshot().inFlightCount).toBe(0);

  // Valid stored PNG without a Blob type still probes exact dimensions via magic-byte routing.
  const typelessReq = cache.acquire(
    [{ backgroundAssetId: 'asset:typeless-png', header: null }],
    signal
  );
  await vi.waitFor(() => expect(gates.has('asset:typeless-png')).toBe(true));
  const typelessSnap = cache.snapshot();
  expect(typelessSnap.inFlightBytes).toBe(1200 * 800 * 4);
  expect(typelessSnap.backgroundSizes).toContainEqual({ width: 1200, height: 800 });
  const typelessBmp = makeBitmap(1200, 800);
  gates.get('asset:typeless-png')!.resolve(typelessBmp.bitmap);
  const typelessLease = await typelessReq;
  typelessLease.release();

  cache.dispose();
  expect(tracker.liveBytes).toBe(0);
});

it('accepts EXIF-rotated decoded dimensions and rejects mismatched decoded background sizes', async () => {
  const tracker = createTrackedResources();
  const blobs = new Map<string, Blob>([
    ['asset:exif-rotated', makeJpegBlob(1200, 800)],
    ['asset:mismatch', makePngBlob(1200, 800)],
    ['asset:escaped-oversize', makePngBlob(1200, 800)],
  ]);
  const bitmaps = new Map<string, ReturnType<typeof makeBitmap>>();
  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    readAsset: async (assetId) => blobs.get(assetId) ?? null,
    decodeBackground: async (blob) => {
      const id = [...blobs.entries()].find(([, value]) => value === blob)![0];
      const handle =
        id === 'asset:exif-rotated'
          ? makeBitmap(800, 1200)
          : id === 'asset:mismatch'
            ? makeBitmap(1200, 801)
            : makeBitmap(16_385, 100);
      bitmaps.set(id, handle);
      return handle.bitmap;
    },
  });

  const signal = new AbortController().signal;
  const exifLease = await cache.acquire(
    [{ backgroundAssetId: 'asset:exif-rotated', header: null }],
    signal
  );
  expect(exifLease.resources.backgrounds.get('asset:exif-rotated')).toBe(
    bitmaps.get('asset:exif-rotated')!.bitmap
  );
  expect(cache.snapshot().backgroundSizes).toEqual([{ width: 800, height: 1200 }]);
  exifLease.release();

  await expect(
    cache.acquire([{ backgroundAssetId: 'asset:mismatch', header: null }], signal)
  ).rejects.toThrow('do not match declared dimensions');
  expect(bitmaps.get('asset:mismatch')!.closed).toBe(true);

  await expect(
    cache.acquire([{ backgroundAssetId: 'asset:escaped-oversize', header: null }], signal)
  ).rejects.toThrow('exceed safe limits');
  expect(bitmaps.get('asset:escaped-oversize')!.closed).toBe(true);

  expect(cache.snapshot().activeBorrowers).toBe(0);
  expect(cache.snapshot().inFlightCount).toBe(0);
  cache.dispose();
  expect(bitmaps.get('asset:exif-rotated')!.closed).toBe(true);
  expect(tracker.liveBytes).toBe(0);
});

it('borrows only cached style assets synchronously without starting cold decodes', async () => {
  const tracker = createTrackedResources();
  const readAsset = vi.fn(async () => makePngBlob(64, 32));
  const bgBmp = makeBitmap(64, 32);
  const hdrBmp = makeBitmap(120, 16);
  const decodeBackground = vi.fn(async () => bgBmp.bitmap);
  const loadHeader = vi.fn(async () => hdrBmp.bitmap);

  const cache = createReviewPreviewStyleAssetCache({
    resources: tracker.resources,
    readAsset,
    decodeBackground,
    loadHeader,
  });

  const bgDemand = { backgroundAssetId: 'asset:warm', header: null };
  const bothDemand = {
    backgroundAssetId: 'asset:warm',
    header: { key: 'hdr:warm', backing: { width: 120, height: 16 }, createUrl: () => 'u:warm' },
  };

  // Empty demands succeed synchronously without IO.
  const emptyLease = cache.borrowAvailable([]);
  expect(emptyLease).not.toBeNull();
  emptyLease!.release();

  // Cold demands return null synchronously and start zero IO.
  expect(cache.borrowAvailable([bothDemand])).toBeNull();
  expect(readAsset).not.toHaveBeenCalled();
  expect(loadHeader).not.toHaveBeenCalled();

  // Warm only the background; partially warm demand still returns null without leaking a borrow.
  const signal = new AbortController().signal;
  const bgLease = await cache.acquire([bgDemand], signal);
  bgLease.release();
  expect(cache.borrowAvailable([bothDemand])).toBeNull();
  expect(cache.snapshot().activeBorrowers).toBe(0);
  expect(loadHeader).not.toHaveBeenCalled();

  // Warm the header too; full demand borrows synchronously and stays alive across dispose until release.
  const bothLease = await cache.acquire([bothDemand], signal);
  bothLease.release();
  const syncLease = cache.borrowAvailable([bothDemand]);
  expect(syncLease).not.toBeNull();
  expect(syncLease!.resources.backgrounds.get('asset:warm')).toBe(bgBmp.bitmap);
  expect(syncLease!.resources.headers.get('hdr:warm')).toBe(hdrBmp.bitmap);
  expect(cache.snapshot().activeBorrowers).toBe(2);
  expect(readAsset).toHaveBeenCalledTimes(1);
  expect(loadHeader).toHaveBeenCalledTimes(1);

  cache.dispose();
  expect(bgBmp.closed).toBe(false);
  expect(hdrBmp.closed).toBe(false);
  syncLease!.release();
  expect(bgBmp.closed).toBe(true);
  expect(hdrBmp.closed).toBe(true);
  expect(tracker.liveBytes).toBe(0);
});

it('demands local style background even when assetId matches base scene background', () => {
  const segments = buildReviewTimeMap(10, []);
  const sameIdStyle = createQuickEditSourceStyle({
    id: 'same-id-style',
    placement: { start: 2, end: 5, visualAnchor: anchorReviewVisualSource({ start: 2, end: 5 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:shared',
        imageFit: 'cover',
        layout: { padding: 32, cornerRadius: 12 },
      },
    },
  })!;
  const scene: PreviewScene = {
    source: { width: 1280, height: 720 },
    background: {
      enabled: true,
      type: 'image',
      assetId: 'asset:shared',
      imageFit: 'cover',
      layout: { padding: 8, cornerRadius: 4 },
    },
    sourceStyles: projectQuickEditSourceStyles([sameIdStyle], segments),
    zoomRegions: [],
    comments: [],
    keys: [],
    clicks: [],
  };
  const dims = { canonical: { width: 1280, height: 720 }, backing: { width: 640, height: 360 } };

  // Base interval does not re-demand base background.
  expect(
    collectReviewPreviewStyleAssetDemands({
      scene,
      dimensions: dims,
      resultTimes: [1.0],
      hasBaseBackground: true,
      hasBaseHeader: false,
    })
  ).toEqual([]);

  // Local style interval still demands asset:shared even though base uses the same assetId.
  const styledDemands = collectReviewPreviewStyleAssetDemands({
    scene,
    dimensions: dims,
    resultTimes: [3.0],
    hasBaseBackground: true,
    hasBaseHeader: false,
  });
  expect(styledDemands).toEqual([{ backgroundAssetId: 'asset:shared', header: null }]);

  expect(hasStyleBackgroundAssetReference(scene.sourceStyles, 'asset:shared')).toBe(true);
  expect(hasStyleBackgroundAssetReference(scene.sourceStyles, 'asset:other')).toBe(false);
  expect(hasStyleBackgroundAssetReference(undefined, 'asset:shared')).toBe(false);
  expect(assertValidStyleBackgroundSize({ width: 320, height: 180 })).toEqual({
    size: { width: 320, height: 180 },
    bytes: 320 * 180 * 4,
  });
  expect(() => assertValidStyleBackgroundSize({ width: 16_385, height: 100 })).toThrow(
    'exceed safe limits'
  );
  expect(
    assertDecodedStyleBackgroundSize({ width: 180, height: 320 }, { width: 320, height: 180 })
  ).toEqual({
    size: { width: 180, height: 320 },
    bytes: 180 * 320 * 4,
  });
  expect(() =>
    assertDecodedStyleBackgroundSize({ width: 320, height: 181 }, { width: 320, height: 180 })
  ).toThrow('do not match declared dimensions');
});

it('updates header backing on resize and resolves offset transition endpoints accurately', () => {
  const segments = buildReviewTimeMap(10, []);
  const style = createQuickEditSourceStyle({
    id: 'offset-style',
    placement: { start: 6, end: 9, visualAnchor: anchorReviewVisualSource({ start: 6, end: 9 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:offset',
        imageFit: 'cover',
        layout: { padding: 48, cornerRadius: 12 },
      },
      windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Offset' },
    },
  })!;
  const scene: PreviewScene = {
    source: { width: 1280, height: 720 },
    background: { enabled: false },
    sourceStyles: projectQuickEditSourceStyles([style], segments),
    zoomRegions: [],
    comments: [],
    keys: [],
    clicks: [],
  };

  // Un-offset local times (1.8, 2.0) do not demand the style at [6, 9).
  expect(
    collectReviewPreviewStyleAssetDemands({
      scene,
      dimensions: { canonical: { width: 1280, height: 720 }, backing: { width: 640, height: 360 } },
      resultTimes: [1.8, 2.0],
      hasBaseBackground: false,
      hasBaseHeader: false,
    })
  ).toEqual([]);

  // Offset global times (5.8, 6.0) demand the style at 6.0, and resizing scales its header backing.
  const small = collectReviewPreviewStyleAssetDemands({
    scene,
    dimensions: { canonical: { width: 1280, height: 720 }, backing: { width: 640, height: 360 } },
    resultTimes: [5.8, 6.0],
    hasBaseBackground: false,
    hasBaseHeader: false,
  });
  const large = collectReviewPreviewStyleAssetDemands({
    scene,
    dimensions: { canonical: { width: 1280, height: 720 }, backing: { width: 1280, height: 720 } },
    resultTimes: [5.8, 6.0],
    hasBaseBackground: false,
    hasBaseHeader: false,
  });
  expect(small).toHaveLength(1);
  expect(large).toHaveLength(1);
  expect(small[0]!.backgroundAssetId).toBe('asset:offset');
  expect(large[0]!.header!.backing.width).toBeGreaterThan(small[0]!.header!.backing.width);
  expect(large[0]!.header!.key).not.toBe(small[0]!.header!.key);
});

it('skips duplicate background demand for inherited slices and expands style transition endpoint demands', () => {
  const segments = buildReviewTimeMap(12, []);
  const dims = { canonical: { width: 1280, height: 720 }, backing: { width: 640, height: 360 } };
  const baseBg = {
    enabled: true as const,
    type: 'image' as const,
    assetId: 'asset:base',
    imageFit: 'cover' as const,
    layout: { padding: 12, cornerRadius: 8 },
  };
  const baseHeader = { ...DEFAULT_WINDOW_HEADER, style: 'macos' as const, title: 'Base' };

  const inheritedStyle = createQuickEditSourceStyle({
    id: 'style-inherited',
    placement: { start: 1, end: 4, visualAnchor: anchorReviewVisualSource({ start: 1, end: 4 }) },
    inherit: { background: true, windowHeader: true },
    exit: { type: 'dissolve', duration: 1 },
  })!;
  const customAdjacent = createQuickEditSourceStyle({
    id: 'style-custom',
    placement: { start: 4, end: 8, visualAnchor: anchorReviewVisualSource({ start: 4, end: 8 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:custom-b',
        imageFit: 'cover',
        layout: { padding: 48, cornerRadius: 16 },
      },
      windowHeader: { ...DEFAULT_WINDOW_HEADER, style: 'macos', title: 'Custom B' },
    },
    exit: { type: 'fade-black', duration: 1, color: '#000000' },
  })!;
  const glStyle = createQuickEditSourceStyle({
    id: 'style-gl',
    placement: { start: 9, end: 11, visualAnchor: anchorReviewVisualSource({ start: 9, end: 11 }) },
    appearance: {
      background: {
        enabled: true,
        type: 'image',
        assetId: 'asset:gl-c',
        imageFit: 'cover',
        layout: { padding: 36, cornerRadius: 10 },
      },
    },
    enter: {
      type: 'gl',
      duration: 1,
      selection: createGlTransitionSelection('BowTie')!,
      easing: 'LINEAR',
    },
  })!;

  const scene: PreviewScene = {
    source: { width: 1280, height: 720 },
    background: baseBg,
    windowHeader: baseHeader,
    sourceStyles: projectQuickEditSourceStyles(
      [inheritedStyle, customAdjacent, glStyle],
      segments,
      { background: baseBg, windowHeader: baseHeader }
    ),
    zoomRegions: [],
    comments: [],
    keys: [],
    clicks: [],
  };

  // Inherited background does not count as a custom local asset reference or allowed extra cache entry.
  expect(hasStyleBackgroundAssetReference(scene.sourceStyles, 'asset:base')).toBe(false);
  expect(hasStyleBackgroundAssetReference(scene.sourceStyles, 'asset:custom-b')).toBe(true);
  const allowed = collectReviewPreviewAllowedStyleAssets(scene, dims);
  expect(allowed.backgroundIds.has('asset:base')).toBe(false);
  expect(allowed.backgroundIds.has('asset:custom-b')).toBe(true);
  expect(allowed.backgroundIds.has('asset:gl-c')).toBe(true);

  // Inside inherited slice outside any transition: reuses base background & base header -> zero demands.
  expect(
    collectReviewPreviewStyleAssetDemands({
      scene,
      dimensions: dims,
      resultTimes: [2.0],
      hasBaseBackground: true,
      hasBaseHeader: true,
    })
  ).toEqual([]);

  // Inside inheritedStyle's exit dissolve [3, 4) into customAdjacent: demands customAdjacent's bg & header!
  const exitDissolveDemands = collectReviewPreviewStyleAssetDemands({
    scene,
    dimensions: dims,
    resultTimes: [3.5],
    hasBaseBackground: true,
    hasBaseHeader: true,
  });
  expect(exitDissolveDemands).toHaveLength(1);
  expect(exitDissolveDemands[0]!.backgroundAssetId).toBe('asset:custom-b');
  expect(exitDissolveDemands[0]!.header).not.toBeNull();

  // When Cut takes precedence (includeStyleTransitions: false), style transition endpoints are NOT expanded.
  expect(
    collectReviewPreviewStyleAssetDemands({
      scene,
      dimensions: dims,
      resultTimes: [3.5],
      hasBaseBackground: true,
      hasBaseHeader: true,
      includeStyleTransitions: false,
    })
  ).toEqual([]);

  // Inside customAdjacent's fade-black exit [7, 8) to base:
  // Before midpoint (7.25) -> fromSlice (customAdjacent) demanded; after midpoint (7.75) -> base (no demand).
  const fadeBefore = collectReviewPreviewStyleAssetDemands({
    scene,
    dimensions: dims,
    resultTimes: [7.25],
    hasBaseBackground: true,
    hasBaseHeader: true,
  });
  expect(fadeBefore).toHaveLength(1);
  expect(fadeBefore[0]!.backgroundAssetId).toBe('asset:custom-b');
  expect(
    collectReviewPreviewStyleAssetDemands({
      scene,
      dimensions: dims,
      resultTimes: [7.75],
      hasBaseBackground: true,
      hasBaseHeader: true,
    })
  ).toEqual([]);

  // Inside glStyle's enter GL [9, 10) from base: demands asset:gl-c.
  const glEnterDemands = collectReviewPreviewStyleAssetDemands({
    scene,
    dimensions: dims,
    resultTimes: [9.4],
    hasBaseBackground: true,
    hasBaseHeader: true,
  });
  expect(glEnterDemands).toEqual([{ backgroundAssetId: 'asset:gl-c', header: null }]);
});
