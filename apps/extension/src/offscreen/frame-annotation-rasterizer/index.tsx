import { createRoot, type Root } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { snapdom } from '@zumer/snapdom';
import { isLibraryFont, libraryFontFamily } from '@sniptale/runtime-contracts/validation/text';
import { rasterLibraryFontCss } from '../../workflows/fonts/embed';
import { getFrameCallouts } from '../../features/highlighter/frame-annotation/callout/collection';
import { FrameAnnotationExportSurface } from '../../features/highlighter/frame-annotation/export-surface';
import type {
  FrameAnnotationRasterInput,
  FrameAnnotationRasterOutputMetadata,
} from '../../composition/persistence/frame-annotation-raster-jobs';
import { createLogger } from '@sniptale/platform/observability/logger';
import { blobToDataUrl } from '../../platform/media-utils/data-url';
import {
  getFrameCalloutFontProbeText,
  getFrameCalloutLibraryFonts,
  loadFrameCalloutHandwrittenFont,
  requiresFrameCalloutHandwrittenFont,
} from '../../features/highlighter/frame-annotation/callout/font-readiness';
import { installFrameCalloutHandwrittenFont } from '../../features/highlighter/frame-annotation/callout/font-installer';

const MAX_PIXEL_AREA = 16_000_000;
const MAX_SIDE = 16_384;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;
const TARGET_RETRY_BYTES = 60 * 1024 * 1024;
const RASTER_TOTAL_TIMEOUT_MS = 50_000;
const logger = createLogger({ namespace: 'FrameAnnotationRasterizer' });

export class FrameAnnotationRasterizer {
  async rasterize(
    input: FrameAnnotationRasterInput
  ): Promise<{ blob: Blob; metadata: FrameAnnotationRasterOutputMetadata }> {
    if (!(input.baseImage instanceof Blob) || input.baseImage.type !== 'image/png') {
      throw new Error('Frame annotation raster input must be a PNG Blob');
    }
    const { initialScale, requestedScale } = resolveFrameAnnotationInitialScale(input);
    const deadline = Date.now() + RASTER_TOTAL_TIMEOUT_MS;
    let first: Awaited<ReturnType<typeof rasterizeAtScale>>;
    try {
      first = await rasterizeAtScale(
        input,
        initialScale,
        initialScale < requestedScale,
        false,
        deadline
      );
    } catch (error) {
      if (!isRecoverableAllocationFailure(error)) throw error;
      const retryScale = resolveAllocationRetryScale(initialScale);
      logger.warn('Retrying frame annotation raster after allocation failure', {
        initialScale,
        retryScale,
        error: error instanceof Error ? error.message : String(error),
      });
      return rasterizeAtScale(input, retryScale, true, true, deadline);
    }
    if (first.blob.size <= MAX_OUTPUT_BYTES) return first;
    const retryScale = resolveOversizeRetryScale(initialScale, first.blob.size);
    logger.warn('Retrying oversized frame annotation raster', {
      initialBytes: first.blob.size,
      initialScale,
      retryScale,
    });
    return rasterizeAtScale(input, retryScale, true, true, deadline);
  }
}

async function rasterizeAtScale(
  input: FrameAnnotationRasterInput,
  scale: number,
  downscaled: boolean,
  enforceOutputLimit = true,
  deadline = Date.now() + RASTER_TOTAL_TIMEOUT_MS
): Promise<{ blob: Blob; metadata: FrameAnnotationRasterOutputMetadata }> {
  const width = Math.max(1, Math.floor(input.width * scale));
  const height = Math.max(1, Math.floor(input.height * scale));
  const host = document.createElement('div');
  host.className = 'sniptale-extension-surface';
  host.style.cssText =
    `position:fixed;left:0;top:0;width:${input.width}px;height:${input.height}px;` +
    'overflow:hidden;flex:none';
  document.body.appendChild(host);
  let root: Root | null = null;
  let fontStyle: HTMLStyleElement | undefined;
  try {
    const ids = new Set(input.snapshots.flatMap((frame) => getFrameCalloutLibraryFonts(frame)));
    if (ids.size) {
      // SnapDOM embeds CSS font rules from the source document into its isolated SVG.
      fontStyle = document.createElement('style');
      fontStyle.textContent = await withRasterDeadline(rasterLibraryFontCss([...ids]), deadline);
      document.head.append(fontStyle);
      await withRasterDeadline(loadLibraryCalloutFonts(input, document), deadline);
    }
    const imageUrl = await withRasterDeadline(blobToDataUrl(input.baseImage), deadline);
    const mountedRoot = createRoot(host);
    root = mountedRoot;
    const renderSurface = (layoutRevision: number) => (
      <FrameAnnotationExportSurface
        baseImageUrl={imageUrl}
        height={input.height}
        key={layoutRevision}
        snapshots={input.snapshots}
        width={input.width}
      />
    );
    flushSync(() => {
      mountedRoot.render(renderSurface(0));
    });
    await waitForRasterSurface(host, deadline);
    await loadRequiredFrameAnnotationFonts(input, host.ownerDocument, deadline);
    flushSync(() => mountedRoot.render(renderSurface(1)));
    await waitForRasterSurface(host, deadline);
    await waitForRasterSurface(host, deadline);
    const canvas = await withRasterDeadline(
      snapdom.toCanvas(host, {
        width,
        height,
        dpr: 1,
        scale: 1,
        embedFonts: true,
        cache: 'disabled',
        outerShadows: true,
        reconcile: true,
      }),
      deadline
    );
    const blob = await encodePng(canvas, deadline);
    if (!(blob instanceof Blob) || blob.type !== 'image/png') {
      throw new Error('SnapDOM did not return a PNG Blob');
    }
    if (enforceOutputLimit && blob.size > MAX_OUTPUT_BYTES) {
      throw new Error('Frame annotation raster output exceeds 64 MiB after retry');
    }
    return {
      blob,
      metadata: { downscaled, outputWidth: width, outputHeight: height, outputScale: scale },
    };
  } finally {
    root?.unmount();
    fontStyle?.remove();
    host.remove();
  }
}

