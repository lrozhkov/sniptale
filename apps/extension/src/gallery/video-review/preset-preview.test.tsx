// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { drawReviewAnnotationText } from '../../features/video/composition/draw/annotation-text';
import { readReviewAnnotationEffectDocument } from '../../features/video/review/annotation-effects/validation';
import type { ReviewAnnotationEffectSnapshot } from '../../features/video/review/annotation-effects/types';
import type { EffectRuntimeSandboxExecutor } from '../../contracts/effect-runtime/types';
import { useEffectCatalogPreviewQueue } from '../../ui/effect-catalog-preview';
import { renderReviewAnnotationReferenceFrame } from '../../workflows/video-review/annotation-body-bounds';
import {
  ReviewMediaPresetPreview,
  resolveGlTransitionPreviewSample,
} from '../../ui/preset-drawer/media-preview';
import {
  ReviewAnnotationAppearancePreview,
  ReviewAnnotationPresetPreview,
  ReviewTextPresetPreview,
} from './preset-preview';

vi.mock('../../features/video/composition/draw/annotation-text', () => ({
  drawReviewAnnotationText: vi.fn(),
}));
vi.mock('../../ui/effect-catalog-preview', () => ({ useEffectCatalogPreviewQueue: vi.fn() }));
vi.mock('../../workflows/video-review/annotation-body-bounds', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/annotation-body-bounds')>()),
  renderReviewAnnotationReferenceFrame: vi.fn(),
}));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('loads a reel only for an active built-in animation and leaves the fallback icon usable', () => {
  const collection = JSON.parse(
    readFileSync('apps/extension/public/video-effects/collection.json', 'utf8')
  ) as {
    documents: { id: string; sha256: string }[];
  };
  const sourceDigest = collection.documents.find(({ id }) => id === 'sniptale-arrow')!.sha256;
  act(() =>
    root.render(
      <ReviewAnnotationPresetPreview
        template="sniptale-arrow"
        sourceDigest={sourceDigest}
        control="motionStyle"
        value="draw"
        playing={false}
      />
    )
  );
  expect(host.querySelector('img')?.src).toContain('posters/sniptale-arrow-draw.webp');
  expect(host.querySelectorAll('img')).toHaveLength(1);
  act(() =>
    root.render(
      <ReviewAnnotationPresetPreview
        template="sniptale-arrow"
        sourceDigest={sourceDigest}
        control="motionStyle"
        value="fade"
        playing
      />
    )
  );
  const reel = host.querySelector<HTMLImageElement>('.review-preset-reel')!;
  expect(reel.src).toContain('reels/sniptale-arrow-fade.webp');
  act(() => reel.dispatchEvent(new Event('load')));
  expect(reel.hasAttribute('data-ready')).toBe(true);
  const poster = host.querySelector<HTMLImageElement>('.review-preset-poster')!;
  act(() => poster.dispatchEvent(new Event('error')));
  expect(poster.hidden).toBe(true);
  act(() => root.render(<ReviewMediaPresetPreview playing />));
  expect(host.querySelectorAll('img')).toHaveLength(0);
  act(() =>
    root.render(
      <ReviewAnnotationPresetPreview
        sourceDigest={undefined}
        template="custom"
        control="motionStyle"
        value="draw"
        playing
      />
    )
  );
  expect(host.querySelectorAll('img')).toHaveLength(0);
});

it('does not show a built-in reel for a retained document with different bytes', () => {
  const legacyArrow = {
    template: 'sniptale-arrow',
    control: 'motionStyle',
    value: 'draw',
    sourceDigest: '79f181cc9688ba40a2c8f909ce676cf20720083d42dedc5879819b33367b4ed0',
    playing: false,
  };
  act(() => root.render(<ReviewAnnotationPresetPreview {...legacyArrow} />));
  expect(host.querySelector('img')?.src).toContain('posters/sniptale-arrow-draw.webp');
  const imported = {
    template: 'sniptale-arrow',
    control: 'motionStyle',
    value: 'draw',
    sourceDigest: '0'.repeat(64),
    playing: true,
  };
  act(() => root.render(<ReviewAnnotationPresetPreview {...imported} />));
  expect(host.querySelector('img')).toBeNull();
});

