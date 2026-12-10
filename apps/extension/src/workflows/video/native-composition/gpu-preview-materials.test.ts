// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { createNativeGpuPreviewMaterials } from './gpu-preview-materials';

const owners: ReturnType<typeof createNativeGpuPreviewMaterials>[] = [];
afterEach(() => {
  for (const owner of owners.splice(0)) owner.dispose();
  vi.restoreAllMocks();
});
function fixture() {
  const materials = createNativeGpuPreviewMaterials();
  owners.push(materials);
  const bounds = { x: -8, y: -12, width: 32, height: 24 };
  const paint = vi.fn((context: CanvasRenderingContext2D) => context.fillRect(0, 0, 2, 2));
  return { materials, bounds, paint };
}
function canvas(layer: { source: unknown }) {
  if (!(layer.source instanceof HTMLCanvasElement)) throw new Error('Expected mask canvas.');
  return layer.source;
}
it('shares immutable matching mask pixels and cache revision until owner disposal', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'coverage', f.paint);
  const second = f.materials.sourceMask(document, { ...f.bounds }, 'coverage', f.paint);
  expect(second.layer.source).toBe(first.layer.source);
  expect(second.layer.cache).toEqual(first.layer.cache);
  expect(first.layer.cache?.key).toBe('native-source-mask');
  expect(first.layer.rect).toEqual(f.bounds);
  expect(canvas(first.layer).width).toBe(32);
  expect(f.paint).toHaveBeenCalledTimes(1);
  first.release();
  first.release();
  second.release();
  expect(canvas(first.layer).width).toBe(32);
  f.materials.dispose();
  expect(canvas(first.layer).width).toBe(0);
});
it('uses request-owned uncached pixels for a different key while the mask is borrowed', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'first', f.paint);
  const fallback = f.materials.sourceMask(document, f.bounds, 'second', f.paint);
  expect(fallback.layer.source).not.toBe(first.layer.source);
  expect(fallback.layer.cache).toBeUndefined();
  expect(canvas(first.layer).width).toBe(32);
  fallback.release();
  fallback.release();
  expect(canvas(fallback.layer).width).toBe(0);
  const hit = f.materials.sourceMask(document, f.bounds, 'first', f.paint);
  expect(hit.layer.source).toBe(first.layer.source);
  first.release();
  hit.release();
});
it('replaces idle coverage atomically and advances persistent revisions', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'first', f.paint);
  first.release();
  const second = f.materials.sourceMask(document, f.bounds, 'second', f.paint);
  expect(second.layer.source).not.toBe(first.layer.source);
  expect(canvas(first.layer).width).toBe(0);
  expect(second.layer.cache?.revision).not.toBe(first.layer.cache?.revision);
  second.release();
});
it('keeps the completed idle entry when replacement painting fails', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'first', f.paint);
  first.release();
  let failed: HTMLCanvasElement | undefined;
  expect(() =>
    f.materials.sourceMask(document, f.bounds, 'second', (context) => {
      failed = context.canvas;
      throw new Error('paint failed');
    })
  ).toThrow('paint failed');
  expect(failed?.width).toBe(0);
  const hit = f.materials.sourceMask(document, f.bounds, 'first', f.paint);
  expect(hit.layer.source).toBe(first.layer.source);
  expect(hit.layer.cache).toEqual(first.layer.cache);
  expect(f.paint).toHaveBeenCalledTimes(1);
  hit.release();
});
it('does not reuse coverage across changed bounds or owner documents', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'same', f.paint);
  first.release();
  const moved = f.materials.sourceMask(document, { ...f.bounds, x: 1 }, 'same', f.paint);
  expect(moved.layer.source).not.toBe(first.layer.source);
  moved.release();
  const otherDocument = document.implementation.createHTMLDocument();
  const other = f.materials.sourceMask(otherDocument, { ...f.bounds, x: 1 }, 'same', f.paint);
  expect(other.layer.source).not.toBe(moved.layer.source);
  other.release();
});
it('retains both shared borrows through disposal and rejects subsequent requests', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'same', f.paint);
  const second = f.materials.sourceMask(document, f.bounds, 'same', f.paint);
  f.materials.dispose();
  f.materials.dispose();
  expect(() => f.materials.sourceMask(document, f.bounds, 'same', f.paint)).toThrow();
  expect(canvas(first.layer).width).toBe(32);
  first.release();
  first.release();
  expect(canvas(first.layer).width).toBe(32);
  second.release();
  expect(canvas(first.layer).width).toBe(0);
});
it('keeps busy fallback pixels alive through owner disposal until their own release', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'first', f.paint);
  const fallback = f.materials.sourceMask(document, f.bounds, 'second', f.paint);
  f.materials.dispose();
  first.release();
  expect(canvas(fallback.layer).width).toBe(32);
  fallback.release();
  expect(canvas(fallback.layer).width).toBe(0);
});
it('snapshots caller bounds so later mutation cannot change retained coverage', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'same', f.paint);
  f.bounds.x = 99;
  expect(first.layer.rect.x).toBe(-8);
  const other = f.materials.sourceMask(document, f.bounds, 'same', f.paint);
  expect(other.layer.source).not.toBe(first.layer.source);
  first.release();
  other.release();
});

