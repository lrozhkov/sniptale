// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import type { LayerMask } from '../../features/editor/document/layer-mask';
import { FabricImage } from 'fabric';
import { createCanvas, loadImage } from 'canvas';
import { layerMaskPreviews, paintLayerMask, readLayerMaskAlpha } from './layer-mask';
import { invalidateImagePlane } from './image-frame';
import { createLayerMaskFixture } from '../../composition/persistence/document-assets/test-support';
const mask = createLayerMaskFixture();

it('reads full-grid coverage through crop and inversion and preserves fractional edge alpha', () => {
  const bounds = { x: 8, y: 4, width: 4, height: 1 };
  expect([...readLayerMaskAlpha(mask, bounds)]).toEqual([255, 255, 0, 0]);
  expect([...readLayerMaskAlpha({ ...mask, inverted: true }, bounds)]).toEqual([0, 0, 255, 255]);
  expect([...readLayerMaskAlpha({ ...mask, enabled: false }, bounds)]).toEqual([
    255, 255, 255, 255,
  ]);
  const shifted: LayerMask = { ...mask, shape: { ...mask.shape, matrix: [1, 0, 0, 1, 5.5, 10] } };
  const alpha = readLayerMaskAlpha(shifted, bounds);
  expect(alpha[2]).toBeGreaterThan(0);
  expect(alpha[2]).toBeLessThan(255);
  expect(readLayerMaskAlpha({ ...shifted, inverted: true }, bounds)[2]).toBe(255 - alpha[2]!);
});

it('isolates coverage tiles and refuses to expose an image on allocation failure', () => {
  const bounds = { x: 0, y: 0, width: 2050, height: 1 };
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.canvas.width = bounds.width;
  ctx.canvas.height = 1;
  ctx.fillRect(0, 0, bounds.width, 1);
  paintLayerMask(ctx, { ...mask, inverted: true }, bounds, 0);
  expect(ctx.getImageData(1, 0, 1, 1).data[3]).toBe(0);
  for (const x of [20, 2047, 2048, 2049]) expect(ctx.getImageData(x, 0, 1, 1).data[3]).toBe(255);
  const surface = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValueOnce(null);
  try {
    expect(() => readLayerMaskAlpha(mask, bounds)).toThrow('coverage');
  } finally {
    surface.mockRestore();
  }
});

it('keeps content and mask previews independent through inversion, cropping and a blocked read', async () => {
  const bitmap = document.createElement('canvas');
  bitmap.width = bitmap.height = 20;
  const fill = bitmap.getContext('2d')!;
  fill.fillStyle = '#ff0000';
  fill.fillRect(0, 0, 20, 20);
  const image = new FabricImage(bitmap);
  const read = async (data: string | null) => {
    if (!data) throw new Error('Missing layer preview');
    const ctx = createCanvas(32, 32).getContext('2d');
    ctx.drawImage(await loadImage(data), 0, 0);
    return [5, 26].map((x) => [...ctx.getImageData(x, 16, 1, 1).data]);
  };
  const red = [255, 0, 0, 255];
  const white = [255, 255, 255, 255];
  const black = [0, 0, 0, 255];
  try {
    const first = layerMaskPreviews(image, mask);
    expect(layerMaskPreviews(image, mask)).toBe(first);
    invalidateImagePlane(image);
    const rebuilt = layerMaskPreviews(image, mask);
    expect(rebuilt).not.toBe(first);
    expect(rebuilt.content).toEqual(first.content);
    expect(layerMaskPreviews(image, mask)).toBe(rebuilt);
    expect(await read(first.content)).toEqual([red, red]);
    expect(await read(first.mask)).toEqual([white, black]);
    const inverse = layerMaskPreviews(image, { ...mask, inverted: true });
    expect(await read(inverse.mask)).toEqual([black, white]);
    expect(inverse.content).toBe(first.content);
    image.set({ cropX: 10, width: 10 });
    const cropped = layerMaskPreviews(image, mask);
    expect(cropped.mask).not.toBe(first.mask);
    const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementationOnce(() => {
      throw new Error('Canvas blocked');
    });
    try {
      expect(layerMaskPreviews(image, { ...mask, inverted: true })).toMatchObject({
        content: null,
        mask: null,
      });
    } finally {
      encode.mockRestore();
    }
    expect(layerMaskPreviews(image, { ...mask, feather: 1 }).mask).toMatch(/^data:image\/png/);
  } finally {
    image.dispose();
  }
});

it('clips only the image plane and leaves the header intact with or without a mask', () => {
  const bitmap = document.createElement('canvas');
  bitmap.width = 20;
  bitmap.height = 24;
  const content = bitmap.getContext('2d')!;
  content.fillRect(0, 0, 20, 24);
  const bounds = { x: 0, y: 0, width: 20, height: 20 };
  const alpha = (x: number, y: number) => content.getImageData(x, y, 1, 1).data[3];
  paintLayerMask(content, { ...mask, enabled: false }, bounds, 4);
  expect(alpha(16, 10)).toBe(255);
  paintLayerMask(content, mask, bounds, 4);
  expect(alpha(16, 2)).toBe(255);
  expect(alpha(2, 10)).toBe(255);
  expect(alpha(16, 10)).toBe(0);
  expect(content.globalCompositeOperation).toBe('source-over');
});
