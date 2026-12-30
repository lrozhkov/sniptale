// @vitest-environment jsdom
import { ActiveSelection, FabricImage, Rect, Group } from 'fabric';
import { expect, it, vi } from 'vitest';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { createEditorDocumentFixture } from '../../document/page-session/document.test-support';
import { parseImportedEditorDocument } from '../../document/file-actions/import-session';
import { beginImageMove } from '../../document/canvas-surface/layer-mask-transform';
import { EditorCanvas } from '../../document/canvas-surface/render-region';
import { createEditorDrawingFabricObject } from '../../drawing/object/vector';
import { serializeCanvasObjects } from '../document/serialization';
import {
  createEditorSnapshotHistory,
  pushEditorSnapshotHistory,
  undoEditorSnapshot,
  redoEditorSnapshot,
} from '../history';
import { applyEditorRasterEffects } from '../layer-effects/raster-effects';
import { getCreateMaskAction, getLayerMaskActions, getFilterMaskActions } from './layer-mask';
import { nudgeLayerMask, leaveMaskEdit } from './layer-mask-edit';
import { mountEditorRasterRuntime } from '../../raster-editing/runtime';
import { createRasterTargetAdapter } from '../../raster-editing/adapters';
import { executeRasterCompute } from '../../raster-editing/compute';
import { resizeLayerObject } from './state/resize';

vi.mock('../../../platform/i18n', () => ({ translate: (key: string) => key }));
vi.mock('@sniptale/ui/product-feedback/toast-service', () => ({ showToast: vi.fn() }));

function setup(nested = false, cropX = 0) {
  const canvas = new EditorCanvas(undefined, {
    width: 240,
    height: 130,
    renderOnAddRemove: false,
    preserveObjectStacking: true,
  });
  const bitmap = document.createElement('canvas');
  bitmap.width = cropX ? 4096 : 100;
  bitmap.height = 80;
  bitmap.getContext('2d')!.fillRect(0, 0, bitmap.width, 80);
  const image = new FabricImage(bitmap, {
    left: 70,
    top: 60,
    width: 100,
    cropX,
    objectCaching: false,
  });
  image.sniptaleId = 'image';
  image.sniptaleRole = 'annotation';
  image.sniptaleType = 'image';
  const shape = createEditorDrawingFabricObject(
    {
      id: 'circle',
      kind: 'ellipse',
      bounds: { x: 40, y: 30, width: 42, height: 40 },
      color: '#123',
      width: 2,
      fillColor: null,
    },
    1
  );
  shape.opacity = 0.3;
  const other = new Rect({ width: 8, height: 8 });
  other.sniptaleId = 'other';
  const objects = [shape, other, image];
  if (nested) {
    const group = new Group(objects, { angle: 20 });
    group.sniptaleId = 'container';
    group.sniptaleType = 'group';
    group.sniptaleRole = 'annotation';
    canvas.add(group);
    canvas.enterSelectionGroup(group);
  } else canvas.add(...objects);
  const snapshot = () => ({
    ...createEditorDocumentFixture(),
    version: image.sniptaleFilterMask
      ? (8 as const)
      : image.sniptaleLayerMask?.kind === 'pixel'
        ? (7 as const)
        : image.sniptaleLayerMask
          ? (6 as const)
          : (2 as const),
    canvasJson: serializeCanvasObjects(canvas),
  });
  const history = createEditorSnapshotHistory(snapshot());
  const controller = {
    canvas,
    source: null,
    history,
    layerMutationToken: 0,
    activeTool: 'select' as const,
    prepareObject: vi.fn(),
    switchToSelectTool: vi.fn(),
    commitHistory: vi.fn(() =>
      pushEditorSnapshotHistory({ history, muted: false, exportDocument: snapshot })
    ),
    syncRuntimeState: vi.fn(),
    withHistoryMuted: <T>(fn: () => T) => fn(),
  };
  canvas.setActiveObject(new ActiveSelection([image, shape], { canvas }));
  const bake = vi.fn();
  const actions = () => getLayerMaskActions(controller, bake, image.sniptaleId)!;
  return { image, shape, canvas, history, snapshot, controller, actions, bake };
}

