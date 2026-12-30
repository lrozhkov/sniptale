// @vitest-environment jsdom
import { FabricImage, Point } from 'fabric';
import { it, expect, vi } from 'vitest';
import {
  createLayerMaskFixture,
  createCompoundObjectFixture,
} from '../../../composition/persistence/document-assets/test-support';
import { EditorCanvas } from '../../document/canvas-surface/render-region';
import { serializeCanvasObjects } from '../document/serialization';
import {
  activeMaskImage,
  editLayerMask,
  editMaskPartAtPoint,
  finishMaskGesture,
  leaveMaskEdit,
  nudgeLayerMask,
} from './layer-mask-edit';

function setup() {
  const canvas = new EditorCanvas(undefined, { width: 240, height: 160, renderOnAddRemove: false });
  const image = new FabricImage(document.createElement('canvas'), {
    originX: 'left',
    originY: 'top',
  });
  image.sniptaleRole = 'annotation';
  image.sniptaleId = 'photo';
  image.sniptaleType = 'image';
  image.sniptaleLayerMask = createLayerMaskFixture();
  canvas.add(image);
  return { canvas, image };
}

it('keeps the handle out of the stack and restores it when an edit is refused', async () => {
  const { canvas, image } = setup();
  try {
    const admit = vi.fn(() => false);
    const saved = serializeCanvasObjects(canvas);
    expect(editLayerMask(canvas, image, admit)).toBe(true);
    const handle = canvas.getActiveObject()!;
    const prior = handle.left;
    expect(activeMaskImage(canvas)).toBe(image);
    expect(canvas.getObjects()).toEqual([image]);
    expect(nudgeLayerMask(canvas, { deltaX: 3, deltaY: 5 })).toBe(false);
    expect(admit).toHaveBeenCalledOnce();
    expect(handle.left).toBe(prior);
    expect(serializeCanvasObjects(canvas)).toEqual(saved);
    expect(finishMaskGesture(canvas, handle)).toBe(false);
    image.sniptaleContentLocked = true;
    expect(activeMaskImage(canvas)).toBeNull();
    expect(leaveMaskEdit(canvas)).toBe(true);
    expect(canvas.getActiveObject()).toBeFalsy();
    expect(editLayerMask(canvas, image, admit)).toBe(false);
  } finally {
    await canvas.dispose();
  }
});

it('edits only the hit contour part and leaves a detached draft inert', async () => {
  const { canvas, image } = setup();
  try {
    const compound = createCompoundObjectFixture().sniptaleCompoundShape;
    image.sniptaleLayerMask = {
      ...createLayerMaskFixture(),
      shape: { id: 'contour', name: 'Outline', matrix: [1, 0, 0, 1, 80, 40], compound },
    };
    expect(editLayerMask(canvas, image, () => true)).toBe(true);
    const old = canvas.getActiveObject()!;
    expect(editMaskPartAtPoint(canvas, new Point(200, 20))).toBe(false);
    expect(editMaskPartAtPoint(canvas, new Point(95, 40))).toBe(true);
    expect(finishMaskGesture(canvas, old)).toBeNull();
    expect(nudgeLayerMask(canvas, { deltaX: 4, deltaY: -6 })).toBe(true);
    const shape = image.sniptaleLayerMask!.shape;
    if (!('compound' in shape)) throw new Error('Expected compound mask');
    expect(shape.compound.parts[0]).toEqual(compound.parts[0]);
    expect(shape.compound.parts[1]?.matrix.slice(4)).toEqual([24, -6]);
    expect(leaveMaskEdit(canvas)).toBe(true);
    expect(canvas.getActiveObject()).toBe(image);
    expect(nudgeLayerMask(canvas, { deltaX: 4, deltaY: -6 })).toBeNull();
  } finally {
    await canvas.dispose();
  }
});
