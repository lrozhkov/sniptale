// @vitest-environment jsdom
import { FabricImage } from 'fabric';
import { vi, it, expect } from 'vitest';
import { createLayerMaskFixture } from '../../../../composition/persistence/document-assets/test-support';
import { createEditorDocumentFixture } from '../../../document/page-session/document.test-support';
import { serializeCanvasObjects } from '../../document/serialization';
import { applyEditorRasterEffects } from '../../layer-effects/raster-effects';
import { createEditorSnapshotHistory } from '../../history';
import { EditorCanvas } from '../../../document/canvas-surface/render-region';
import { restoreImagePresentation } from '../../../objects/image-style';
import { bakeEditorControllerLayerEffects } from './effects';

vi.mock('fabric', async (original) => {
  const actual = await original<typeof import('fabric')>();
  return {
    ...actual,
    util: {
      ...actual.util,
      loadImage: async (data: string) => {
        const { loadImage, createCanvas } = await import('canvas');
        const source = await loadImage(data);
        const buffer = createCanvas(source.width, source.height).getContext('2d');
        buffer.drawImage(source, 0, 0);
        const decoded = document.createElement('canvas');
        decoded.width = source.width;
        decoded.height = source.height;
        const ctx = decoded.getContext('2d')!;
        const pixels = ctx.createImageData(decoded.width, decoded.height);
        pixels.data.set(buffer.getImageData(0, 0, source.width, source.height).data);
        ctx.putImageData(pixels, 0, 0);
        return decoded;
      },
    },
  };
});

function setup() {
  const canvas = new EditorCanvas(undefined, { renderOnAddRemove: false, width: 80, height: 80 });
  const bitmap = document.createElement('canvas');
  bitmap.width = bitmap.height = 20;
  bitmap.getContext('2d')!.fillRect(0, 0, 20, 20);
  const image = new FabricImage(bitmap, {
    cropX: 8,
    cropY: 2,
    width: 5,
    height: 14,
    left: 20,
    top: 26,
    angle: 16,
  });
  image.sniptaleRole = 'annotation';
  image.sniptaleType = 'image';
  image.sniptaleId = 'target';
  image.sniptaleEffects = [{ id: 'brightness', enabled: false, amount: 0.5 }];
  const mask = createLayerMaskFixture();
  image.sniptaleLayerMask = mask;
  const admit = vi.fn(() => true);
  canvas.add(image);
  canvas.setActiveObject(image);
  const controller = {
    canvas,
    source: null,
    commitHistory: vi.fn(),
    syncRuntimeState: vi.fn(),
    setSource: vi.fn(),
    prepareObject: vi.fn(),
    sendFrameObjectsToBack: vi.fn(),
    createLayerMutationToken: () => 1,
    isLayerMutationTokenCurrent: () => true,
  };
  const apply = () => bakeEditorControllerLayerEffects(controller, 'target', { mask, admit });
  return { canvas, controller, apply, image, admit, bitmap, mask };
}

it('commits native mask pixels once and keeps disabled effects, pose and crop', async () => {
  const { canvas, controller, apply, image, admit, bitmap } = setup();
  try {
    const pose = image.calcTransformMatrix().slice();
    restoreImagePresentation(image);
    canvas.renderAll();
    expect(image).toHaveProperty('sniptaleJoinedPlane.canvas.width', 5);
    await apply();
    expect(image).not.toHaveProperty('sniptaleJoinedPlane.key');
    canvas.renderAll();
    expect(image).not.toHaveProperty('sniptaleJoinedPlane.key');
    expect(admit).toHaveBeenCalledOnce();
    expect(image.sniptaleLayerMask).toBeUndefined();
    expect(image.sniptaleEffects).toEqual([{ id: 'brightness', enabled: false, amount: 0.5 }]);
    expect(image.sniptaleRasterState).toMatchObject({
      width: 20,
      height: 20,
      crop: { x: 8, y: 2, width: 5, height: 14 },
    });
    expect(image.calcTransformMatrix()).toEqual(pose);
    const result = image.getElement();
    expect(result).not.toBe(bitmap);
    if (!(result instanceof HTMLCanvasElement)) throw new Error('Expected the decoded mask result');
    const pixels = result.getContext('2d')!;
    expect([...pixels.getImageData(2, 10, 1, 1).data]).toEqual([0, 0, 0, 255]);
    expect([...pixels.getImageData(16, 10, 1, 1).data]).toEqual([0, 0, 0, 0]);
    expect(controller.commitHistory).toHaveBeenCalledOnce();
    expect(controller.syncRuntimeState).toHaveBeenCalledOnce();
  } finally {
    await canvas.dispose();
  }
});
it('does not replace the original or drop a mask on late admission refusal or a concurrent edit', async () => {
  const { canvas, controller, apply, image, admit, bitmap, mask } = setup();
  try {
    admit.mockReturnValueOnce(false);
    await expect(apply()).rejects.toThrow();
    expect(admit).toHaveBeenCalledOnce();
    expect(image.sniptaleLayerMask).toBe(mask);
    expect(image.getElement()).toBe(bitmap);
    const pending = apply();
    const newer = { ...mask, inverted: true };
    image.sniptaleLayerMask = newer;
    await expect(pending).rejects.toThrow();
    expect(admit).toHaveBeenCalledOnce();
    expect(image.sniptaleLayerMask).toBe(newer);
    expect(image.getElement()).toBe(bitmap);
    expect(controller.commitHistory).not.toHaveBeenCalled();
  } finally {
    await canvas.dispose();
  }
});

