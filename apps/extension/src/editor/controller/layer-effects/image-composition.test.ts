// @vitest-environment jsdom
import { Canvas, FabricImage, Group, Rect } from 'fabric';
import { afterEach, expect, it, vi } from 'vitest';
import { DEFAULT_EDITOR_FRAME_SETTINGS } from '../../../features/editor/document/constants';
import { createRasterPreview } from '../../raster-editing/preview';
import { collectLayers } from '../document/layers';
import { runEditorDocumentTransition } from '../history/transition-queue';
import { beginEditorImageComposition } from './image-composition';

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0)) await dispose();
});

function fixture(source = false) {
  const canvas = new Canvas(undefined, { width: 8, height: 8, renderOnAddRemove: false });
  const overlay = createRasterPreview(canvas);
  cleanup.push(() => {
    overlay.dispose();
    return canvas.dispose();
  });
  const bitmap = document.createElement('canvas');
  bitmap.width = bitmap.height = 8;
  const ctx = bitmap.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 8, 8);
  const image = new FabricImage(bitmap, { left: 4, top: 4 });
  image.sniptaleId = 'image';
  image.sniptaleType = source ? 'source-image' : 'image';
  image.sniptaleRole = source ? 'source' : 'annotation';
  const base = new Rect({ left: 4, top: 4, width: 8, height: 8, fill: 'white' });
  base.sniptaleId = 'base';
  base.sniptaleType = 'shape';
  const group = new Group([image], { objectCaching: false });
  group.sniptaleId = 'group';
  group.sniptaleType = 'group';
  group.sniptaleRole = 'annotation';
  canvas.add(base, group);
  canvas.setActiveObject(base);
  let token = 0;
  const context = {
    canvas,
    commitHistory: vi.fn(),
    syncRuntimeState: vi.fn(),
    createLayerMutationToken: () => ++token,
    isLayerMutationTokenCurrent: (value: number) => token === value,
    prepareObject: vi.fn(),
    sendFrameObjectsToBack: vi.fn(),
    setSource: vi.fn(),
    source: null,
  };
  const scene = { getFrame: () => DEFAULT_EDITOR_FRAME_SETTINGS, updateFrame: vi.fn() };
  const begin = (id = 'image') => beginEditorImageComposition(context, id, scene, () => true);
  const sample = (ctx: CanvasRenderingContext2D) => ctx.getImageData(4, 4, 1, 1).data[0]!;
  return { canvas, base, image, group, begin, context, scene, sample };
}

it('blends the open child independently of selection and isolates opacity while dragging', () => {
  const { canvas, base, image, begin, context, sample } = fixture();
  begin()?.commit('difference');
  expect(image.globalCompositeOperation).toBe('difference');
  expect(base.globalCompositeOperation).toBe('source-over');
  expect(canvas.getActiveObject()).toBe(base);
  expect(collectLayers(canvas)[0]?.groupChildren?.[0]?.composition).toEqual({
    mode: 'difference',
    opacity: 1,
  });
  const drag = begin()!;
  drag.preview(0.75);
  drag.preview(0.5);
  canvas.renderAll();
  expect(sample(canvas.getContext())).toBeCloseTo(128, -1);
  expect(sample(canvas.toCanvasElement().getContext('2d')!)).toBe(0);
  expect(image.opacity).toBe(1);
  expect(context.commitHistory).toHaveBeenCalledOnce();
  drag.commit(0.5);
  drag.commit(0.2);
  expect(image.opacity).toBe(0.5);
  expect(image.sniptaleImageOpacity).toBe(0.5);
  expect(context.commitHistory).toHaveBeenCalledTimes(2);
  expect(context.syncRuntimeState).toHaveBeenCalledTimes(2);
  const cancelled = begin()!;
  cancelled.preview(0);
  cancelled.cancel();
  cancelled.commit(0);
  canvas.renderAll();
  expect(sample(canvas.getContext())).toBeCloseTo(128, -1);
  expect(context.commitHistory).toHaveBeenCalledTimes(2);
});

it('honors source content permission and keeps a legacy mode on opacity-only edits', () => {
  const { image, begin, scene, context } = fixture(true);
  image.sniptaleLocked = true;
  expect(begin()).toBeNull();
  image.sniptaleContentLocked = false;
  image.globalCompositeOperation = 'hue';
  begin()?.commit(0.35);
  expect(scene.updateFrame).toHaveBeenCalledWith(
    expect.objectContaining({ sourceImage: expect.objectContaining({ opacity: 0.35 }) })
  );
  expect(image.globalCompositeOperation).toBe('hue');
  expect(image.sniptaleLocked).toBe(true);
  const pending = begin()!;
  image.sniptaleContentLocked = true;
  pending.commit('multiply');
  expect(image.globalCompositeOperation).toBe('hue');
  expect(context.commitHistory).toHaveBeenCalledOnce();
});

it('refuses stale, replaced, hidden and malformed image edits without history', async () => {
  const { image, group, canvas, context, begin } = fixture();
  expect(begin('base')).toBeNull();
  image.sniptaleRole = 'background';
  expect(begin()).toBeNull();
  image.sniptaleRole = 'annotation';
  for (const value of ['hue', 'invalid', 'source-over', NaN, -1, 2, 1]) begin()?.commit(value);
  const invalid = begin()!;
  invalid.preview(NaN);
  invalid.commit(0);
  const expired = begin()!;
  context.createLayerMutationToken();
  expired.commit(0);
  const hidden = begin()!;
  group.visible = false;
  hidden.commit(0);
  expect(begin()).toBeNull();
  group.visible = true;
  group.sniptaleLocked = true;
  expect(collectLayers(canvas)[0]?.groupChildren?.[0]?.composition).toBeUndefined();
  group.sniptaleLocked = false;
  const beforeUndo = begin()!;
  const undo = runEditorDocumentTransition(canvas, async () => {});
  expect(begin()).toBeNull();
  await undo;
  beforeUndo.commit(0);
  const replaced = begin()!;
  const next = new FabricImage(document.createElement('canvas'));
  next.sniptaleId = 'image';
  next.sniptaleType = 'image';
  group.remove(image);
  group.add(next);
  replaced.commit(0);
  expect(next.opacity).toBe(1);
  expect(image.opacity).toBe(1);
  expect(context.commitHistory).not.toHaveBeenCalled();
});