it('copies a contour independently and never rerolls accepted noise on mask edits', async () => {
  const { image, canvas, controller, snapshot } = setup();
  const actions = () => getFilterMaskActions(controller, 'image')!;
  try {
    expect(getCreateMaskAction(controller)!()).toBe(true);
    const layer = image.sniptaleLayerMask!;
    expect(actions()).toBeNull();
    applyEditorRasterEffects(image, [{ id: 'noise', noise: 120, enabled: true }]);
    const full = image.getElement();
    expect(actions().copy!()).toBe(true);
    const copy = actions().mask!;
    expect(parseImportedEditorDocument(JSON.stringify(snapshot())).version).toBe(8);
    if (copy.kind !== 'vector' || layer.kind !== 'vector') throw new Error('Expected two contours');
    expect(copy.shape.id).not.toBe(layer.shape.id);
    expect(copy.linked).toBe(true);
    expect(image.getElement()).not.toBe(full);
    const stale = actions();
    expect(actions().change({ inverted: true })).toBe(true);
    expect(stale.remove()).toBe(false);
    expect(image.sniptaleLayerMask).toBe(layer);
    expect(layer.inverted).toBe(false);
    expect(actions().change({ enabled: false })).toBe(true);
    expect(image.getElement()).toBe(full);
    expect(actions().change({ enabled: true })).toBe(true);
    expect(image._filteredEl).toBe(full);
    applyEditorRasterEffects(image, []);
    expect(actions().mask?.inverted).toBe(true);
    expect(actions().remove()).toBe(true);
    expect(actions()).toBeNull();
  } finally {
    await canvas.dispose();
  }
});

it('rejects stale pixel selections and never detaches a bitmap as a shape', async () => {
  const { image, canvas, controller, actions, snapshot } = setup();
  canvas.discardActiveObject();
  canvas.setActiveObject(image);
  const adapter = createRasterTargetAdapter({
    canvas: () => canvas,
    frame: () => snapshot().frame,
    documentBounds: () => ({ x: 0, y: 0, width: 160, height: 130 }),
    prepareObject: vi.fn(),
    commitNative: vi.fn(),
    publishBackground: async () => false,
    flipObject: async () => {},
  });
  const runtime = mountEditorRasterRuntime({
    canvas,
    adapter,
    createCompute: () => ({ run: executeRasterCompute, cancel: vi.fn(), dispose: vi.fn() }),
  });
  try {
    runtime.enterEditing();
    expect(getCreateMaskAction(controller)).toBeNull();
    runtime.selectAll();
    expect(getCreateMaskAction(controller, 'filters')).toBeNull();
    const stale = getCreateMaskAction(controller)!;
    runtime.clearSelection();
    expect(stale()).toBe(false);
    runtime.selectAll();
    expect(getCreateMaskAction(controller)!()).toBe(true);
    await vi.waitFor(() => expect(runtime.getSnapshot().busy).toBe(false));
    expect(runtime.getSnapshot().maskEditing).toBe(true);
    expect(controller.commitHistory).toHaveBeenCalledOnce();
    expect(getCreateMaskAction(controller)).toBeNull();
    expect(actions().remove(true)).toBe(false);
    runtime.exitEditing();
    expect(actions().edit()).toBe(true);
    expect(actions().change({ inverted: true })).toBe(true);
    expect(actions().change({ enabled: false })).toBe(true);
    expect(runtime.getSnapshot().editing).toBe(false);
    expect(actions().remove()).toBe(true);
    expect(image.sniptaleLayerMask).toBeUndefined();
    applyEditorRasterEffects(image, [{ id: 'grayscale', enabled: true }]);
    runtime.enterEditing();
    runtime.selectAll();
    expect(getFilterMaskActions(controller, 'image')!.select()).toBe(true);
    await vi.waitFor(() => expect(image.sniptaleFilterMask?.kind).toBe('pixel'));
    expect(runtime.getSnapshot().editing).toBe(false);
    expect(image.sniptaleLayerMask).toBeUndefined();
    expect(getFilterMaskActions(controller, 'image')!.select()).toBe(true);
    runtime.selectAll();
    expect(getCreateMaskAction(controller)).toBeNull();
    const confirm = getCreateMaskAction(controller, 'filters')!;
    runtime.exitEditing();
    expect(confirm()).toBe(false);
  } finally {
    runtime.dispose();
    await canvas.dispose();
  }
});

