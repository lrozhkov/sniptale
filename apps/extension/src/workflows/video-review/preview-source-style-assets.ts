import type { RenderResources } from '../../features/video/composition/canvas/render-resources';
import { EFFECT_RUNTIME_RESOURCE_LIMITS } from '../../features/video/composition/effect-runtime/runtime/resource-limits';
import {
  resolveQuickEditSourceStyleSliceAtTime,
  type QuickEditSourceStyleSlice,
} from '../../features/video/review/advanced/source-style';
import { probeStoredBackgroundRaster } from '../background-images/intake';
import { QuickEditExportUnavailable } from './export-unavailable';
import type { PreviewScene, PreviewSceneDimensions } from './preview-scene';
import {
  resolveReviewPreviewAppearanceForSlice,
  resolveReviewPreviewStyleTransitionAtTime,
  reviewPreviewHeaderBacking,
  reviewPreviewHeaderKeyForAppearance,
  type ReviewPreviewStyleResources,
} from './preview-source-style';
import { loadReviewWindowHeader, reviewWindowHeaderUrl } from './window-header';

type Size = { readonly width: number; readonly height: number };
type EntryKind = 'background' | 'header';

const DEFAULT_MAX_STYLE_ASSET_ENTRIES = 8;
const DEFAULT_MAX_CONCURRENT_DECODES = 2;
const MAX_BACKGROUND_DECODE_SIDE = 16_384;
const MAX_BACKGROUND_DECODE_PIXELS = 40_000_000;
const EMPTY_STYLE_RESOURCES: ReviewPreviewStyleResources = Object.freeze({
  backgrounds: new Map<string, ImageBitmap>(),
  headers: new Map<string, ImageBitmap>(),
});
const EMPTY_LEASE: ReviewPreviewStyleAssetLease = Object.freeze({
  resources: EMPTY_STYLE_RESOURCES,
  release() {},
});

/** Demand for one appearance's non-base background image and/or window header bitmap. */
interface ReviewPreviewStyleAssetDemand {
  readonly backgroundAssetId: string | null;
  readonly header: {
    readonly key: string;
    readonly backing: Size;
    readonly createUrl: () => string;
  } | null;
}

/** Borrowed decoded style bitmaps retained until the consumer's render settles. */
interface ReviewPreviewStyleAssetLease {
  readonly resources: ReviewPreviewStyleResources;
  release(): void;
}

/** Deterministic memory and entry accounting snapshot for admission and tests. */
interface ReviewPreviewStyleAssetSnapshot {
  readonly cachedBytes: number;
  readonly inFlightBytes: number;
  readonly detachedBorrowedBytes: number;
  readonly totalBytes: number;
  readonly backgroundEntries: number;
  readonly headerEntries: number;
  readonly inFlightCount: number;
  readonly activeDecodeCount: number;
  readonly queuedDecodeCount: number;
  readonly activeBorrowers: number;
  readonly backgroundSizes: readonly Size[];
  readonly headerSizes: readonly Size[];
}

/** Demand-driven bounded cache for local Style background and header bitmaps. */
export interface ReviewPreviewStyleAssetCache {
  acquire(
    demands: readonly ReviewPreviewStyleAssetDemand[],
    signal: AbortSignal,
    onAllocationChange?: () => void
  ): Promise<ReviewPreviewStyleAssetLease>;
  borrowAvailable(
    demands: readonly ReviewPreviewStyleAssetDemand[]
  ): ReviewPreviewStyleAssetLease | null;
  retainAllowed(
    allowedBackgroundIds: ReadonlySet<string>,
    allowedHeaderKeys: ReadonlySet<string>
  ): void;
  snapshot(): ReviewPreviewStyleAssetSnapshot;
  dispose(): void;
}

interface CacheEntry {
  readonly kind: EntryKind;
  readonly key: string;
  readonly assetKey: string;
  readonly size: Size;
  readonly bytes: number;
  readonly bitmap: ImageBitmap;
  readonly reservation: { release(): void };
  borrowers: number;
  retained: boolean;
}

interface FlightSubscriber {
  readonly signal: AbortSignal;
  readonly resolve: (entry: CacheEntry) => void;
  readonly reject: (error: unknown) => void;
  readonly onAbort: () => void;
  readonly onAllocationChange: (() => void) | undefined;
  settled: boolean;
}

