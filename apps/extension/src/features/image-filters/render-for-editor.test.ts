import { afterEach, expect, it, vi } from 'vitest';
import { createSourceImageFilter } from './contract';
import { applySourceImageFilters } from './reference';
import { renderSourceFiltersForEditor } from './render-for-editor';

afterEach(() => vi.unstubAllGlobals());

it('filters a small static vignette without spinning up the GPU', async () => {
  const requestAdapter = vi.fn();
  vi.stubGlobal('navigator', { gpu: { requestAdapter } });
  const pixels = new Uint8ClampedArray(16 * 16 * 4).fill(200);
  const image: ImageData = { width: 16, height: 16, data: pixels, colorSpace: 'srgb' };
  const stack = { version: 1 as const, filters: [createSourceImageFilter('vignette', 'test')] };
  expect(await renderSourceFiltersForEditor(image, stack)).toEqual(
    applySourceImageFilters(pixels, 16, 16, stack)
  );
  expect(requestAdapter).not.toHaveBeenCalled();
});

it.each(['blur', 'large vignette'] as const)('leaves %s to the static renderer', async (kind) => {
  const requestAdapter = vi.fn(async () => null);
  vi.stubGlobal('navigator', { gpu: { requestAdapter } });
  const width = kind === 'blur' ? 16 : 2049;
  const height = kind === 'blur' ? 16 : 1024;
  const pixels = new Uint8ClampedArray(width * height * 4).fill(200);
  const image: ImageData = { width, height, data: pixels, colorSpace: 'srgb' };
  const filter = createSourceImageFilter(kind === 'blur' ? 'blur' : 'vignette', 'test');
  const stack = { version: 1 as const, filters: [filter] };
  const result = await renderSourceFiltersForEditor(image, stack);
  expect(result).toHaveLength(pixels.length);
  expect(requestAdapter).toHaveBeenCalledOnce();
});