function encodePng(canvas: HTMLCanvasElement, deadline: number): Promise<Blob> {
  return withRasterDeadline(
    new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Frame annotation raster PNG encoding failed'));
      }, 'image/png');
    }),
    deadline
  );
}

function isRecoverableAllocationFailure(error: unknown): boolean {
  if (error instanceof RangeError) return true;
  const message = error instanceof Error ? error.message : String(error);
  return /(?:allocat|out of memory|memory limit|canvas size|image-decode limit)/i.test(message);
}

function withRasterDeadline<T>(work: Promise<T>, deadline: number): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const remaining = Math.max(0, deadline - Date.now());
  const timeoutResult = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(
      () => reject(new Error('Frame annotation rasterization timed out')),
      remaining
    );
  });
  return Promise.race([work, timeoutResult]).finally(() => clearTimeout(timeout));
}

export function resolveOutputScale(width: number, height: number): number {
  return Math.min(
    1,
    MAX_SIDE / width,
    MAX_SIDE / height,
    Math.sqrt(MAX_PIXEL_AREA / (width * height))
  );
}

export function resolveFrameAnnotationInitialScale(
  input: Pick<FrameAnnotationRasterInput, 'width' | 'height' | 'requestedWidth' | 'requestedHeight'>
): { initialScale: number; requestedScale: number } {
  const requestedScale = Math.min(
    input.requestedWidth === undefined ? 1 : input.requestedWidth / input.width,
    input.requestedHeight === undefined ? 1 : input.requestedHeight / input.height
  );
  return {
    requestedScale,
    initialScale: Math.min(requestedScale, resolveMaximumOutputScale(input.width, input.height)),
  };
}

export function resolveAllocationRetryScale(scale: number): number {
  return scale * Math.SQRT1_2;
}

export function resolveOversizeRetryScale(scale: number, byteSize: number): number {
  return scale * Math.min(1, Math.sqrt(TARGET_RETRY_BYTES / byteSize));
}

function resolveMaximumOutputScale(width: number, height: number): number {
  return Math.min(
    MAX_SIDE / width,
    MAX_SIDE / height,
    Math.sqrt(MAX_PIXEL_AREA / (width * height))
  );
}

async function waitForRasterSurface(host: HTMLElement, deadline: number): Promise<void> {
  await withRasterDeadline(new Promise<void>((resolve) => setTimeout(resolve, 0)), deadline);
  const image = host.querySelector('img');
  if (image && (!image.complete || image.naturalWidth === 0)) {
    await withRasterDeadline(image.decode(), deadline);
  }
}

async function loadRequiredFrameAnnotationFonts(
  input: Pick<FrameAnnotationRasterInput, 'snapshots'>,
  owner: Document,
  deadline: number
): Promise<void> {
  const callouts = input.snapshots
    .flatMap(getFrameCallouts)
    .filter(requiresFrameCalloutHandwrittenFont);
  if (callouts.length === 0) return;
  const text = callouts.map(getFrameCalloutFontProbeText).join(' ');
  await withRasterDeadline(installFrameCalloutHandwrittenFont(owner), deadline);
  const loaded = await withRasterDeadline(loadFrameCalloutHandwrittenFont(owner, text), deadline);
  if (!loaded) throw new Error('Frame annotation handwritten font failed to load');
}

async function loadLibraryCalloutFonts(
  input: Pick<FrameAnnotationRasterInput, 'snapshots'>,
  owner: Document
): Promise<void> {
  const loads = [owner.fonts.load('400 16px "Sniptale Text"', 'AaБб')];
  for (const callout of input.snapshots.flatMap(getFrameCallouts)) {
    if (!callout.enabled) continue;
    const { typography, title } = callout.style;
    for (const style of title.enabled ? [typography, title] : [typography]) {
      if (!isLibraryFont(style.fontFamily)) continue;
      const family = libraryFontFamily(style.fontFamily);
      const font = `${style.fontStyle} ${style.fontWeight} 16px ${family}`;
      loads.push(owner.fonts.load(font, getFrameCalloutFontProbeText(callout)));
    }
  }
  const loaded = await Promise.all(loads);
  if (loaded.some((faces) => !faces.length)) throw new Error('Frame annotation font unavailable');
}
