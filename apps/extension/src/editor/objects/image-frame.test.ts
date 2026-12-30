// @vitest-environment jsdom
import { FabricImage, Group } from 'fabric';
import { expect, it, vi } from 'vitest';
import { DEFAULT_EDITOR_IMAGE_SETTINGS } from '../../features/editor/document/constants';
import { EDITOR_IMAGE_BLEND_MODES } from '../../features/editor/document/image-composition';
import { applyImageSettings, copyImagePresentation, restoreImagePresentation } from './image-style';
import { attachBrowserHeaderToImage } from './image-frame';

import { createLayerMaskFixture } from '../../composition/persistence/document-assets/test-support';
const mask = createLayerMaskFixture();

it('masks only the image underneath a browser header and refreshes the accepted plane', () => {
  const source = surface(20);
  source.fillStyle = '#ff0000';
  source.fillRect(0, 0, 20, 20);
  source.clearRect(4, 4, 1, 1);
  const header = surface(20);
  header.fillStyle = '#00ff00';
  header.fillRect(0, 0, 20, 20);
  const object = new FabricImage(source.canvas, { left: 24, top: 24, objectCaching: false });
  object.sniptaleType = 'source-image';
  object.sniptaleLayerMask = mask;
  restoreImagePresentation(object);
  attachBrowserHeaderToImage(object, header.canvas, 4);
  function paint() {
    const ctx = background();
    object.render(ctx);
    return (x: number, y: number) => [...ctx.getImageData(x, y, 1, 1).data];
  }
  const first = paint();
  const behind = [84, 135, 181, 255];
  expect(first(30, 12)).toEqual([0, 255, 0, 255]);
  expect(first(16, 16)).toEqual([255, 0, 0, 255]);
  expect(first(18, 18)).toEqual(behind);
  expect(first(30, 16)).toEqual(behind);
  object.sniptaleLayerMask = { ...mask, inverted: true };
  const second = paint();
  expect(second(16, 16)).toEqual(behind);
  expect(second(30, 16)).toEqual([255, 0, 0, 255]);
  object.sniptaleLayerMask = { ...mask, enabled: false };
  expect(paint()(30, 16)).toEqual([255, 0, 0, 255]);
  const draft = new FabricImage(source.canvas);
  copyImagePresentation(object, draft);
  expect(draft.sniptaleLayerMask).toEqual(object.sniptaleLayerMask);
});

function surface(size: number) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  return canvas.getContext('2d')!;
}

function background() {
  const ctx = surface(48);
  ctx.fillStyle = '#5487b5';
  ctx.fillRect(0, 0, 48, 48);
  return ctx;
}

function pixels(ctx: CanvasRenderingContext2D) {
  return ctx.getImageData(0, 0, 48, 48).data;
}

it('blends each complete image and frame once against the actual background at both opacities', () => {
  const source = surface(20);
  source.fillStyle = '#5487b5';
  source.fillRect(0, 0, 15, 20);
  const image = new FabricImage(source.canvas, { left: 24, top: 24 });
  image.sniptaleType = 'image';
  const style = {
    ...DEFAULT_EDITOR_IMAGE_SETTINGS,
    radius: 3,
    shadow: 35,
    strokeColor: '#f37e08',
    strokeWidth: 3,
  };
  applyImageSettings(image, { ...style, opacity: 1 });
  const flattened = surface(48);
  image.render(flattened);
  for (const opacity of [1, 0.5]) {
    for (const mode of EDITOR_IMAGE_BLEND_MODES) {
      image.globalCompositeOperation = mode;
      applyImageSettings(image, { ...style, opacity });
      const actual = background();
      const expected = background();
      image.render(actual);
      expected.save();
      expected.globalCompositeOperation = mode;
      expected.globalAlpha = opacity;
      expected.drawImage(flattened.canvas, 0, 0);
      expected.restore();
      actual.fillStyle = '#db1d22';
      expected.fillStyle = '#db1d22';
      actual.fillRect(0, 0, 5, 5);
      expected.fillRect(0, 0, 5, 5);
      const observed = pixels(actual);
      const reference = pixels(expected);
      if (mode === 'source-over' && opacity === 1) {
        // The unchanged direct path rounds antialiased edges once less than the reference.
        const maxDelta = observed.reduce(
          (max, value, index) => Math.max(max, Math.abs(value - reference[index]!)),
          0
        );
        expect(maxDelta).toBeLessThanOrEqual(1);
      } else {
        expect(observed, `${mode} ${opacity}`).toEqual(reference);
      }
      expect(actual.globalAlpha).toBe(1);
      expect(actual.globalCompositeOperation).toBe('source-over');
    }
  }
});

it('reuses a masked plane and releases it on return to direct rendering', () => {
  const source = surface(20).canvas;
  const image = new FabricImage(source, { left: 24, top: 24, objectCaching: false });
  image.sniptaleType = 'image';
  image.sniptaleLayerMask = mask;
  restoreImagePresentation(image);
  const ctx = background();
  const draws = vi.spyOn(ctx, 'drawImage');
  const paint = () => {
    draws.mockClear();
    image.render(ctx);
    const plane = draws.mock.calls[0]?.[0];
    if (!(plane instanceof HTMLCanvasElement)) throw new Error('Expected the image plane');
    return plane;
  };
  try {
    const first = paint();
    expect(first).not.toBe(source);
    expect(paint()).toBe(first);
    image.sniptaleLayerMask = { ...mask, enabled: false };
    expect(paint()).toBe(source);
    expect(first.width).toBe(0);
    expect(image).not.toHaveProperty('sniptaleJoinedPlane.key');
    image.sniptaleLayerMask = mask;
    const restored = paint();
    expect(restored.width).toBe(20);
    delete image.sniptaleLayerMask;
    expect(paint()).toBe(source);
    expect(restored.width).toBe(0);
    expect(image).not.toHaveProperty('sniptaleJoinedPlane.key');
    expect(source.width).toBe(20);
  } finally {
    draws.mockRestore();
    image.dispose();
  }
});

it('keeps plain images on the direct path and restores nested frame and browser header renderers', () => {
  const bitmap = surface(10);
  const image = new FabricImage(bitmap.canvas, { left: 24, top: 24 });
  image.sniptaleType = 'image';
  image.globalCompositeOperation = 'difference';
  applyImageSettings(image, { ...DEFAULT_EDITOR_IMAGE_SETTINGS, strokeWidth: 0, shadow: 0 });
  const output = background();
  const images = vi.spyOn(output, 'drawImage');
  image.render(output);
  expect(images.mock.calls[0]?.[0]).toBe(bitmap.canvas);
  const copy = new FabricImage(bitmap.canvas, { left: 24, top: 24 });
  image.sniptaleType = 'source-image';
  const header = surface(10);
  header.fillStyle = 'white';
  header.fillRect(0, 0, 10, 10);
  attachBrowserHeaderToImage(image, header.canvas, 4);
  copyImagePresentation(image, copy);
  copy.render(output);
  expect(output.getImageData(24, 17, 1, 1).data[0]).toBe(171);
  const restored = new FabricImage(bitmap.canvas, { left: 24, top: 24 });
  restored.sniptaleType = 'image';
  restored.sniptaleImageStrokeWidth = 3;
  const group = new Group([restored]);
  group.sniptaleType = 'group';
  const original = restored._render;
  restoreImagePresentation(group);
  expect(restored._render).not.toBe(original);
});