it('clears a failed allocation without losing completed idle coverage', () => {
  const f = fixture();
  const first = f.materials.sourceMask(document, f.bounds, 'first', f.paint);
  first.release();
  const failed: HTMLCanvasElement[] = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementationOnce(function (
    this: HTMLCanvasElement
  ) {
    failed.push(this);
    return null;
  });
  expect(() => f.materials.sourceMask(document, f.bounds, 'second', f.paint)).toThrow();
  expect(failed[0]?.width).toBe(0);
  const hit = f.materials.sourceMask(document, f.bounds, 'first', f.paint);
  expect(hit.layer.source).toBe(first.layer.source);
  hit.release();
});

it('retains source decoration independently from coverage and drains both borrowed materials', () => {
  const f = fixture();
  const mask = f.materials.sourceMask(document, f.bounds, 'geometry', f.paint);
  const first = f.materials.sourceDecoration(document, f.bounds, 'geometry', f.paint);
  const second = f.materials.sourceDecoration(document, f.bounds, 'geometry', f.paint);
  expect(first.layer.source).not.toBe(mask.layer.source);
  expect(second.layer.source).toBe(first.layer.source);
  expect(second.layer.cache?.revision).toBe(first.layer.cache?.revision);
  expect(first.layer.cache?.key).toBe('native-source-decoration');
  expect(f.paint).toHaveBeenCalledTimes(2);
  f.materials.dispose();
  expect(canvas(first.layer).width).toBe(32);
  mask.release();
  first.release();
  expect(canvas(first.layer).width).toBe(32);
  second.release();
  expect(canvas(first.layer).width).toBe(0);
  expect(canvas(mask.layer).width).toBe(0);
});

it('retains source header pixels by image identity, document, bounds, and key', () => {
  const f = fixture();
  const bounds = { x: 0, y: 0, width: 64, height: 16 };
  const imageA = document.createElement('img');
  const imageB = document.createElement('img');
  const first = f.materials.sourceHeader(document, bounds, 'header-key', f.paint, imageA);
  const matching = f.materials.sourceHeader(document, { ...bounds }, 'header-key', f.paint, imageA);
  expect(matching.layer.source).toBe(first.layer.source);
  expect(matching.layer.cache).toEqual(first.layer.cache);
  expect(first.layer.cache?.key).toBe('native-header');
  expect(canvas(first.layer).width).toBe(64);
  expect(canvas(first.layer).height).toBe(16);
  expect(f.paint).toHaveBeenCalledTimes(1);
  first.release();
  matching.release();
  expect(canvas(first.layer).width).toBe(64);

  const differentImage = f.materials.sourceHeader(document, bounds, 'header-key', f.paint, imageB);
  expect(differentImage.layer.source).not.toBe(first.layer.source);
  expect(differentImage.layer.cache?.revision).not.toBe(first.layer.cache?.revision);
  expect(canvas(first.layer).width).toBe(0);
  differentImage.release();

  const otherDocument = document.implementation.createHTMLDocument();
  const differentDoc = f.materials.sourceHeader(
    otherDocument,
    bounds,
    'header-key',
    f.paint,
    imageB
  );
  expect(differentDoc.layer.source).not.toBe(differentImage.layer.source);
  expect(differentDoc.layer.cache?.revision).not.toBe(differentImage.layer.cache?.revision);
  expect(canvas(differentImage.layer).width).toBe(0);
  differentDoc.release();

  const differentKey = f.materials.sourceHeader(
    otherDocument,
    bounds,
    'header-key-2',
    f.paint,
    imageB
  );
  expect(differentKey.layer.source).not.toBe(differentDoc.layer.source);
  expect(differentKey.layer.cache?.revision).not.toBe(differentDoc.layer.cache?.revision);
  differentKey.release();

  f.materials.dispose();
  expect(canvas(differentKey.layer).width).toBe(0);
  expect(() => f.materials.sourceHeader(document, bounds, 'header-key', f.paint, imageA)).toThrow();
});

it('keeps retained source header immutable across concurrent distinct borrows and drains on disposal', () => {
  const f = fixture();
  const bounds = { x: 0, y: 0, width: 64, height: 16 };
  const imageA = document.createElement('img');
  const imageB = document.createElement('img');
  const retained = f.materials.sourceHeader(document, bounds, 'header-a', f.paint, imageA);
  const concurrent = f.materials.sourceHeader(document, bounds, 'header-b', f.paint, imageB);
  expect(concurrent.layer.source).not.toBe(retained.layer.source);
  expect(retained.layer.cache?.key).toBe('native-header');
  expect(concurrent.layer.cache).toBeUndefined();
  expect(canvas(retained.layer).width).toBe(64);
  expect(canvas(concurrent.layer).width).toBe(64);

  f.materials.dispose();
  expect(canvas(retained.layer).width).toBe(64);
  expect(canvas(concurrent.layer).width).toBe(64);
  retained.release();
  expect(canvas(retained.layer).width).toBe(0);
  expect(canvas(concurrent.layer).width).toBe(64);
  concurrent.release();
  expect(canvas(concurrent.layer).width).toBe(0);
});