it.each([false, true])(
  'bakes only brightness without losing the mask or disabled filters (disabled filter: %s)',
  async (disabled) => {
    const { canvas, image, mask, controller } = setup();
    const filter = { id: 'invert' as const, enabled: false };
    const filterMask = createLayerMaskFixture();
    filterMask.shape.id = 'filter';
    image.sniptaleFilterMask = filterMask;
    const retained = disabled ? [filter] : [];
    try {
      applyEditorRasterEffects(image, [
        { id: 'brightness', amount: 0.1, enabled: true },
        ...retained,
      ]);
      const accepted = image.getElement();
      await expect(bakeEditorControllerLayerEffects(controller, 'target')).rejects.toThrow(
        'resource-limit'
      );
      expect(image.getElement()).toBe(accepted);
      expect(image.sniptaleFilterMask).toBe(filterMask);
      expect(controller.commitHistory).not.toHaveBeenCalled();
      const history = createEditorSnapshotHistory({
        ...createEditorDocumentFixture(),
        version: 8,
        canvasJson: serializeCanvasObjects(canvas),
      });
      await bakeEditorControllerLayerEffects({ ...controller, history }, 'target');
      expect(controller.commitHistory).toHaveBeenCalledOnce();
      expect(image.sniptaleEffects).toEqual(retained);
      expect(image.sniptaleFilterMask).toBe(filterMask);
      expect(image.sniptaleLayerMask).toBe(mask);
      applyEditorRasterEffects(image, [{ ...filter, enabled: true }]);
      const display = image.getElement();
      if (!(display instanceof HTMLCanvasElement)) throw new Error('Expected the projected filter');
      const pixels = display.getContext('2d')!;
      const adjusted = pixels.getImageData(16, 5, 1, 1).data[0]!;
      expect(adjusted).toBeGreaterThan(0);
      expect(pixels.getImageData(4, 5, 1, 1).data[0]).toBe(255 - adjusted);
    } finally {
      await canvas.dispose();
    }
  }
);

it('keeps the mask separate when baking an accepted correction and skips disabled corrections', async () => {
  const { canvas, controller, image, bitmap, mask, apply } = setup();
  try {
    await bakeEditorControllerLayerEffects(controller, 'target');
    expect(controller.commitHistory).not.toHaveBeenCalled();
    expect(image.getElement()).toBe(bitmap);
    image.sniptaleEffects = [{ id: 'brightness', enabled: true, amount: 0.5 }];
    restoreImagePresentation(image);
    canvas.renderAll();
    await expect(apply()).rejects.toThrow();
    expect(image).toHaveProperty('sniptaleJoinedPlane.canvas.width', 5);
    expect(image.sniptaleLayerMask).toBe(mask);
    expect(image.sniptaleEffects[0]?.enabled).toBe(true);
    expect(image.getElement()).toBe(bitmap);
    await bakeEditorControllerLayerEffects(controller, 'target');
    expect(image).not.toHaveProperty('sniptaleJoinedPlane.key');
    canvas.renderAll();
    expect(image).toHaveProperty('sniptaleJoinedPlane.canvas.width', 5);
    const baked = image.getElement();
    if (!(baked instanceof HTMLCanvasElement)) throw new Error('Expected the decoded raster');
    expect(baked).not.toBe(bitmap);
    expect(baked.getContext('2d')!.getImageData(16, 10, 1, 1).data[3]).toBe(255);
    expect(image.sniptaleLayerMask).toBe(mask);
    expect(image.sniptaleEffects).toEqual([]);
    expect(controller.commitHistory).toHaveBeenCalledOnce();
  } finally {
    await canvas.dispose();
  }
});

it('refuses mask application when encoding fails or the selected photo moves', async () => {
  const { canvas, controller, apply, image, admit, bitmap, mask } = setup();
  const encode = vi
    .spyOn(HTMLCanvasElement.prototype, 'toBlob')
    .mockImplementationOnce((done) => done(null));
  try {
    await expect(apply()).rejects.toThrow();
    expect(encode).toHaveBeenCalledOnce();
    const pending = apply();
    image.set({ left: image.left + 10 });
    await expect(pending).rejects.toThrow();
    expect(image.sniptaleLayerMask).toBe(mask);
    expect(image.getElement()).toBe(bitmap);
    expect(admit).not.toHaveBeenCalled();
    expect(controller.commitHistory).not.toHaveBeenCalled();
  } finally {
    encode.mockRestore();
    await canvas.dispose();
  }
});