interface InFlight {
  readonly kind: EntryKind;
  readonly key: string;
  readonly assetKey: string;
  readonly controller: AbortController;
  readonly knownSize: Size | null;
  readonly headerUrlFactory: (() => string) | undefined;
  readonly subscribers: Set<FlightSubscriber>;
  state: 'queued' | 'running' | 'settled';
  decodingNonCancelable: boolean;
  retired: boolean;
  reservedBytes: number;
  reservedSize: Size | null;
  reservation: { release(): void } | null;
}

function abortError(reason?: unknown): unknown {
  return reason !== undefined
    ? reason
    : new DOMException('Style asset request was cancelled.', 'AbortError');
}

function assertValidRasterSize(size: Size): { size: Size; bytes: number } {
  const { width, height } = size;
  const bytes = width * height * 4;
  if (
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width <= 0 ||
    height <= 0 ||
    !Number.isSafeInteger(bytes) ||
    bytes <= 0
  ) {
    throw new Error('Invalid preview dimensions.');
  }
  return { size: { width, height }, bytes };
}

function isValidBackgroundDimensions(width: number, height: number): boolean {
  return (
    Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) &&
    width >= 1 &&
    height >= 1 &&
    width <= MAX_BACKGROUND_DECODE_SIDE &&
    height <= MAX_BACKGROUND_DECODE_SIDE &&
    width * height <= MAX_BACKGROUND_DECODE_PIXELS
  );
}

export function assertValidStyleBackgroundSize(size: Size): { size: Size; bytes: number } {
  const { width, height } = size;
  if (!isValidBackgroundDimensions(width, height)) {
    throw new Error('Style background image dimensions exceed safe limits.');
  }
  return { size: { width, height }, bytes: width * height * 4 };
}

export function assertDecodedStyleBackgroundSize(
  decoded: Size,
  declared: Size
): { size: Size; bytes: number } {
  const validated = assertValidStyleBackgroundSize(decoded);
  const matchesDeclared =
    (validated.size.width === declared.width && validated.size.height === declared.height) ||
    (validated.size.width === declared.height && validated.size.height === declared.width);
  if (!matchesDeclared) {
    throw new Error('Style background decoded dimensions do not match declared dimensions.');
  }
  return validated;
}

/** True when any projected custom (non-inherited) local Source Style references the given image background assetId. */
export function hasStyleBackgroundAssetReference(
  sourceStyles: PreviewScene['sourceStyles'],
  assetId: string
): boolean {
  return (
    sourceStyles?.some(
      (slice) =>
        !slice.style.inherit?.background &&
        slice.appearance.background.enabled &&
        slice.appearance.background.type === 'image' &&
        slice.appearance.background.assetId === assetId
    ) ?? false
  );
}

type StyleAssetDemandSample = {
  readonly scene: Pick<
    PreviewScene,
    'source' | 'canvas' | 'clicks' | 'background' | 'windowHeader' | 'sourceStyles'
  >;
  readonly resultTime: number;
  readonly slice?: QuickEditSourceStyleSlice | null | undefined;
};

