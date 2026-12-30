// @vitest-environment jsdom
import { it, expect, vi } from 'vitest';
import { FabricImage, util } from 'fabric';
import {
  createCompoundObjectFixture,
  createLayerMaskFixture,
} from '../../../composition/persistence/document-assets/test-support';
import { imageGrid } from '../../document/canvas-surface/layer-mask-transform';
import { assertValidEditorDrawingCanvasJson } from '../../document/import-boundary';
import { createEditorDrawingBlurObject } from '../../drawing/object/blur';
import { serializeCanvasObjects } from '../document/serialization';
import type { SourceState } from '../../document/model/source-state';
import * as blur from '../../objects/annotation/blur/object';
import { ensureEditorObjectReachable } from '../document/visibility/reachability';
import { createObjectMovingHandler } from './runtime.object-moving';
import { createObjectScalingHandler } from './runtime.object-scaling';
import { EditorCanvas } from '../../document/canvas-surface/render-region';
import { createCompoundPath } from '../../objects/compound-shape';
import { editCompoundById, leaveCompoundEdit } from '../layer-actions/compound-edit';
import { createObjectModifiedHandler } from './runtime.object-modified';

function sourceGesture() {
  const size = { width: 100, height: 80 };
  const canvas = new EditorCanvas(undefined, { ...size, renderOnAddRemove: false });
  const target = new FabricImage(document.createElement('canvas'), {
    left: 50,
    top: 40,
    width: 40,
    height: 40,
    originX: 'left',
    originY: 'top',
  });
  target.sniptaleType = 'source-image';
  target.sniptaleRole = 'source';
  target.sniptaleId = 'source';
  const mask = createLayerMaskFixture();
  mask.linked = false;
  mask.inverted = true;
  target.sniptaleLayerMask = mask;
  canvas.add(target);
  canvas.setActiveObject(target);
  const initial: SourceState = {
    id: 'source',
    left: 50,
    top: 40,
    intrinsicWidth: 40,
    intrinsicHeight: 40,
    displayWidth: 40,
    displayHeight: 40,
    dataUrl: 'data:image/png;base64,abc',
    visible: true,
    locked: false,
    name: null,
  };
  let source: SourceState | null = initial;
  const bindings = {
    getCanvas: () => canvas,
    getSource: () => source,
    setSource: (next: SourceState | null) => {
      source = next;
    },
    getHistoryMuted: () => 0,
    getCropGuide: () => null,
    commitHistory: vi.fn(),
    syncRuntimeState: vi.fn(),
    applyGridSnap: vi.fn(),
    ensureObjectReachable: (object: FabricImage) =>
      ensureEditorObjectReachable(canvas, size, object),
  };
  const start = () => {
    canvas._setupCurrentTransform(
      new MouseEvent('mousedown', { clientX: 62, clientY: 52 }),
      target,
      true
    );
  };
  const move = (left: number) => {
    target.set({ left }).setCoords();
    createObjectMovingHandler(bindings as never)({ target });
  };
  const finish = () => createObjectModifiedHandler(bindings as never)({ target });
  return { canvas, target, initial, bindings, start, move, finish };
}

