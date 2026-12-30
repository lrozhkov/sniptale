// @vitest-environment jsdom
import { FabricImage } from 'fabric';
import { expect, it } from 'vitest';
import { createLayerMaskFixture } from '../../../composition/persistence/document-assets/test-support';
import { projectPixelMask } from '../../objects/layer-mask';
import { applyMaskToSource, maskedFilterOutput } from './apply-layer-mask';
import { applyEditorRasterEffects } from './raster-effects';
import { createDefaultEditorRasterEffect } from './registry';

function setup() {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.canvas.width = 20;
  ctx.canvas.height = 20;
  ctx.fillStyle = 'rgba(255,0,0,0.5)';
  ctx.fillRect(0, 0, 20, 20);
  const image = new FabricImage(ctx.canvas, {
    cropX: 8,
    cropY: 5,
    width: 6,
    height: 8,
    opacity: 0.25,
    globalCompositeOperation: 'multiply',
  });
  const mask = createLayerMaskFixture();
  image.sniptaleLayerMask = mask;
  return { image, ctx, mask };
}
it('mixes transparent edges once and preserves both endpoints exactly', () => {
  const { image, ctx } = setup();
  const bitmap = { width: 20, height: 20, sniptaleLayerMaskData: ctx.canvas.toDataURL() };
  projectPixelMask(bitmap, new Uint8Array(400).fill(128).fill(0, 0, 1).fill(255, 2, 3));
  ctx.clearRect(3, 0, 1, 1);
  image.sniptaleFilterMask = {
    kind: 'pixel',
    version: 1,
    linked: true,
    enabled: true,
    inverted: false,
    feather: 0,
    shape: { matrix: [1, 0, 0, 1, 0, 0], bitmap },
  };
  const full = document.createElement('canvas').getContext('2d')!;
  full.canvas.width = full.canvas.height = 20;
  full.fillStyle = 'rgba(0,0,255,0.5)';
  full.fillRect(0, 0, 3, 1);
  const output = maskedFilterOutput(
    image,
    [{ id: 'invert', enabled: true }],
    full.canvas,
    image.sniptaleFilterMask
  );
  const at = (x: number) => [...output.getContext('2d')!.getImageData(x, 0, 1, 1).data];
  expect(at(0)).toEqual([...ctx.getImageData(0, 0, 1, 1).data]);
  expect(at(2)).toEqual([...full.getImageData(2, 0, 1, 1).data]);
  expect(at(1)[3]).toBe(at(0)[3]);
  expect(at(1)[0]).toBeGreaterThan(0);
  expect(at(1)[2]).toBeGreaterThan(0);
  expect(at(3)).toEqual([0, 0, 0, 0]);
});

it('keeps global brightness and the original interleaved filter order inside coverage', () => {
  const { image, mask } = setup();
  const brightness = createDefaultEditorRasterEffect('brightness');
  const gray = createDefaultEditorRasterEffect('grayscale');
  const grain = createDefaultEditorRasterEffect('grain');
  const vignette = createDefaultEditorRasterEffect('vignette');
  const at = (x: number) => {
    const canvas = image.getElement();
    if (!(canvas instanceof HTMLCanvasElement)) throw new Error('Expected projected pixels');
    return [...canvas.getContext('2d')!.getImageData(x, 12, 1, 1).data];
  };
  applyEditorRasterEffects(image, [brightness]);
  const adjusted = at(16);
  expect(adjusted[1]).toBeGreaterThan(0);
  for (const effects of [
    [gray, brightness, grain, vignette],
    [grain, vignette, brightness, gray],
  ]) {
    delete image.sniptaleFilterMask;
    applyEditorRasterEffects(image, effects);
    const full = at(4);
    image.sniptaleFilterMask = createLayerMaskFixture();
    applyEditorRasterEffects(image, effects);
    expect(at(4)).toEqual(full);
    expect(at(16)).toEqual(adjusted);
    expect(image.sniptaleLayerMask).toBe(mask);
  }
});

it('applies full native coverage without baking crop, opacity, blend or disabled filters', () => {
  const { image, ctx, mask } = setup();
  image.sniptaleEffects = [{ id: 'brightness', enabled: false, amount: 0.1 }];
  const at = (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
  const before = at(0, 0);
  applyMaskToSource(image, ctx, mask);
  expect(at(0, 0)).toEqual(before);
  expect(at(9, 19)).toEqual(before);
  expect(at(10, 5)).toEqual([0, 0, 0, 0]);
  expect(at(19, 19)).toEqual([0, 0, 0, 0]);
  expect(image.sniptaleEffects).toHaveLength(1);
  expect(image.globalCompositeOperation).toBe('multiply');
  expect(image.opacity).toBe(0.25);
});
it('leaves the source intact for inactive, stale or effect-dependent coverage', () => {
  const { image, ctx, mask } = setup();
  const before = ctx.canvas.toDataURL();
  expect(() => applyMaskToSource(image, ctx, { ...mask })).toThrow();
  mask.enabled = false;
  expect(() => applyMaskToSource(image, ctx, mask)).toThrow();
  mask.enabled = true;
  image.sniptaleEffects = [{ id: 'brightness', enabled: true, amount: 0.1 }];
  expect(() => applyMaskToSource(image, ctx, mask)).toThrow();
  expect(ctx.canvas.toDataURL()).toBe(before);
});