/** Collects deduplicated non-base style asset demands for a frame or transition endpoint set. */
export function collectReviewPreviewStyleAssetDemands(args: {
  scene: Pick<
    PreviewScene,
    'source' | 'canvas' | 'clicks' | 'background' | 'windowHeader' | 'sourceStyles'
  >;
  dimensions: PreviewSceneDimensions;
  resultTimes?: readonly number[];
  samples?: readonly StyleAssetDemandSample[];
  hasBaseBackground: boolean;
  hasBaseHeader: boolean;
  /** Set false when an active Cut/standalone transition takes precedence over Style edges. */
  includeStyleTransitions?: boolean;
}): ReviewPreviewStyleAssetDemand[] {
  const { scene, dimensions, hasBaseBackground, hasBaseHeader } = args;
  const includeStyleTransitions = args.includeStyleTransitions !== false;
  const samples: readonly StyleAssetDemandSample[] =
    args.samples ?? (args.resultTimes ?? []).map((resultTime) => ({ scene, resultTime }));
  if (!scene.sourceStyles?.length || !samples.length) return [];
  const baseHeaderKey =
    hasBaseHeader && scene.windowHeader
      ? reviewPreviewHeaderKeyForAppearance(scene, scene, dimensions)
      : null;
  const seenBackgrounds = new Set<string>();
  const seenHeaders = new Set<string>();
  const demands: ReviewPreviewStyleAssetDemand[] = [];

  const collectSliceDemand = (
    sampleScene: StyleAssetDemandSample['scene'],
    slice: QuickEditSourceStyleSlice | null
  ) => {
    const appearance = resolveReviewPreviewAppearanceForSlice(sampleScene, slice);
    const inheritsBaseBackground =
      slice !== null &&
      slice.style.inherit?.background === true &&
      hasBaseBackground &&
      sampleScene.background.enabled &&
      sampleScene.background.type === 'image' &&
      appearance.background.enabled &&
      appearance.background.type === 'image' &&
      sampleScene.background.assetId === appearance.background.assetId;
    // Custom local Style image backgrounds must pass stored raster verification and never reuse an
    // unvalidated base bitmap, even when assetId matches base; inherited backgrounds reuse base.
    const backgroundAssetId =
      slice !== null &&
      !inheritsBaseBackground &&
      appearance.background.enabled &&
      appearance.background.type === 'image'
        ? appearance.background.assetId
        : null;
    let header: ReviewPreviewStyleAssetDemand['header'] = null;
    if (appearance.windowHeader) {
      const key = reviewPreviewHeaderKeyForAppearance(sampleScene, appearance, dimensions);
      if (key && key !== baseHeaderKey) {
        const backing = reviewPreviewHeaderBacking(sampleScene, appearance, dimensions);
        if (backing) {
          const windowHeader = appearance.windowHeader;
          header = {
            key,
            backing,
            createUrl: () =>
              reviewWindowHeaderUrl(
                windowHeader,
                sampleScene.source.width,
                sampleScene.source.height
              ),
          };
        }
      }
    }
    const nextBg =
      backgroundAssetId !== null && !seenBackgrounds.has(backgroundAssetId)
        ? backgroundAssetId
        : null;
    if (nextBg !== null) seenBackgrounds.add(nextBg);
    const nextHeader = header !== null && !seenHeaders.has(header.key) ? header : null;
    if (nextHeader !== null) seenHeaders.add(nextHeader.key);
    if (nextBg !== null || nextHeader !== null) {
      demands.push({ backgroundAssetId: nextBg, header: nextHeader });
    }
  };

  for (const sample of samples) {
    const { scene: sampleScene, resultTime } = sample;
    if (sample.slice !== undefined) {
      collectSliceDemand(sampleScene, sample.slice);
      continue;
    }
    const styleTransition = includeStyleTransitions
      ? resolveReviewPreviewStyleTransitionAtTime(sampleScene, resultTime)
      : null;
    if (styleTransition) {
      if (styleTransition.transition.type === 'fade-black') {
        collectSliceDemand(
          sampleScene,
          styleTransition.beforeMidpoint ? styleTransition.fromSlice : styleTransition.toSlice
        );
      } else {
        collectSliceDemand(sampleScene, styleTransition.fromSlice);
        collectSliceDemand(sampleScene, styleTransition.toSlice);
      }
      continue;
    }
    const slice = sampleScene.sourceStyles?.length
      ? resolveQuickEditSourceStyleSliceAtTime(sampleScene.sourceStyles, resultTime)
      : null;
    collectSliceDemand(sampleScene, slice);
  }
  return demands;
}

/** Collects the set of non-base style asset keys referenced by a scene for pruning on style edits. */
export function collectReviewPreviewAllowedStyleAssets(
  scene: Pick<
    PreviewScene,
    'source' | 'canvas' | 'clicks' | 'background' | 'windowHeader' | 'sourceStyles'
  >,
  dimensions: PreviewSceneDimensions
): { backgroundIds: Set<string>; headerKeys: Set<string> } {
  const backgroundIds = new Set<string>();
  const headerKeys = new Set<string>();
  for (const slice of scene.sourceStyles ?? []) {
    const { background, windowHeader } = slice.appearance;
    if (!slice.style.inherit?.background && background.enabled && background.type === 'image') {
      backgroundIds.add(background.assetId);
    }
    if (windowHeader) {
      const key = reviewPreviewHeaderKeyForAppearance(scene, slice.appearance, dimensions);
      if (key) headerKeys.add(key);
    }
  }
  return { backgroundIds, headerKeys };
}

