// @vitest-environment jsdom

import { ActiveSelection, Canvas, Rect } from 'fabric';
import { expect, it, vi } from 'vitest';
import { createEditorDrawingFabricObject } from '../../drawing/object/vector';
import { createSelectionChangeHandler } from './runtime.selection';
import { EditorCanvas } from '../../document/canvas-surface/render-region';

function createDrawingShape(id: string, x: number) {
  return createEditorDrawingFabricObject(
    {
      bounds: { height: 40, width: 60, x, y: 20 },
      color: '#111111',
      fillColor: null,
      id,
      kind: 'rectangle',
      width: 4,
    },
    1
  );
}

it('restores generic chrome when an all-drawing ActiveSelection becomes mixed', () => {
  const canvas = new Canvas(document.createElement('canvas'));
  const first = createDrawingShape('shape-1', 10);
  const second = createDrawingShape('shape-2', 90);
  const ordinary = new Rect({ height: 40, width: 40 });
  canvas.add(first, second, ordinary);
  const selection = new ActiveSelection([first, second], { canvas });
  canvas.setActiveObject(selection);
  const handleSelectionChange = createSelectionChangeHandler({
    getCanvas: () => canvas,
    syncRuntimeState: vi.fn(),
  });

  handleSelectionChange();
  expect(selection.borderColor).toBe('#2563eb');
  expect(selection.hasControls).toBe(true);
  expect(Object.keys(selection.controls)).toEqual(['mtr']);

  selection.add(ordinary);
  handleSelectionChange();
  expect(selection.borderColor).toBe('#2563eb');
  expect(selection.borderDashArray).toBeNull();
  expect(selection.hasControls).toBe(true);
  expect(selection.controls['tl']).toBeDefined();
  expect(selection.lockScalingX).toBe(false);
  expect(selection.lockScalingY).toBe(false);
  canvas.dispose();
});

it('fits a projected frame with a locked source without moving or unlocking either layer', async () => {
  const canvas = new EditorCanvas(undefined, { renderOnAddRemove: false });
  try {
    const source = new Rect({
      originX: 'left',
      originY: 'top',
      left: 20,
      top: 20,
      width: 40,
      height: 30,
      strokeWidth: 0,
    });
    source.sniptaleLocked = true;
    const frame = new Rect({
      originX: 'left',
      originY: 'top',
      left: 25,
      top: 25,
      width: 12,
      height: 12,
      strokeWidth: 0,
    });
    frame.sniptaleType = 'frame-annotation';
    canvas.add(source, frame);
    canvas.setLayerPresentationBoundsResolver((layer) =>
      layer === frame ? { left: 10, top: 15, width: 30, height: 20 } : null
    );
    const positions = [source.getXY(), frame.getXY()];
    const selection = new ActiveSelection([source, frame], { canvas });
    canvas.setActiveObject(selection);
    const syncRuntimeState = vi.fn();
    const update = createSelectionChangeHandler({ getCanvas: () => canvas, syncRuntimeState });
    update();
    expect(selection).toMatchObject({
      width: 50,
      height: 35,
      hasControls: false,
      lockMovementX: true,
      lockMovementY: true,
      lockScalingX: true,
      lockScalingY: true,
      lockRotation: true,
    });
    expect([source.getXY(), frame.getXY()]).toEqual(positions);
    canvas.discardActiveObject();
    canvas.setActiveObject(frame);
    update();
    expect(syncRuntimeState).toHaveBeenCalledTimes(2);
    expect(frame.lockMovementX).toBe(false);
  } finally {
    await canvas.dispose();
  }
});