it('renders an appearance only when visible and closes a late frame after dismissal', async () => {
  const jobs: Parameters<
    NonNullable<ReturnType<typeof useEffectCatalogPreviewQueue>>['enqueue']
  >[0][] = [];
  vi.mocked(useEffectCatalogPreviewQueue).mockReturnValue({ enqueue: (job) => jobs.push(job) });
  let intersect!: (visible: boolean) => void;
  const disconnect = vi.fn();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: Array<{ isIntersecting: boolean }>) => void) {
        intersect = (visible) => callback([{ isIntersecting: visible }]);
      }
      observe() {}
      disconnect = disconnect;
    }
  );
  const pixels = new Uint8ClampedArray(8 * 6 * 4);
  pixels[(8 * 2 + 2) * 4 + 3] = 255;
  pixels[(8 * 3 + 5) * 4 + 3] = 255;
  const raster = { drawImage: vi.fn(), getImageData: () => ({ data: pixels }) };
  vi.stubGlobal(
    'OffscreenCanvas',
    class {
      getContext() {
        return raster;
      }
    }
  );
  const paint = { drawImage: vi.fn(), clearRect: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    paint as unknown as CanvasRenderingContext2D
  );
  const source = readFileSync(
    'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
    'utf8'
  );
  const template = readReviewAnnotationEffectDocument(source)!;
  const snapshot: ReviewAnnotationEffectSnapshot = {
    id: 'frame-snapshot',
    kind: 'standalone',
    schemaVersion: 'sniptale.animation.v1',
    documentId: template.id,
    source,
    sha256: 'a'.repeat(64),
    retainedByteLength: Buffer.byteLength(source),
    assets: [],
  };
  const executor: EffectRuntimeSandboxExecutor = { renderFrame: vi.fn(), dispose: vi.fn() };
  const render = vi.mocked(renderReviewAnnotationReferenceFrame);
  const bitmap = { width: 8, height: 6, close: vi.fn() };
  const frame = { bitmap, width: 8, height: 6, bounds: { x: 0, y: 0, width: 8, height: 6 } };
  render.mockResolvedValueOnce(frame);
  const show = (preset: string) =>
    act(() =>
      root.render(
        <ReviewAnnotationAppearancePreview
          key={preset}
          document={template}
          locale="en"
          preset={preset}
          snapshot={snapshot}
        />
      )
    );
  show('midnight-blue');
  intersect(false);
  expect(jobs).toHaveLength(0);
  intersect(true);
  expect(disconnect).toHaveBeenCalledOnce();
  await jobs.shift()!(() => executor);
  expect(render).toHaveBeenCalledWith(
    expect.objectContaining({
      snapshot,
      controls: expect.objectContaining({ accent: '#73acff' }),
    }),
    320
  );
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(paint.drawImage).toHaveBeenCalledWith(expect.anything(), 1, 1, 6, 4, 33, 12, 126, 84);
  expect(host.querySelector('canvas')?.dataset['previewState']).toBe('ready');

  let finish!: (value: typeof frame) => void;
  render.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  show('midnight-amber');
  intersect(true);
  const pending = jobs.shift()!(() => executor);
  act(() => root.render(null));
  finish(frame);
  await pending;
  expect(bitmap.close).toHaveBeenCalledTimes(2);
  expect(paint.drawImage).toHaveBeenCalledOnce();
});

it('samples entrance and exit times on the Gallery canvas and cancels unfinished frames', () => {
  const ctx = { clearRect: vi.fn() };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx as unknown as CanvasRenderingContext2D
  );
  const frames = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    frames.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
  const tick = (now: number) => {
    const pending = [...frames.values()];
    frames.clear();
    act(() => pending.forEach((callback) => callback(now)));
  };
  act(() => root.render(<ReviewTextPresetPreview phase="entrance" preset="slide" playing />));
  tick(0);
  tick(60);
  tick(61);
  tick(900);
  expect(drawReviewAnnotationText).toHaveBeenLastCalledWith(
    ctx,
    expect.objectContaining({
      entrance: expect.objectContaining({ preset: 'slide' }),
    }),
    0.6,
    expect.anything(),
    expect.anything()
  );
  expect(frames.size).toBe(0);
  act(() => root.render(<ReviewTextPresetPreview phase="exit" preset="fade" playing />));
  tick(0);
  expect(drawReviewAnnotationText).toHaveBeenLastCalledWith(
    ctx,
    expect.objectContaining({
      exit: expect.objectContaining({ preset: 'fade' }),
    }),
    1.4,
    expect.anything(),
    expect.anything()
  );
  expect(frames.size).toBe(1);
  act(() => root.render(<ReviewTextPresetPreview phase="exit" preset="none" playing />));
  expect(frames.size).toBe(0);
});

it('resolves packaged preview samples only for bundled GL transition names', () => {
  expect(resolveGlTransitionPreviewSample('Fade')).toBe('Fade');
  expect(resolveGlTransitionPreviewSample('CrossZoom')).toBe('CrossZoom');
  expect(resolveGlTransitionPreviewSample('UnknownTransition')).toBeUndefined();
  expect(resolveGlTransitionPreviewSample(undefined)).toBeUndefined();
});