it('restores source and blur after refusal or cancellation before accepting a new move', async () => {
  const { canvas, target, initial, bindings, start, move, finish } = sourceGesture();
  const refresh = vi.spyOn(blur, 'refreshBlurObjectsForSource');
  try {
    const shield = createEditorDrawingBlurObject({
      drawing: {
        kind: 'blur',
        id: 'blur',
        amount: 12,
        bounds: { x: 55, y: 50, width: 20, height: 15 },
      },
      labelIndex: 1,
      source: initial,
    });
    canvas.add(shield);
    target.sniptaleLayerMask!.shape.matrix[4] = 131067;
    for (const action of ['move', 'cancel', 'scale']) {
      start();
      if (action === 'scale') {
        target.set({ scaleX: 0.5 }).setCoords();
        createObjectScalingHandler(bindings as never)({ target });
      } else {
        move(48);
        move(45);
      }
      expect(bindings.getSource()).not.toEqual(initial);
      if (action === 'cancel') expect(canvas.cancelCurrentTransform()).toBe(true);
      else finish();
      expect(bindings.getSource()).toEqual(initial);
      expect(refresh).toHaveBeenLastCalledWith(canvas, initial);
      expect(shield.sniptaleBlurSourceLeft).toBe(50);
      assertValidEditorDrawingCanvasJson(serializeCanvasObjects(canvas), undefined, 6);
      expect(target).toMatchObject({ left: 50, scaleX: 1 });
      expect(bindings.commitHistory).not.toHaveBeenCalled();
    }
    start();
    move(55);
    finish();
    expect(bindings.getSource()?.left).toBe(55);
    expect(shield.sniptaleBlurSourceLeft).toBe(55);
    assertValidEditorDrawingCanvasJson(serializeCanvasObjects(canvas), undefined, 6);
    expect(target.sniptaleLayerMask!.shape.matrix[4]).toBe(131062);
    expect(bindings.commitHistory).toHaveBeenCalledOnce();
  } finally {
    refresh.mockRestore();
    await canvas.dispose();
  }
});

it('does not republish a previous source if the raster was replaced during a gesture', async () => {
  const { canvas, initial, bindings, start, move } = sourceGesture();
  try {
    start();
    move(45);
    const replacement = { ...initial, dataUrl: 'data:image/png;base64,xyz' };
    bindings.setSource(replacement);
    expect(canvas.cancelCurrentTransform()).toBe(true);
    expect(bindings.getSource()).toBe(replacement);
    expect(bindings.commitHistory).not.toHaveBeenCalled();
  } finally {
    await canvas.dispose();
  }
});

it('compensates a pinned mask using the final reachable location at the workspace edge', async () => {
  const { canvas, target, bindings, start, move, finish } = sourceGesture();
  try {
    const center = () =>
      util.multiplyTransformMatrices(imageGrid(target), target.sniptaleLayerMask!.shape.matrix)[4];
    const accepted = center();
    start();
    move(-2110);
    finish();
    expect(target.left).toBeGreaterThan(-2110);
    expect(bindings.getSource()?.left).toBe(target.left);
    expect(center()).toBeCloseTo(accepted);
    expect(bindings.commitHistory).toHaveBeenCalledOnce();
  } finally {
    await canvas.dispose();
  }
});

it('commits a transformed contour part once and drops a stale event after leaving it', async () => {
  const canvas = new EditorCanvas(undefined, { width: 240, height: 160, renderOnAddRemove: false });
  try {
    const shape = createCompoundObjectFixture().sniptaleCompoundShape;
    const owner = createCompoundPath(shape, 'owner', 'Outline');
    if (!owner || owner === 'empty') throw new Error('Missing contour');
    canvas.add(owner);
    editCompoundById(canvas, 'lower');
    const target = canvas.getActiveObject()!;
    const commitHistory = vi.fn();
    const ensureObjectReachable = vi.fn();
    const modified = createObjectModifiedHandler({
      getCanvas: () => canvas,
      getHistoryMuted: () => 0,
      commitHistory,
      ensureObjectReachable,
      syncRuntimeState: vi.fn(),
    } as never);
    target.set({ scaleX: 2 });
    modified({ target });
    expect(owner.sniptaleCompoundShape!.parts[0]?.matrix[0]).toBe(2);
    expect(owner.sniptaleCompoundShape!.parts[1]).toEqual(shape.parts[1]);
    expect(leaveCompoundEdit(canvas)).toBe(true);
    modified({ target });
    expect(commitHistory).toHaveBeenCalledTimes(1);
    expect(ensureObjectReachable).not.toHaveBeenCalled();
  } finally {
    await canvas.dispose();
  }
});