/**
 * Owns bounded decoded background and header bitmaps for local Source Styles.
 * Reuses the borrow/retire and in-flight reserve/commit patterns from preview-source and preview-html-source:
 * - Bounds physical decode concurrency with fixed permits held across unabortable decodes until settlement.
 * - Deduplicates concurrent decodes for the same asset/header key and avoids overlapping same-key decodes.
 * - Verifies stored background raster dimensions before decoding and reserves exact verified bytes.
 * - Never evicts actively borrowed entries (protecting both transition endpoints and concurrent consumers).
 * - Immediately closes and releases unborrowed entries above budget or on abort/retirement/disposal.
 */
export function createReviewPreviewStyleAssetCache(args: {
  resources: RenderResources;
  readAsset(assetId: string, signal: AbortSignal): Promise<Blob | null>;
  decodeBackground?: (blob: Blob) => Promise<ImageBitmap>;
  loadHeader?: (
    url: string,
    signal: AbortSignal,
    options: { backing: { width: number; height: number } }
  ) => Promise<ImageBitmap>;
  maxBytes?: number;
  maxEntries?: number;
  maxConcurrentDecodes?: number;
  onAllocationChange?: () => void;
}): ReviewPreviewStyleAssetCache {
  const maxBytes = args.maxBytes ?? EFFECT_RUNTIME_RESOURCE_LIMITS.maxDecodedRasterBytes;
  const maxEntries = args.maxEntries ?? DEFAULT_MAX_STYLE_ASSET_ENTRIES;
  const maxConcurrentDecodes = Math.max(
    1,
    Math.floor(args.maxConcurrentDecodes ?? DEFAULT_MAX_CONCURRENT_DECODES)
  );
  const decodeBackground = args.decodeBackground ?? ((blob: Blob) => createImageBitmap(blob));
  const loadHeader = args.loadHeader ?? loadReviewWindowHeader;

  const entries = new Map<string, CacheEntry>();
  const detached = new Set<CacheEntry>();
  const inFlight = new Map<string, InFlight>();
  const settlingAborted = new Set<InFlight>();
  const queue: InFlight[] = [];

  let activeDecodes = 0;
  let cachedBytes = 0;
  let inFlightBytes = 0;
  let detachedBorrowedBytes = 0;
  let pendingAdmit: { readonly kind: EntryKind; readonly size: Size } | null = null;
  let disposed = false;

  const notifyAllocationChange = (extra?: () => void) => {
    args.onAllocationChange?.();
    extra?.();
  };

  const notifyFlightAllocationChange = (flight: InFlight) => {
    args.onAllocationChange?.();
    for (const subscriber of flight.subscribers) {
      if (!subscriber.settled && !subscriber.signal.aborted) {
        subscriber.onAllocationChange?.();
      }
    }
  };

  const totalBytes = () => cachedBytes + inFlightBytes + detachedBorrowedBytes;

  const hasSettlingKey = (key: string) => {
    for (const flight of settlingAborted) {
      if (flight.key === key) return true;
    }
    return false;
  };

  const releaseFlightReservation = (flight: InFlight) => {
    if (flight.reservedBytes > 0) {
      inFlightBytes -= flight.reservedBytes;
      flight.reservedBytes = 0;
      flight.reservedSize = null;
    }
    if (flight.reservation) {
      flight.reservation.release();
      flight.reservation = null;
    }
  };

  const rejectSubscribers = (flight: InFlight, error: unknown) => {
    const subscribers = [...flight.subscribers];
    flight.subscribers.clear();
    for (const subscriber of subscribers) {
      if (subscriber.settled) continue;
      subscriber.settled = true;
      subscriber.signal.removeEventListener('abort', subscriber.onAbort);
      subscriber.reject(error);
    }
  };

  const evictUnborrowed = (extraBytes: number, extraEntries: number, onChange?: () => void) => {
    let evicted = false;
    for (const entry of [...entries.values()]) {
      if (
        totalBytes() + extraBytes <= maxBytes &&
        entries.size + inFlight.size + settlingAborted.size + extraEntries <= maxEntries
      ) {
        break;
      }
      if (entry.borrowers > 0) continue;
      entries.delete(entry.key);
      entry.retained = false;
      cachedBytes -= entry.bytes;
      entry.bitmap.close();
      entry.reservation.release();
      evicted = true;
    }
    if (evicted) notifyAllocationChange(onChange);
  };

  const retireEntry = (entry: CacheEntry): boolean => {
    if (!entry.retained) return false;
    entries.delete(entry.key);
    entry.retained = false;
    cachedBytes -= entry.bytes;
    if (entry.borrowers === 0) {
      entry.bitmap.close();
      entry.reservation.release();
    } else {
      detached.add(entry);
      detachedBorrowedBytes += entry.bytes;
    }
    return true;
  };

  const releaseEntry = (entry: CacheEntry) => {
    entry.borrowers--;
    if (entry.borrowers > 0) return;
    if (!entry.retained) {
      if (detached.delete(entry)) {
        detachedBorrowedBytes -= entry.bytes;
        entry.bitmap.close();
        entry.reservation.release();
        notifyAllocationChange();
      }
      return;
    }
    if (entry.bytes > maxBytes) {
      retireEntry(entry);
      notifyAllocationChange();
    }
    evictUnborrowed(0, 0);
  };

  const runFlight = async (flight: InFlight) => {
    let bitmap: ImageBitmap | null = null;
    let committed = false;
    let declaredBackgroundSize: Size | null = null;
    try {
      if (disposed || flight.subscribers.size === 0 || flight.controller.signal.aborted) {
        throw abortError(flight.controller.signal.reason);
      }

      if (flight.kind === 'header') {
        const knownSize = flight.knownSize!;
        const headerBytes = knownSize.width * knownSize.height * 4;
        evictUnborrowed(headerBytes, 0, () => notifyFlightAllocationChange(flight));
        flight.reservedBytes = headerBytes;
        flight.reservedSize = knownSize;
        inFlightBytes += headerBytes;
        notifyFlightAllocationChange(flight);
        flight.reservation = args.resources.bytes('preview-header-bitmap', headerBytes);
        bitmap = await loadHeader(flight.headerUrlFactory!(), flight.controller.signal, {
          backing: knownSize,
        });
      } else {
        const blob = await args.readAsset(flight.assetKey, flight.controller.signal);
        if (disposed || flight.controller.signal.aborted || flight.subscribers.size === 0) {
          throw abortError(flight.controller.signal.reason);
        }
        if (!blob) throw new QuickEditExportUnavailable(['asset-missing']);
        const probed = await probeStoredBackgroundRaster(blob, flight.controller.signal);
        if (disposed || flight.controller.signal.aborted || flight.subscribers.size === 0) {
          throw abortError(flight.controller.signal.reason);
        }
        const declared = assertValidStyleBackgroundSize(probed);
        declaredBackgroundSize = declared.size;
        evictUnborrowed(declared.bytes, 0, () => notifyFlightAllocationChange(flight));
        flight.reservedBytes = declared.bytes;
        flight.reservedSize = declared.size;
        inFlightBytes += declared.bytes;
        notifyFlightAllocationChange(flight);
        flight.reservation = args.resources.bytes('preview-background-bitmap', declared.bytes);
        flight.decodingNonCancelable = true;
        bitmap = await decodeBackground(blob);
      }

      if (
        disposed ||
        flight.subscribers.size === 0 ||
        (!flight.decodingNonCancelable && flight.controller.signal.aborted)
      ) {
        throw abortError(flight.controller.signal.reason);
      }

      const { size, bytes: actualBytes } = assertValidRasterSize(bitmap);
      if (flight.kind === 'background') {
        assertDecodedStyleBackgroundSize(size, declaredBackgroundSize!);
      }
      if (inFlight.get(flight.key) === flight) {
        inFlight.delete(flight.key);
      }
      const shouldRetain = !flight.retired && !disposed;

      let reservation = flight.reservation;
      if (reservation && flight.reservedBytes === actualBytes) {
        evictUnborrowed(0, shouldRetain ? 1 : 0, () => notifyFlightAllocationChange(flight));
        inFlightBytes -= flight.reservedBytes;
        flight.reservedBytes = 0;
        flight.reservedSize = null;
        flight.reservation = null;
      } else {
        releaseFlightReservation(flight);
        evictUnborrowed(actualBytes, shouldRetain ? 1 : 0, () =>
          notifyFlightAllocationChange(flight)
        );
        pendingAdmit = { kind: flight.kind, size };
        try {
          notifyFlightAllocationChange(flight);
          reservation = args.resources.bytes(
            flight.kind === 'background' ? 'preview-background-bitmap' : 'preview-header-bitmap',
            actualBytes
          );
        } finally {
          pendingAdmit = null;
        }
      }

      const entry: CacheEntry = {
        kind: flight.kind,
        key: flight.key,
        assetKey: flight.assetKey,
        size,
        bytes: actualBytes,
        bitmap,
        reservation: reservation!,
        borrowers: 0,
        retained: shouldRetain,
      };
      committed = true;

      const subscribers = [...flight.subscribers];
      flight.subscribers.clear();
      for (const subscriber of subscribers) {
        if (subscriber.settled) continue;
        subscriber.settled = true;
        subscriber.signal.removeEventListener('abort', subscriber.onAbort);
        if (subscriber.signal.aborted || disposed) {
          subscriber.reject(abortError(subscriber.signal.reason));
        } else {
          entry.borrowers++;
          subscriber.resolve(entry);
        }
      }

      if (shouldRetain) {
        if (entry.borrowers === 0 && (disposed || entry.bytes > maxBytes)) {
          entry.retained = false;
          entry.bitmap.close();
          entry.reservation.release();
        } else {
          entries.set(flight.key, entry);
          cachedBytes += actualBytes;
        }
      } else if (entry.borrowers > 0) {
        detached.add(entry);
        detachedBorrowedBytes += actualBytes;
      } else {
        entry.bitmap.close();
        entry.reservation.release();
      }

      notifyAllocationChange();
      if (entry.retained && entry.borrowers === 0) {
        evictUnborrowed(0, 0);
      }
    } catch (error) {
      if (!committed) {
        bitmap?.close();
        if (inFlight.get(flight.key) === flight) {
          inFlight.delete(flight.key);
        }
        releaseFlightReservation(flight);
        notifyAllocationChange();
      }
      rejectSubscribers(flight, error);
    } finally {
      flight.state = 'settled';
      settlingAborted.delete(flight);
      activeDecodes--;
      drainQueue();
    }
  };

  const drainQueue = () => {
    while (activeDecodes < maxConcurrentDecodes && queue.length > 0) {
      const nextIndex = queue.findIndex((candidate) => !hasSettlingKey(candidate.key));
      if (nextIndex < 0) break;
      const flight = queue.splice(nextIndex, 1)[0]!;
      if (flight.subscribers.size === 0 || disposed) {
        if (inFlight.get(flight.key) === flight) inFlight.delete(flight.key);
        flight.state = 'settled';
        continue;
      }
      flight.state = 'running';
      activeDecodes++;
      void runFlight(flight);
    }
  };

  const cancelFlightIfAbandoned = (flight: InFlight, reason?: unknown) => {
    if (flight.subscribers.size > 0) return;
    if (flight.state === 'queued') {
      const index = queue.indexOf(flight);
      if (index >= 0) queue.splice(index, 1);
      if (inFlight.get(flight.key) === flight) inFlight.delete(flight.key);
      flight.state = 'settled';
      return;
    }
    if (flight.state !== 'running') return;
    if (flight.decodingNonCancelable) {
      // Physical createImageBitmap cannot be cancelled: keep the flight in inFlight (for same-key
      // dedup) and retain its decode permit and byte reservation until actual settlement.
      return;
    }
    if (inFlight.get(flight.key) === flight) {
      inFlight.delete(flight.key);
    }
    settlingAborted.add(flight);
    flight.controller.abort(reason);
  };

  const acquireOne = (
    kind: EntryKind,
    assetKey: string,
    knownSize: Size | null,
    headerUrlFactory: (() => string) | undefined,
    signal: AbortSignal,
    onAllocationChange?: () => void
  ): Promise<CacheEntry> => {
    if (signal.aborted) return Promise.reject(abortError(signal.reason));
    if (disposed) return Promise.reject(abortError());
    const key = kind === 'background' ? `bg:${assetKey}` : `hdr:${assetKey}`;

    const cached = entries.get(key);
    if (cached) {
      entries.delete(key);
      entries.set(key, cached);
      cached.borrowers++;
      return Promise.resolve(cached);
    }

    let flight = inFlight.get(key);
    let created = false;
    if (!flight) {
      let validatedKnownSize: Size | null = null;
      if (knownSize) {
        validatedKnownSize = assertValidRasterSize(knownSize).size;
      }
      flight = {
        kind,
        key,
        assetKey,
        controller: new AbortController(),
        knownSize: validatedKnownSize,
        headerUrlFactory,
        subscribers: new Set(),
        state: 'queued',
        decodingNonCancelable: false,
        retired: false,
        reservedBytes: 0,
        reservedSize: null,
        reservation: null,
      };
      inFlight.set(key, flight);
      queue.push(flight);
      created = true;
    } else {
      // A fresh consumer requesting the same key re-adopts an in-flight decode.
      flight.retired = false;
    }

    const targetFlight = flight;
    const promise = new Promise<CacheEntry>((resolve, reject) => {
      const subscriber: FlightSubscriber = {
        signal,
        resolve,
        reject,
        onAllocationChange,
        settled: false,
        onAbort: () => {
          if (subscriber.settled) return;
          subscriber.settled = true;
          targetFlight.subscribers.delete(subscriber);
          signal.removeEventListener('abort', subscriber.onAbort);
          cancelFlightIfAbandoned(targetFlight, signal.reason);
          reject(abortError(signal.reason));
        },
      };
      targetFlight.subscribers.add(subscriber);
      signal.addEventListener('abort', subscriber.onAbort, { once: true });
    });

    if (created) drainQueue();
    return promise;
  };

  const snapshot = (): ReviewPreviewStyleAssetSnapshot => {
    const backgroundSizes: Size[] = [];
    const headerSizes: Size[] = [];
    let backgroundEntries = 0;
    let headerEntries = 0;
    let activeBorrowers = 0;
    for (const entry of entries.values()) {
      activeBorrowers += entry.borrowers;
      if (entry.kind === 'background') {
        backgroundEntries++;
        backgroundSizes.push(entry.size);
      } else {
        headerEntries++;
        headerSizes.push(entry.size);
      }
    }
    for (const entry of detached) {
      activeBorrowers += entry.borrowers;
      if (entry.kind === 'background') backgroundSizes.push(entry.size);
      else headerSizes.push(entry.size);
    }
    const recordFlight = (flight: InFlight) => {
      if (flight.reservedBytes <= 0 || !flight.reservedSize) return;
      if (flight.kind === 'header') headerSizes.push(flight.reservedSize);
      else backgroundSizes.push(flight.reservedSize);
    };
    for (const flight of inFlight.values()) recordFlight(flight);
    for (const flight of settlingAborted) recordFlight(flight);
    if (pendingAdmit) {
      if (pendingAdmit.kind === 'background') backgroundSizes.push(pendingAdmit.size);
      else headerSizes.push(pendingAdmit.size);
    }
    return {
      cachedBytes,
      inFlightBytes,
      detachedBorrowedBytes,
      totalBytes: totalBytes(),
      backgroundEntries,
      headerEntries,
      inFlightCount: inFlight.size + settlingAborted.size,
      activeDecodeCount: activeDecodes,
      queuedDecodeCount: queue.length,
      activeBorrowers,
      backgroundSizes,
      headerSizes,
    };
  };

  return {
    async acquire(
      demands: readonly ReviewPreviewStyleAssetDemand[],
      signal: AbortSignal,
      onAllocationChange?: () => void
    ): Promise<ReviewPreviewStyleAssetLease> {
      signal.throwIfAborted();
      if (disposed) throw abortError();
      if (!demands.length) return EMPTY_LEASE;

      const backgroundIds = new Set<string>();
      const headers = new Map<string, NonNullable<ReviewPreviewStyleAssetDemand['header']>>();
      for (const demand of demands) {
        if (demand.backgroundAssetId !== null) backgroundIds.add(demand.backgroundAssetId);
        if (demand.header !== null && !headers.has(demand.header.key)) {
          headers.set(demand.header.key, demand.header);
        }
      }
      if (!backgroundIds.size && !headers.size) return EMPTY_LEASE;

      const batchController = new AbortController();
      const onCallerAbort = () => batchController.abort(signal.reason);
      signal.addEventListener('abort', onCallerAbort, { once: true });

      const acquired: CacheEntry[] = [];
      let batchFailed = false;
      const trackTask = (task: Promise<CacheEntry>) =>
        task.then((entry) => {
          if (batchFailed || batchController.signal.aborted || disposed) {
            releaseEntry(entry);
            return entry;
          }
          acquired.push(entry);
          return entry;
        });

      const tasks: Promise<CacheEntry>[] = [];
      for (const assetId of backgroundIds) {
        tasks.push(
          trackTask(
            acquireOne(
              'background',
              assetId,
              null,
              undefined,
              batchController.signal,
              onAllocationChange
            )
          )
        );
      }

      for (const header of headers.values()) {
        tasks.push(
          trackTask(
            acquireOne(
              'header',
              header.key,
              header.backing,
              header.createUrl,
              batchController.signal,
              onAllocationChange
            )
          )
        );
      }

      try {
        const results = await Promise.all(tasks);
        if (signal.aborted || batchController.signal.aborted || disposed) {
          throw abortError(signal.aborted ? signal.reason : batchController.signal.reason);
        }
        const bgMap = new Map<string, ImageBitmap>();
        const hdrMap = new Map<string, ImageBitmap>();
        for (const entry of results) {
          if (entry.kind === 'background') bgMap.set(entry.assetKey, entry.bitmap);
          else hdrMap.set(entry.assetKey, entry.bitmap);
        }
        let released = false;
        return {
          resources: { backgrounds: bgMap, headers: hdrMap },
          release() {
            if (released) return;
            released = true;
            for (const entry of acquired.splice(0)) releaseEntry(entry);
          },
        };
      } catch (error) {
        batchFailed = true;
        batchController.abort(error);
        for (const entry of acquired.splice(0)) releaseEntry(entry);
        throw error;
      } finally {
        signal.removeEventListener('abort', onCallerAbort);
      }
    },

    borrowAvailable(
      demands: readonly ReviewPreviewStyleAssetDemand[]
    ): ReviewPreviewStyleAssetLease | null {
      if (disposed) return null;
      if (!demands.length) return EMPTY_LEASE;
      const backgroundIds = new Set<string>();
      const headerKeys = new Set<string>();
      for (const demand of demands) {
        if (demand.backgroundAssetId !== null) backgroundIds.add(demand.backgroundAssetId);
        if (demand.header !== null) headerKeys.add(demand.header.key);
      }
      if (!backgroundIds.size && !headerKeys.size) return EMPTY_LEASE;
      const matched: CacheEntry[] = [];
      for (const assetId of backgroundIds) {
        const entry = entries.get(`bg:${assetId}`);
        if (!entry) return null;
        matched.push(entry);
      }
      for (const headerKey of headerKeys) {
        const entry = entries.get(`hdr:${headerKey}`);
        if (!entry) return null;
        matched.push(entry);
      }
      const bgMap = new Map<string, ImageBitmap>();
      const hdrMap = new Map<string, ImageBitmap>();
      for (const entry of matched) {
        entries.delete(entry.key);
        entries.set(entry.key, entry);
        entry.borrowers++;
        if (entry.kind === 'background') bgMap.set(entry.assetKey, entry.bitmap);
        else hdrMap.set(entry.assetKey, entry.bitmap);
      }
      let released = false;
      return {
        resources: { backgrounds: bgMap, headers: hdrMap },
        release() {
          if (released) return;
          released = true;
          for (const entry of matched.splice(0)) releaseEntry(entry);
        },
      };
    },

    retainAllowed(
      allowedBackgroundIds: ReadonlySet<string>,
      allowedHeaderKeys: ReadonlySet<string>
    ) {
      let changed = false;
      for (const entry of [...entries.values()]) {
        const allowed =
          entry.kind === 'background'
            ? allowedBackgroundIds.has(entry.assetKey)
            : allowedHeaderKeys.has(entry.assetKey);
        if (!allowed && retireEntry(entry)) changed = true;
      }
      for (const flight of inFlight.values()) {
        const allowed =
          flight.kind === 'background'
            ? allowedBackgroundIds.has(flight.assetKey)
            : allowedHeaderKeys.has(flight.assetKey);
        if (!allowed) flight.retired = true;
      }
      if (changed) notifyAllocationChange();
    },

    snapshot,

    dispose() {
      if (disposed) return;
      disposed = true;
      const reason = abortError();
      for (const flight of queue.splice(0)) {
        if (inFlight.get(flight.key) === flight) inFlight.delete(flight.key);
        flight.state = 'settled';
        rejectSubscribers(flight, reason);
      }
      for (const flight of [...inFlight.values()]) {
        if (flight.state === 'running') {
          if (!flight.decodingNonCancelable) {
            inFlight.delete(flight.key);
            settlingAborted.add(flight);
            flight.controller.abort(reason);
          }
          rejectSubscribers(flight, reason);
        }
      }
      for (const entry of [...entries.values()]) {
        retireEntry(entry);
      }
      notifyAllocationChange();
    },
  };
}
