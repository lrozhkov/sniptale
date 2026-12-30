// @vitest-environment jsdom
import { FabricImage, getEnv } from 'fabric';
import { expect, it } from 'vitest';
import { readLayerMaskAlpha } from '../objects/layer-mask';
import { executeRasterCompute } from './compute';
import { beginMaskStroke, preparePixelMask, restorePixelMasks } from './mask-pixels';

it('round trips grayscale coverage through the worker and rejects missing or substituted coverage', async () => {
  const canvas = getEnv().document.createElement('canvas');
  canvas.width = 4;
  canvas.height = 1;
  const image = new FabricImage(canvas);
  const bytes = new Uint8Array([0, 5, 199, 255]);
  const command = { kind: 'encode-mask', coverage: bytes, width: 4, height: 1 };
  const result = await executeRasterCompute(command);
  if (result.kind !== 'mask-png') throw new Error('Expected PNG');
  const mask = structuredClone(preparePixelMask(4, 1, bytes, result.dataUrl));
  image.sniptaleLayerMask = mask;
  const bounds = { x: 0, y: 0, width: 4, height: 1 };
  expect(() => readLayerMaskAlpha(mask, bounds)).toThrow('unavailable');
  await restorePixelMasks(image);
  expect(readLayerMaskAlpha(mask, bounds)).toEqual(bytes);
  expect([...readLayerMaskAlpha({ ...mask, inverted: true }, bounds)]).toEqual([255, 250, 56, 0]);
  await expect(executeRasterCompute({ ...command, height: 2 })).rejects.toThrow();
  image.sniptaleLayerMask = {
    ...mask,
    shape: { ...mask.shape, bitmap: { ...mask.shape.bitmap, width: 1 } },
  };
  await expect(restorePixelMasks(image)).rejects.toThrow();
  image.dispose();
});

it('paints pinned inverted masks in source coordinates once per gesture without editing hidden crop pixels', () => {
  const image = new FabricImage(getEnv().document.createElement('canvas'));
  const mask = preparePixelMask(
    4,
    1,
    new Uint8Array([255, 255, 255, 0]),
    'data:image/png;base64,QUJDRA=='
  );
  mask.shape.matrix[4] = 1;
  mask.inverted = true;
  const geometry = {
    width: 4,
    height: 1,
    crop: { x: 2, y: 0, width: 2, height: 1 },
    periodic: false,
    sourceToScene: [1, 0, 0, 1, 0, 0] as const,
  };
  const stroke = beginMaskStroke(image, mask, geometry, {
    show: true,
    opacity: 0.5,
    diameter: 2,
    hardness: 1,
  });
  for (const x of [2.5, 2.5, 3.5, 2.5]) stroke.add({ x, y: 0.5 });
  expect(stroke.finish()).toEqual(new Uint8Array([255, 128, 128, 0]));
  stroke.cancel();
  expect([...readLayerMaskAlpha(mask, geometry.crop)]).toEqual([0, 0]);
  image.dispose();
});
