// @vitest-environment jsdom

import { expect, it, vi } from 'vitest';
import { ActiveSelection, FabricImage } from 'fabric';
import { createLayerMaskFixture } from '../../../../../composition/persistence/document-assets/test-support';
import { EditorCanvas } from '../../../../document/canvas-surface/render-region';

import { nudgeEditorSelection } from './nudge';
import {
  createFrameAnnotationProxy,
  readFrameAnnotationSnapshot,
} from '../../../../frame-annotation/proxy';
import { createFabricCanvasFixture } from '../../../../testing/fabric-canvas.test-support';
import { readEditorDrawingObject } from '../../../../drawing/object/metadata';
import { createEditorDrawingFabricObject } from '../../../../drawing/object/vector';

it('moves selected objects, refreshes coordinates, and syncs runtime state', () => {
  const object = {
    left: 10,
    sniptaleId: 'object',
    sniptaleLocked: false,
    set: vi.fn(),
    setCoords: vi.fn(),
    top: 20,
  };
  const canvas = {
    getActiveObject: () => object,
    getActiveObjects: () => [object],
    requestRenderAll: vi.fn(),
  };
  const setSource = vi.fn();
  const syncRuntimeState = vi.fn();

  expect(
    nudgeEditorSelection({
      canvas: canvas as never,
      deltaX: 4,
      deltaY: -2,
      ensureObjectReachable: vi.fn(),
      setSource,
      source: null,
      syncRuntimeState,
    })
  ).toBe(true);

  expect(object.set).toHaveBeenCalledWith({ left: 14, top: 18 });
  expect(object.setCoords).toHaveBeenCalled();
  expect(setSource).toHaveBeenCalledWith(null);
  expect(canvas.requestRenderAll).toHaveBeenCalledOnce();
  expect(syncRuntimeState).toHaveBeenCalledOnce();
});

it('normalizes a nudged frame-annotation proxy back into canonical metadata', () => {
  const object = createFrameAnnotationProxy({
    frame: { id: 'frame-1', x: 10, y: 20, width: 40, height: 30 },
    label: 'Frame annotation',
    ordering: 0,
  });
  const canvas = {
    getActiveObject: () => object,
    getActiveObjects: () => [object],
    requestRenderAll: vi.fn(),
  };
  expect(
    nudgeEditorSelection({
      canvas: createFabricCanvasFixture(canvas),
      deltaX: 5,
      deltaY: 6,
      ensureObjectReachable: vi.fn(),
      setSource: vi.fn(),
      source: null,
      syncRuntimeState: vi.fn(),
    })
  ).toBe(true);
  expect(readFrameAnnotationSnapshot(object)).toMatchObject({ x: 15, y: 26 });
});

it('persists a nudged shared drawing through authoritative reconstruction', () => {
  const object = createEditorDrawingFabricObject(
    {
      bounds: { height: 20, width: 40, x: 10, y: 15 },
      color: '#f00',
      fillColor: null,
      id: 'shape-1',
      kind: 'rectangle',
      width: 4,
    },
    1
  );
  const canvas = createFabricCanvasFixture({
    getActiveObject: () => object,
    getActiveObjects: () => [object],
    requestRenderAll: vi.fn(),
  });

  expect(
    nudgeEditorSelection({
      canvas,
      deltaX: 5,
      deltaY: -3,
      ensureObjectReachable: vi.fn(() => true),
      setSource: vi.fn(),
      source: null,
      syncRuntimeState: vi.fn(),
    })
  ).toBe(true);

  const drawing = readEditorDrawingObject(object);
  expect(drawing).toMatchObject({ bounds: { x: 15, y: 12 } });
  const reconstructed =
    drawing && drawing.kind !== 'blur' ? createEditorDrawingFabricObject(drawing, 1) : object;
  expect(reconstructed.getCenterPoint()).toMatchObject(object.getCenterPoint());
});

it('preserves the whole mixed selection on refused arrows before accepting the next nudge', async () => {
  const image = new FabricImage(document.createElement('canvas'));
  image.sniptaleType = 'image';
  const mask = createLayerMaskFixture();
  mask.inverted = true;
  mask.linked = false;
  // The ten-pixel rectangle ends exactly on the supported grid boundary.
  mask.shape.matrix[4] = 131067;
  image.sniptaleLayerMask = mask;
  const drawing = createEditorDrawingFabricObject(
    {
      bounds: { height: 20, width: 40, x: 10, y: 15 },
      color: '#f00',
      fillColor: null,
      id: 'shape',
      kind: 'rectangle',
      width: 4,
    },
    1
  );
  const frame = createFrameAnnotationProxy({
    frame: { id: 'frame', x: 10, y: 5, width: 40, height: 30 },
    label: 'Frame annotation',
    ordering: 0,
  });
  const canvas = new EditorCanvas(undefined, { renderOnAddRemove: false });
  try {
    const peers = [image, drawing, frame];
    canvas.add(...peers);
    canvas.setActiveObject(new ActiveSelection(peers, { canvas }));
    const poses = () => peers.map((o) => o.getXY());
    const before = poses();
    const setSource = vi.fn(),
      syncRuntimeState = vi.fn();
    const move = (deltaX: number) =>
      nudgeEditorSelection({
        canvas,
        deltaX,
        deltaY: 0,
        ensureObjectReachable: () => false,
        setSource,
        source: null,
        syncRuntimeState,
      });
    expect(move(-1)).toBe(false);
    expect(move(-1)).toBe(false);
    expect(poses()).toEqual(before);
    expect(image.sniptaleLayerMask).toBe(mask);
    expect(setSource).not.toHaveBeenCalled();
    expect(syncRuntimeState).not.toHaveBeenCalled();
    expect(readEditorDrawingObject(drawing)).toMatchObject({ bounds: { x: 10 } });
    expect(readFrameAnnotationSnapshot(frame)?.x).toBe(10);
    expect(frame.sniptaleFrameAnnotationRevision).toBe(1);
    expect(move(1)).toBe(true);
    expect(image.sniptaleLayerMask.shape.matrix[4]).toBe(131066);
    expect(readEditorDrawingObject(drawing)).toMatchObject({ bounds: { x: 11 } });
    expect(readFrameAnnotationSnapshot(frame)?.x).toBe(11);
    expect(syncRuntimeState).toHaveBeenCalledOnce();
  } finally {
    await canvas.dispose();
  }
});

it('does not nudge without a canvas or mutable active selection', () => {
  const options = {
    deltaX: 1,
    deltaY: 1,
    ensureObjectReachable: vi.fn(),
    setSource: vi.fn(),
    source: null,
    syncRuntimeState: vi.fn(),
  };
  expect(nudgeEditorSelection({ ...options, canvas: null })).toBe(false);
  expect(
    nudgeEditorSelection({
      ...options,
      canvas: createFabricCanvasFixture({
        getActiveObject: () => null,
        getActiveObjects: () => [],
      }),
    })
  ).toBe(false);
});