it('keeps the image slot, restores the exact order on Undo and detaches the original oval', async () => {
  const { image, shape, canvas, history, snapshot, controller, actions } = setup();
  try {
    const before = snapshot();
    const create = getCreateMaskAction(controller)!;
    expect(create()).toBe(true);
    expect(create()).toBe(false);
    expect(canvas.getObjects().map((o) => o.sniptaleId)).toEqual(['other', 'image']);
    expect(image.sniptaleLayerMask?.shape).toMatchObject({ id: 'circle' });
    const created = snapshot();
    expect(undoEditorSnapshot(history)?.canvasJson).toBe(before.canvasJson);
    expect(redoEditorSnapshot(history)?.canvasJson).toBe(created.canvasJson);
    const stale = actions();
    expect(stale.change({ inverted: true, feather: 6 })).toBe(true);
    expect(stale.remove()).toBe(false);
    expect(actions().change({ enabled: false })).toBe(true);
    expect(image.sniptaleLayerMask).toMatchObject({ inverted: true, feather: 6, enabled: false });
    expect(actions().remove(true)).toBe(true);
    expect(image.sniptaleLayerMask).toBeUndefined();
    expect(canvas.getObjects().map((o) => o.sniptaleId)).toEqual(['other', 'image', 'circle']);
    expect(canvas.getObjects()[2]!.opacity).toBe(shape.opacity);
  } finally {
    await canvas.dispose();
  }
});

it('releases the old plane before the next frame and preserves active corrections on mask removal', async () => {
  for (const detach of [false, true]) {
    const { image, canvas, controller, actions } = setup();
    try {
      expect(getCreateMaskAction(controller)!()).toBe(true);
      image.sniptaleEffects = [{ id: 'brightness', enabled: true, amount: 0.5 }];
      const effects = image.sniptaleEffects;
      const original = image.getElement();
      const verifyReleased = () => {
        expect(image).not.toHaveProperty('sniptaleJoinedPlane.key');
        expect(image.getElement()).toBe(original);
        expect(image.sniptaleEffects).toBe(effects);
      };
      canvas.renderAll();
      expect(image).toHaveProperty('sniptaleJoinedPlane.canvas.width', 100);
      expect(actions().change({ enabled: false })).toBe(true);
      verifyReleased();
      canvas.renderAll();
      verifyReleased();
      expect(actions().change({ enabled: true })).toBe(true);
      canvas.renderAll();
      expect(image).toHaveProperty('sniptaleJoinedPlane.canvas.width', 100);
      expect(actions().remove(detach)).toBe(true);
      verifyReleased();
      canvas.renderAll();
      verifyReleased();
    } finally {
      await canvas.dispose();
    }
  }
});

it('edits, pins and detaches a crop at maximum scale even when the bitmap origin is far away', async () => {
  const { image, canvas, snapshot, controller, actions, history } = setup(false, 3000);
  try {
    expect(getCreateMaskAction(controller)!()).toBe(true);
    expect(resizeLayerObject(canvas, 'image', 10000, 80, () => true)).toBe(image);
    expect(image.scaleX).toBe(100);
    const saved = parseImportedEditorDocument(JSON.stringify(snapshot()));
    expect(saved.version).toBe(6);
    expect(actions().edit()).toBe(true);
    const center = canvas.getActiveObject()!.getCenterPoint();
    expect(nudgeLayerMask(canvas, { deltaX: 5, deltaY: 0 })).toBe(true);
    expect(leaveMaskEdit(canvas)).toBe(true);
    expect(actions().change({ linked: false })).toBe(true);
    const finish = beginImageMove([image]);
    image.set('left', image.left + 10);
    expect(finish()).toBe(true);
    controller.commitHistory();
    const pinned = snapshot();
    expect(actions().remove(true)).toBe(true);
    const oval = canvas.getActiveObject()!;
    expect(oval.sniptaleId).toBe('circle');
    expect(oval.getCenterPoint().x).toBeCloseTo(center.x + 5);
    expect(oval.getCenterPoint().y).toBeCloseTo(center.y);
    expect(parseImportedEditorDocument(JSON.stringify(snapshot())).version).toBe(2);
    expect(undoEditorSnapshot(history)?.canvasJson).toBe(pinned.canvasJson);
  } finally {
    await canvas.dispose();
  }
});

it('keeps an outlying mask editable until its detached shape fits the document again', async () => {
  const { image, canvas, controller, actions, snapshot } = setup(false, 3000);
  try {
    expect(getCreateMaskAction(controller)!()).toBe(true);
    expect(actions().edit()).toBe(true);
    expect(nudgeLayerMask(canvas, { deltaX: -3000, deltaY: 0 })).toBe(true);
    expect(leaveMaskEdit(canvas)).toBe(true);
    expect(resizeLayerObject(canvas, 'image', 10000, 80, () => true)).toBe(image);
    controller.commitHistory();
    const saved = parseImportedEditorDocument(JSON.stringify(snapshot()));
    controller.commitHistory.mockClear();
    expect(actions().remove(true)).toBe(false);
    expect(snapshot()).toEqual(saved);
    expect(controller.commitHistory).not.toHaveBeenCalled();
    expect(actions().edit()).toBe(true);
    expect(nudgeLayerMask(canvas, { deltaX: 300000, deltaY: 0 })).toBe(true);
    expect(leaveMaskEdit(canvas)).toBe(true);
    expect(actions().remove(true)).toBe(true);
    expect(parseImportedEditorDocument(JSON.stringify(snapshot())).version).toBe(2);
  } finally {
    await canvas.dispose();
  }
});

it('preserves the scene and history when a singular grid or failed preparation prevents detaching', async () => {
  const { image, canvas, controller, actions, snapshot } = setup();
  try {
    expect(getCreateMaskAction(controller)!()).toBe(true);
    expect(actions().change({ linked: false })).toBe(true);
    image.set({ skewX: 90, skewY: 90 });
    const [a, b, c, d] = image.calcTransformMatrix();
    expect(a * d - b * c).toBe(0);
    const before = snapshot();
    const mask = image.sniptaleLayerMask;
    controller.commitHistory.mockClear();
    vi.mocked(showToast).mockClear();
    expect(actions().remove(true)).toBe(false);
    expect(actions().edit()).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(2);
    const finish = beginImageMove([image]);
    image.set('left', image.left + 10);
    expect(finish()).toBe(false);
    expect(snapshot()).toEqual(before);
    image.set({ skewX: 0, skewY: 0 });
    const ready = snapshot();
    controller.prepareObject.mockImplementationOnce((object: Rect) => {
      vi.spyOn(object, 'dispose');
      throw new Error('Unable to prepare shape');
    });
    expect(actions().remove(true)).toBe(false);
    expect(controller.prepareObject.mock.calls[0]?.[0].dispose).toHaveBeenCalledOnce();
    expect(snapshot()).toEqual(ready);
    expect(canvas.getActiveObject()).toBe(image);
    expect(image.sniptaleLayerMask).toBe(mask);
    expect(controller.commitHistory).not.toHaveBeenCalled();
    expect(actions().remove(true)).toBe(true);
    expect(controller.commitHistory).toHaveBeenCalledOnce();
  } finally {
    await canvas.dispose();
  }
});

it('refuses locked content, an empty intersection, stale selection and a second mask', async () => {
  const { image, shape, canvas, controller, actions } = setup();
  try {
    image.sniptaleType = 'source-image';
    image.sniptaleRole = 'source';
    image.sniptaleLocked = true;
    image.sniptaleContentLocked = true;
    expect(getCreateMaskAction(controller)).toBeNull();
    image.sniptaleContentLocked = false;
    const stale = getCreateMaskAction(controller)!;
    shape.left += 500;
    expect(stale()).toBe(false);
    expect(getCreateMaskAction(controller)!()).toBe(false);
    expect(controller.commitHistory).not.toHaveBeenCalled();
    shape.left -= 500;
    expect(getCreateMaskAction(controller)!()).toBe(true);
    expect(image.sniptaleLocked).toBe(true);
    expect(actions().change({ feather: -1 })).toBe(false);
    expect(actions().change({ linked: true })).toBe(false);
    expect(actions().remove()).toBe(true);
    expect(image.sniptaleLayerMask).toBeUndefined();
  } finally {
    await canvas.dispose();
  }
});

it('edits a mask outside the image through a child row and retains the parent transform', async () => {
  const { image, canvas, controller, actions } = setup(true);
  try {
    expect(getCreateMaskAction(controller)!()).toBe(true);
    const accepted = image.sniptaleLayerMask!;
    expect(actions().edit()).toBe(true);
    expect(nudgeLayerMask(canvas, { deltaX: 150, deltaY: 0 })).toBe(true);
    expect(image.sniptaleLayerMask!.shape.matrix).not.toEqual(accepted.shape.matrix);
    expect(leaveMaskEdit(canvas)).toBe(true);
    expect(actions().edit()).toBe(true);
    expect(nudgeLayerMask(canvas, { deltaX: -150, deltaY: 0 })).toBe(true);
    image.sniptaleLayerMask!.shape.matrix.forEach((v, i) =>
      expect(v).toBeCloseTo(accepted.shape.matrix[i]!)
    );
    expect(actions().change({ linked: false })).toBe(true);
    expect(actions().remove(true)).toBe(true);
    expect(image.parent?.getObjects().map((o) => o.sniptaleId)).toEqual([
      'other',
      'image',
      'circle',
    ]);
  } finally {
    await canvas.dispose();
  }
});
