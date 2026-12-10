// @vitest-environment jsdom

import { FabricObject } from 'fabric';
import { createTypedTestFixture } from '../../testing/fabric-canvas.test-support';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activateTextTarget: vi.fn(),
  appendSamples: vi.fn((samples: unknown[] = [], additions: unknown[] = []) => [
    ...samples,
    ...additions,
  ]),
  complete: vi.fn(),
  createBlur: vi.fn(() => ({ set: vi.fn(), setCoords: vi.fn() })),
  createBounds: vi.fn((_start: { x: number; y: number }, _point: { x: number; y: number }) => ({
    x: 1,
    y: 2,
    width: 30,
    height: 40,
  })),
  createDrawing: vi.fn(),
  createFabric: vi.fn(() => ({ sniptaleId: 'draft-1' })),
  cropDown: vi.fn(() => false),
  isTextTarget: vi.fn(() => false),
  isDrawingSelection: vi.fn(() => false),
  readDrawing: vi.fn(),
  replaceFabric: vi.fn(() => ({ sniptaleId: 'replacement' })),
  state: {
    canvasCropMode: 'crop',
    toolSettings: {
      blur: { amount: 20, clean: false },
      arrow: { drawFromTip: false },
      text: {
        backgroundColor: null,
        color: '#111111',
        fontFamily: 'handwritten',
        fontSize: 24,
      },
    },
  },
  stageDrawing: vi.fn(),
  stepDown: vi.fn(),
  updateDrawing: vi.fn(),
  updatePath: vi.fn(() => false),
  updateShape: vi.fn(() => true),
  writeDrawing: vi.fn(),
}));

vi.mock('../../../features/drawing/public', async (original) => ({
  ...(await original<typeof import('../../../features/drawing/public')>()),
  appendDrawingSamples: mocks.appendSamples,
  clampDrawingTextWidth: vi.fn(() => 80),
  createDrawingBounds: mocks.createBounds,
  createDrawingObject: mocks.createDrawing,
  resolveDrawingTextHeight: vi.fn(() => 34),
  updateCreatedDrawingObject: mocks.updateDrawing,
}));
vi.mock('../../state/useEditorStore', () => ({
  useEditorStore: { getState: () => mocks.state },
}));
vi.mock('../crop-workflow/pointer', () => ({ cropDown: mocks.cropDown }));
vi.mock('./text-target', () => ({
  activateTextTarget: mocks.activateTextTarget,
  isTextTarget: mocks.isTextTarget,
}));
vi.mock('./draw-completion', () => ({
  completeDrawWorkflowFromBindings: mocks.complete,
  releaseFreehandDrawWorkflowFromBindings: mocks.complete,
}));
vi.mock('../tools/step-drawing/pointer', () => ({ handleStepMouseDown: mocks.stepDown }));
vi.mock('../../drawing/object/metadata', () => ({
  isEditorDrawingSelection: mocks.isDrawingSelection,
  readEditorDrawingObject: mocks.readDrawing,
  synchronizeEditorDrawingObjectFromFabric: vi.fn(),
  syncEditorDrawingTextObject: vi.fn(),
  translateEditorDrawingObject: vi.fn(),
  writeEditorDrawingObject: mocks.writeDrawing,
  stageEditorDrawingObject: mocks.stageDrawing,
}));
vi.mock('../../drawing/object/vector', () => ({
  applyEditorDrawingTextVisuals: vi.fn(),
  createEditorDrawingFabricObject: mocks.createFabric,
  renderEditorDrawingTextBackground: vi.fn(),
  replaceEditorDrawingFabricGeometry: mocks.replaceFabric,
  synchronizeEditorDrawingTextLayout: vi.fn(),
  updateEditorDrawingPathDraft: mocks.updatePath,
  updateEditorDrawingShapeDraft: mocks.updateShape,
}));
vi.mock('../../drawing/object/blur', () => ({
  clearLegacyBlurMetadata: vi.fn(),
  createEditorDrawingBlurObject: mocks.createBlur,
  refreshEditorDrawingBlurObject: vi.fn(),
}));

import { createEditorDrawingEventHandlers } from './drawing';

function createCanvas() {
  const canvas = {
    _currentTransform: null as null | Record<string, unknown>,
    add: vi.fn(),
    discardActiveObject: vi.fn(),
    defaultCursor: 'tool-cursor',
    endCurrentTransform: vi.fn(),
    getActiveObject: vi.fn(() => undefined),
    getActiveObjects: vi.fn<() => unknown[]>(() => []),
    getScenePoint: vi.fn(
      (event: { point?: { x: number; y: number } }) => event.point ?? { x: 10, y: 20 }
    ),
    getZoom: vi.fn(() => 1),
    remove: vi.fn(),
    requestRenderAll: vi.fn(),
    renderTop: vi.fn(),
    setCursor: vi.fn(),
    setActiveObject: vi.fn(),
    skipTargetFind: false,
    upperCanvasEl: document.createElement('canvas'),
  };
  canvas.endCurrentTransform.mockImplementation(() => {
    canvas._currentTransform = null;
  });
  return canvas;
}

function createBindings(tool = 'pencil') {
  const canvas = createCanvas();
  let drawSession: null | Record<string, unknown> = null;
  const bindings = {
    commitHistory: vi.fn(),
    cancelTransientInteraction: vi.fn(() => {
      if (!drawSession) return false;
      drawSession = null;
      return true;
    }),
    getActiveTool: vi.fn(() => tool),
    getCanvas: vi.fn(() => canvas),
    getCanvasDocumentSize: vi.fn(() => ({ width: 800, height: 600 })),
    getDrawSession: vi.fn(() => drawSession),
    getSource: vi.fn(() => ({ id: 'source-1' })),
    nextLabelIndex: vi.fn(() => 1),
    prepareObject: vi.fn(),
    setDrawSession: vi.fn((session: null | Record<string, unknown>) => {
      drawSession = session;
    }),
    startDrawSession: vi.fn(
      (
        sessionTool: string,
        start: Record<string, unknown>,
        object: Record<string, unknown>,
        pointerId: number | null = null
      ) => {
        drawSession = { object, pointerId, start, tool: sessionTool };
      }
    ),
    syncRuntimeState: vi.fn(),
  };
  return { bindings, canvas, handlers: createEditorDrawingEventHandlers(bindings as never) };
}

function pointerEvent(patch: Record<string, unknown> = {}): {
  e: Record<string, unknown>;
  target?: Record<string, unknown>;
} {
  return { e: { button: 0, ctrlKey: false, shiftKey: false, timeStamp: 10, ...patch } };
}

function fabricPointerEvent(pointerId: number): { e: MouseEvent } {
  const event = new MouseEvent('mousedown', { button: 0 });
  Object.defineProperty(event, 'pointerId', { value: pointerId });
  return { e: event };
}

function resetDrawingMocks() {
  vi.clearAllMocks();
  mocks.state.toolSettings.arrow.drawFromTip = false;
  mocks.state.canvasCropMode = 'crop';
  mocks.state.toolSettings.blur.clean = false;
  mocks.cropDown.mockReturnValue(false);
  mocks.isTextTarget.mockReturnValue(false);
  mocks.isDrawingSelection.mockReturnValue(false);
  mocks.updatePath.mockReturnValue(false);
  mocks.updateShape.mockReturnValue(true);
}

describe('shared drawing event orchestration', () => {
  beforeEach(resetDrawingMocks);

  it('keeps the arrow gesture mode captured at pointer down and preserves its tool cursor', () => {
    mocks.state.toolSettings.arrow.drawFromTip = true;
    const arrow = { id: 'arrow-1', kind: 'arrow', start: { x: 10, y: 20 }, end: { x: 10, y: 20 } };
    mocks.createDrawing.mockReturnValue(arrow);
    mocks.readDrawing.mockReturnValue(arrow);
    mocks.updateDrawing.mockReturnValue(arrow);
    const { bindings, canvas, handlers } = createBindings('arrow');
    handlers.handleMouseDown(pointerEvent() as never);
    expect(bindings.setDrawSession).toHaveBeenCalledWith(
      expect.objectContaining({ arrowDrawFromTip: true })
    );
    expect(canvas.setCursor).toHaveBeenCalledWith('tool-cursor');
    mocks.state.toolSettings.arrow.drawFromTip = false;
    handlers.handleMouseMove(pointerEvent({ point: { x: 40, y: 35 } }) as never);
    expect(mocks.updateDrawing).toHaveBeenCalledWith(
      expect.objectContaining({ arrowFreeAngle: true, arrowFromTip: true })
    );
  });

  it('routes drawing starts and ignores non-drawing pointer paths', () => {
    const ignored = createBindings('select');
    ignored.handlers.handleMouseDown(pointerEvent() as never);
    ignored.handlers.handleMouseDown(pointerEvent({ button: 2 }) as never);
    expect(mocks.createDrawing).not.toHaveBeenCalled();

    const cropped = createBindings('crop');
    mocks.cropDown.mockReturnValueOnce(true);
    cropped.handlers.handleMouseDown(pointerEvent() as never);
    expect(mocks.cropDown).toHaveBeenCalled();

    const step = createBindings('step');
    step.handlers.handleMouseDown(pointerEvent() as never);
    expect(mocks.stepDown).toHaveBeenCalled();
    expect(step.bindings.commitHistory).toHaveBeenCalledOnce();
    expect(step.bindings.syncRuntimeState).toHaveBeenCalledOnce();

    const frame = createBindings('frame-annotation');
    frame.handlers.handleMouseDown(pointerEvent() as never);
    expect(frame.bindings.startDrawSession).not.toHaveBeenCalled();
    expect(frame.handlers.handlePathCreated({} as never)).toBeUndefined();
    expect(frame.handlers.handleMouseDownBefore({} as never)).toBeUndefined();
  });

  it('leaves the expansion guide handles interactive without starting a crop draft', () => {
    mocks.state.canvasCropMode = 'expand';
    const { bindings, canvas, handlers } = createBindings('crop');
    canvas.getActiveObjects.mockReturnValue([{ sniptaleRole: 'crop-guide' }]);
    handlers.handleMouseDown({
      ...pointerEvent(),
      target: { sniptaleRole: 'crop-guide' },
    } as never);

    expect(mocks.cropDown).toHaveBeenCalledOnce();
    expect(bindings.startDrawSession).not.toHaveBeenCalled();
    expect(canvas.skipTargetFind).toBe(false);
    expect(canvas.discardActiveObject).not.toHaveBeenCalled();
  });

  it('starts a fresh expansion selection on empty workspace', () => {
    mocks.state.canvasCropMode = 'expand';
    const { handlers } = createBindings('crop');
    handlers.handleMouseDown(pointerEvent() as never);
    expect(mocks.cropDown).toHaveBeenCalledOnce();
  });

  it('does not start any drawing tool or change selection on a middle click', () => {
    for (const tool of ['pencil', 'shape', 'text', 'blur', 'crop', 'step']) {
      const { bindings, canvas, handlers } = createBindings(tool);
      canvas.getActiveObjects.mockReturnValue([{}]);
      handlers.handleMouseDown(pointerEvent({ button: 1 }) as never);

      expect(bindings.startDrawSession).not.toHaveBeenCalled();
      expect(canvas.discardActiveObject).not.toHaveBeenCalled();
      expect(canvas.setActiveObject).not.toHaveBeenCalled();
      expect(mocks.cropDown).not.toHaveBeenCalled();
      expect(mocks.stepDown).not.toHaveBeenCalled();
    }
  });

  it('creates shared vector, shape, text, and blur drafts through their canonical owners', () => {
    const pencilDrawing = {
      id: 'pencil-1',
      kind: 'pencil',
      color: '#111111',
      width: 4,
      samples: [{ x: 10, y: 20, t: 10 }],
    };
    mocks.createDrawing.mockReturnValueOnce(pencilDrawing);
    const pencil = createBindings('pencil');
    pencil.canvas.getActiveObjects.mockReturnValue([{ sniptaleType: 'pencil' }]);
    pencil.canvas.discardActiveObject.mockImplementation(() => {
      pencil.canvas.getActiveObjects.mockReturnValue([]);
    });
    pencil.handlers.handleMouseDown(pointerEvent() as never);
    expect(pencil.canvas.discardActiveObject).toHaveBeenCalledOnce();
    expect(mocks.createFabric).toHaveBeenCalledWith(pencilDrawing, 1);
    expect(pencil.bindings.prepareObject).toHaveBeenCalled();
    expect(pencil.bindings.startDrawSession).toHaveBeenCalledWith(
      'pencil',
      { x: 10, y: 20 },
      expect.any(Object),
      null
    );
    expect(pencil.canvas.skipTargetFind).toBe(true);

    const shapeDrawing = {
      id: 'shape-1',
      kind: 'rectangle',
      bounds: { x: 10, y: 20, width: 1, height: 1 },
      color: '#111111',
      fillColor: null,
      width: 4,
    };
    mocks.createDrawing.mockReturnValueOnce(shapeDrawing);
    const shape = createBindings('shape');
    shape.handlers.handleMouseDown(pointerEvent() as never);
    expect(mocks.createFabric).toHaveBeenCalledWith(shapeDrawing, 1);

    const text = createBindings('text');
    text.handlers.handleMouseDown(pointerEvent() as never);
    expect(mocks.createFabric).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'text', text: '', fontFamily: 'handwritten' }),
      1
    );

    const blur = createBindings('blur');
    blur.handlers.handleMouseDown(pointerEvent() as never);
    expect(mocks.createBlur).toHaveBeenCalledWith(
      expect.objectContaining({ drawing: expect.objectContaining({ kind: 'blur' }) })
    );
    expect(blur.bindings.startDrawSession).toHaveBeenCalledWith(
      'blur',
      { x: 10, y: 20 },
      expect.any(Object),
      null
    );
  });

  it('updates blur bounds, live paths, and replacement geometry', () => {
    const blurObject = { set: vi.fn(), setCoords: vi.fn() };
    const blurDrawing = { id: 'blur-1', kind: 'blur', bounds: { x: 1, y: 2, width: 1, height: 1 } };
    const blur = createBindings('blur');
    blur.bindings.getDrawSession.mockReturnValue({
      object: blurObject,
      start: { x: 1, y: 2 },
      tool: 'blur',
    });
    mocks.readDrawing.mockReturnValueOnce(blurDrawing);
    mocks.updateDrawing.mockReturnValueOnce(blurDrawing);
    blur.handlers.handleMouseMove(pointerEvent({ point: { x: 31, y: 42 } }) as never);
    expect(blurObject.set).toHaveBeenCalledWith({ left: 1, top: 2, width: 30, height: 40 });
    expect(mocks.writeDrawing).toHaveBeenCalledWith(
      blurObject,
      expect.objectContaining({ bounds: { x: 1, y: 2, width: 30, height: 40 } })
    );

    const path = createBindings('pencil');
    const pathObject = { id: 'path-object' };
    path.bindings.getDrawSession.mockReturnValue({
      object: pathObject,
      start: { x: 1, y: 2 },
      tool: 'pencil',
    });
    const current = { id: 'pencil-1', kind: 'pencil' };
    const next = { id: 'pencil-1', kind: 'pencil' };
    mocks.readDrawing.mockReturnValue(current);
    mocks.updateDrawing.mockReturnValue(next);
    mocks.updatePath.mockReturnValueOnce(true);
    path.handlers.handleMouseMove(pointerEvent() as never);
    expect(mocks.stageDrawing).toHaveBeenCalledWith(pathObject, expect.objectContaining(next));
    expect(mocks.updatePath).not.toHaveBeenCalled();

    mocks.stageDrawing.mockClear();
    path.handlers.handleMouseMove(pointerEvent() as never);
    expect(mocks.stageDrawing).toHaveBeenCalledOnce();
    expect(path.canvas.remove).not.toHaveBeenCalled();
  });

  it('expands a crop guide from its pointer origin without shared drawing metadata', () => {
    const cropObject = { set: vi.fn(), setCoords: vi.fn() };
    const crop = createBindings('crop');
    crop.bindings.getDrawSession.mockReturnValue({
      object: cropObject,
      start: { x: 1, y: 2 },
      tool: 'crop',
    });
    mocks.createBounds.mockReturnValueOnce({ x: 1, y: 2, width: 30, height: 40 });

    crop.handlers.handleMouseMove({
      e: new MouseEvent('mousemove', { bubbles: true, clientX: 31, clientY: 42 }),
    });

    expect(mocks.readDrawing).not.toHaveBeenCalled();
    expect(cropObject.set).toHaveBeenCalledWith({
      height: 40,
      left: 1,
      scaleX: 1,
      scaleY: 1,
      top: 2,
      width: 30,
    });
    expect(cropObject.setCoords).toHaveBeenCalledOnce();
    expect(crop.canvas.requestRenderAll).toHaveBeenCalledOnce();
  });

  it('keeps the live bounded crop rectangle inside the image while dragging from outside', () => {
    const cropObject = { set: vi.fn(), setCoords: vi.fn() };
    const crop = createBindings('crop');
    crop.bindings.getDrawSession.mockReturnValue({
      object: cropObject,
      start: { x: -50, y: -30 },
      tool: 'crop',
    });
    mocks.createBounds.mockImplementationOnce((start, point) => ({
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    }));

    crop.handlers.handleMouseMove(pointerEvent({ point: { x: 900, y: 700 } }) as never);

    expect(cropObject.set).toHaveBeenCalledWith({
      left: 0,
      top: 0,
      width: 800,
      height: 600,
      scaleX: 1,
      scaleY: 1,
    });
  });
});

describe('drawing beyond the image and canvas', () => {
  beforeEach(resetDrawingMocks);

  it('keeps a free crop draft inside the scrollable workspace while dragging beyond its edge', () => {
    mocks.state.canvasCropMode = 'expand';
    const cropObject = { set: vi.fn(), setCoords: vi.fn() };
    const crop = createBindings('crop');
    crop.bindings.getDrawSession.mockReturnValue({
      object: cropObject,
      start: { x: -100, y: -80 },
      tool: 'crop',
    });
    mocks.createBounds.mockImplementationOnce((start, point) => ({
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    }));

    crop.handlers.handleMouseMove(pointerEvent({ point: { x: 5000, y: 5000 } }) as never);

    expect(mocks.createBounds).toHaveBeenCalledWith({ x: -100, y: -80 }, { x: 2828, y: 2628 });
    expect(cropObject.set).toHaveBeenCalledWith({
      left: -100,
      top: -80,
      width: 2928,
      height: 2708,
      scaleX: 1,
      scaleY: 1,
    });
  });

  it('continues and completes a drawing when the pointer leaves the Fabric canvas', () => {
    const path = createBindings('marker');
    const pathObject = { id: 'path-object' };
    path.bindings.getDrawSession.mockReturnValue({
      object: pathObject,
      start: { x: 1, y: 2 },
      tool: 'marker',
    });
    const current = { id: 'marker-1', kind: 'marker' };
    const next = { id: 'marker-1', kind: 'marker' };
    mocks.readDrawing.mockReturnValue(current);
    mocks.updateDrawing.mockReturnValue(next);
    mocks.updatePath.mockReturnValue(true);

    const outside = document.createElement('div');
    const move = new MouseEvent('mousemove', { bubbles: true, buttons: 1 });
    Object.defineProperty(move, 'target', { value: outside });
    path.handlers.handleMouseMove({ e: move });

    expect(mocks.appendSamples).toHaveBeenCalledOnce();
    expect(mocks.stageDrawing).toHaveBeenCalledWith(pathObject, expect.objectContaining(next));

    path.handlers.handleMouseUp();
    expect(mocks.complete).toHaveBeenCalledWith(path.bindings);
  });
});

describe('drawing pointer continuity', () => {
  beforeEach(resetDrawingMocks);

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps drawing from the window move fallback when Fabric drops an in-canvas move', () => {
    const path = createBindings('pencil');
    const pathObject = { id: 'path-object' };
    path.bindings.getDrawSession.mockReturnValue({
      object: pathObject,
      start: { x: 1, y: 2 },
      tool: 'pencil',
    });
    mocks.readDrawing.mockReturnValue({ id: 'pencil-1', kind: 'pencil' });
    mocks.updateDrawing.mockReturnValue({ id: 'pencil-1', kind: 'pencil' });
    mocks.updatePath.mockReturnValue(true);
    const move = new MouseEvent('mousemove', { bubbles: true, buttons: 1 });
    path.canvas.upperCanvasEl.dispatchEvent(move);

    path.handlers.handleMouseMove({ e: move });

    expect(mocks.appendSamples).toHaveBeenCalledOnce();
    expect(mocks.stageDrawing).toHaveBeenCalledOnce();
  });

  it('deduplicates a move handled by both Fabric and the window fallback', () => {
    const path = createBindings('marker');
    const pathObject = { id: 'path-object' };
    path.bindings.getDrawSession.mockReturnValue({
      object: pathObject,
      start: { x: 1, y: 2 },
      tool: 'marker',
    });
    mocks.readDrawing.mockReturnValue({ id: 'marker-1', kind: 'marker' });
    mocks.updateDrawing.mockReturnValue({ id: 'marker-1', kind: 'marker' });
    mocks.updatePath.mockReturnValue(true);
    const move = new MouseEvent('mousemove', { bubbles: true, buttons: 1 });

    path.handlers.handleMouseMove({ e: move });
    path.handlers.handleMouseMove({ e: move });

    expect(mocks.appendSamples).toHaveBeenCalledOnce();
    expect(mocks.stageDrawing).toHaveBeenCalledOnce();
  });

  it.each(['pencil', 'marker'] as const)(
    'finishes %s before ingesting a move with primary released',
    (tool) => {
      const path = createBindings(tool);
      path.bindings.getDrawSession.mockReturnValue({
        object: { id: 'path-object' },
        start: { x: 1, y: 2 },
        tool,
      });
      const move = new MouseEvent('mousemove', { buttons: 2 });
      path.handlers.handleMouseMove({ e: move });
      expect(mocks.complete).toHaveBeenCalledWith(path.bindings);
      expect(mocks.appendSamples).not.toHaveBeenCalled();
      expect(mocks.stageDrawing).not.toHaveBeenCalled();
    }
  );

  it('starts resizing a geometric draft on the first window move without a hold delay', () => {
    const shape = createBindings('shape');
    const shapeObject = { id: 'shape-object' };
    shape.bindings.getDrawSession.mockReturnValue({
      object: shapeObject,
      start: { x: 1, y: 2 },
      tool: 'shape',
    });
    mocks.readDrawing.mockReturnValue({ id: 'shape-1', kind: 'rectangle' });
    mocks.updateDrawing.mockReturnValue({ id: 'shape-1', kind: 'rectangle' });
    const move = new MouseEvent('mousemove', { bubbles: true, buttons: 1 });

    shape.handlers.handleMouseMove({ e: move });

    expect(mocks.updateShape).toHaveBeenCalledWith(
      shapeObject,
      expect.objectContaining({ id: 'shape-1', kind: 'rectangle' })
    );
    expect(shape.canvas.remove).not.toHaveBeenCalled();
    expect(shape.canvas.add).not.toHaveBeenCalled();
  });

  it('ingests a pointer move immediately while deduplicating Fabric and window delivery', () => {
    const requestFrame = vi.spyOn(globalThis, 'requestAnimationFrame');
    const path = createBindings('pencil');
    const pathObject = { id: 'path-object' };
    path.bindings.getDrawSession.mockReturnValue({
      object: pathObject,
      start: { x: 1, y: 2 },
      tool: 'pencil',
    });
    mocks.readDrawing.mockReturnValue({ id: 'pencil-1', kind: 'pencil', samples: [] });
    mocks.updatePath.mockReturnValue(true);
    const move = new Event('pointermove') as PointerEvent;
    Object.defineProperties(move, {
      ctrlKey: { value: false },
      pointerId: { value: 7 },
      shiftKey: { value: false },
      timeStamp: { value: 20 },
    });

    path.handlers.handleMouseMove({ e: move });
    path.handlers.handleWindowPointerMove(move);

    expect(mocks.appendSamples).toHaveBeenCalledOnce();
    expect(mocks.stageDrawing).toHaveBeenCalledOnce();
    expect(requestFrame).not.toHaveBeenCalled();
  });

  it('cancels queued drawing work and the Fabric transform on pointer cancellation', () => {
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(() => 12)
    );
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
    const path = createBindings('pencil');
    path.canvas._currentTransform = {};
    path.bindings.getDrawSession.mockReturnValue({
      object: { id: 'path-object' },
      start: { x: 1, y: 2 },
      tool: 'pencil',
    });
    const move = new Event('pointermove') as PointerEvent;
    Object.defineProperties(move, {
      ctrlKey: { value: false },
      pointerId: { value: 7 },
      shiftKey: { value: false },
    });

    path.handlers.handleWindowPointerMove(move);
    path.handlers.handlePointerCancel(move);

    expect(path.canvas.endCurrentTransform).toHaveBeenCalledWith(move);
    expect(path.bindings.cancelTransientInteraction).toHaveBeenCalledOnce();
    expect(mocks.updatePath).not.toHaveBeenCalled();
  });

  it('does not repeat state cancellation after an external terminal path', () => {
    const path = createBindings('pencil');
    path.canvas._currentTransform = {};
    mocks.createDrawing.mockReturnValue({ id: 'pencil-1', kind: 'pencil' });
    path.handlers.handleMouseDown(fabricPointerEvent(7));
    path.bindings.getDrawSession.mockReturnValue({ tool: 'pencil' });
    path.bindings.cancelTransientInteraction();
    path.bindings.getDrawSession.mockReturnValue(null);
    const cancel = fabricPointerEvent(7).e;

    path.handlers.handlePointerCancel(cancel);
    path.handlers.handlePointerCancel(cancel);

    expect(path.bindings.cancelTransientInteraction).toHaveBeenCalledOnce();
    expect(path.canvas.endCurrentTransform).toHaveBeenCalledOnce();
  });

  it('only lets the initiating pointer complete through the Fabric mouse-up route', () => {
    const path = createBindings('pencil');
    mocks.createDrawing.mockReturnValue({ id: 'pencil-1', kind: 'pencil' });
    path.handlers.handleMouseDown(fabricPointerEvent(7));

    path.handlers.handleMouseUp(fabricPointerEvent(8));
    expect(mocks.complete).not.toHaveBeenCalled();

    path.handlers.handleMouseUp(fabricPointerEvent(7));
    expect(mocks.complete).toHaveBeenCalledWith(path.bindings);
  });

  it('terminates a stale drawing session before Fabric caches a rapid transform target', () => {
    const shape = createBindings('shape');
    shape.bindings.getDrawSession.mockReturnValue({ tool: 'shape' });
    const down = new Event('pointerdown') as PointerEvent;
    Object.defineProperties(down, {
      button: { value: 0 },
      isPrimary: { value: true },
      pointerId: { value: 7 },
    });

    shape.handlers.handlePointerDownBeforeFabric(down);

    expect(shape.bindings.cancelTransientInteraction).toHaveBeenCalledOnce();
  });

  it('recovers from a stale first-point session and lets the next pointer draw immediately', () => {
    const path = createBindings('pencil');
    mocks.createDrawing.mockReturnValue({
      id: 'pencil-1',
      kind: 'pencil',
      samples: [{ x: 10, y: 20, t: 10 }],
    });
    path.handlers.handleMouseDown(fabricPointerEvent(7));

    const replacementDown = new Event('pointerdown') as PointerEvent;
    Object.defineProperties(replacementDown, {
      button: { value: 0 },
      isPrimary: { value: true },
      pointerId: { value: 8 },
    });
    path.handlers.handlePointerDownBeforeFabric(replacementDown);
    path.handlers.handleMouseDown(fabricPointerEvent(8));

    mocks.readDrawing.mockReturnValue({ id: 'pencil-2', kind: 'pencil', samples: [] });
    const move = new Event('pointermove') as PointerEvent;
    Object.defineProperties(move, {
      ctrlKey: { value: false },
      pointerId: { value: 8 },
      shiftKey: { value: false },
      timeStamp: { value: 20 },
    });
    path.handlers.handleWindowPointerMove(move);

    expect(path.bindings.cancelTransientInteraction).toHaveBeenCalledOnce();
    expect(path.bindings.startDrawSession).toHaveBeenCalledTimes(2);
    expect(mocks.appendSamples).toHaveBeenCalledOnce();
    expect(mocks.stageDrawing).toHaveBeenCalledOnce();
  });
});

describe('drawing selection interactions', () => {
  beforeEach(resetDrawingMocks);

  it.each([true, false])(
    'does not activate text from a rotation control with target=%s',
    (hasTarget) => {
      const target = new FabricObject();
      target.__corner = 'mtr';
      mocks.isTextTarget.mockReturnValue(true);
      const text = createBindings('text');
      text.handlers.handleMouseDown({
        e: new MouseEvent('mousedown', { button: 0 }),
        ...(hasTarget ? { target } : {}),
        transform: { target },
      });
      text.handlers.handleMouseUp();
      expect(mocks.activateTextTarget).not.toHaveBeenCalled();
      expect(text.bindings.startDrawSession).not.toHaveBeenCalled();
    }
  );

  it('edits an existing text on click, but completes drawing after a drag or ordinary mouse-up', () => {
    const target = { isEditing: false };
    mocks.isTextTarget.mockReturnValue(true);
    const text = createBindings('text');
    text.handlers.handleMouseDown({ ...pointerEvent(), target } as never);
    text.handlers.handleMouseUp();
    expect(text.canvas.setActiveObject).toHaveBeenCalledWith(target, expect.any(Object));
    expect(mocks.activateTextTarget).toHaveBeenCalledWith(
      text.canvas,
      target,
      expect.any(Function),
      { selectAll: false }
    );

    text.handlers.handleMouseDown({ ...pointerEvent(), target } as never);
    text.handlers.handleMouseMove(pointerEvent({ point: { x: 100, y: 100 } }) as never);
    text.handlers.handleMouseUp();
    expect(mocks.complete).toHaveBeenCalledWith(text.bindings);

    const ordinary = createBindings('arrow');
    ordinary.handlers.handleMouseUp();
    expect(mocks.complete).toHaveBeenCalledWith(ordinary.bindings);
  });

  it('lets Fabric transform a selected drawing instead of starting another drawing', () => {
    const selected = new FabricObject();
    selected.__corner = 'br';
    selected.sniptaleId = 'shape-1';
    mocks.isDrawingSelection.mockReturnValueOnce(true);
    mocks.createDrawing.mockReturnValue({ id: 'shape-2', kind: 'rectangle' });
    const shape = createBindings('shape');

    shape.handlers.handleMouseDown({
      e: new MouseEvent('mousedown', { button: 0 }),
      target: selected,
      transform: { target: selected },
    });

    expect(mocks.createDrawing).not.toHaveBeenCalled();
    expect(shape.bindings.startDrawSession).not.toHaveBeenCalled();
  });

  it('lets Fabric move an all-drawing ActiveSelection without starting another drawing', () => {
    const selected = new FabricObject();
    mocks.isDrawingSelection.mockReturnValueOnce(true);
    const shape = createBindings('shape');

    shape.handlers.handleMouseDown({
      e: new MouseEvent('mousedown', { button: 0 }),
      target: selected,
      transform: { target: selected },
    });

    expect(mocks.isDrawingSelection).toHaveBeenCalledWith(selected);
    expect(mocks.createDrawing).not.toHaveBeenCalled();
    expect(shape.bindings.startDrawSession).not.toHaveBeenCalled();
  });
});

it.each(['pencil', 'marker'])('does not repaint the committed scene on %s moves', (kind) => {
  resetDrawingMocks();
  const path = createBindings(kind);
  path.bindings.setDrawSession({
    object: new FabricObject({ visible: false }),
    pointerId: null,
    start: { x: 0, y: 0 },
    tool: kind,
  });
  mocks.readDrawing.mockReturnValue({ id: 'live-stroke', kind, samples: [] });
  for (let i = 0; i < 8; i++) {
    path.handlers.handleMouseMove(pointerEvent({ point: { x: i, y: i } }) as never);
  }
  expect(mocks.stageDrawing).toHaveBeenCalledTimes(8);
  expect(path.canvas.requestRenderAll).not.toHaveBeenCalled();
});

it('starts cleanup from Blur through the Simplify raster path while keeping the Blur gesture', () => {
  resetDrawingMocks();
  mocks.state.toolSettings.blur.clean = true;
  const { bindings, handlers } = createBindings('blur');
  handlers.handleMouseDown(pointerEvent() as never);
  expect(mocks.createBlur).not.toHaveBeenCalled();
  expect(mocks.writeDrawing).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({
      kind: 'simplify',
      blurAmount: 20,
      settings: expect.objectContaining({ erase: true, content: 'all' }),
    })
  );
  expect(bindings.startDrawSession).toHaveBeenCalledWith(
    'blur',
    expect.anything(),
    expect.anything(),
    null
  );
  mocks.state.toolSettings.blur.clean = false;
});

it('restores a native transform on pointercancel without clearing its accepted selection', () => {
  const instance = createBindings('select');
  instance.canvas._currentTransform = {};
  instance.handlers.handlePointerCancel(new Event('pointercancel') as PointerEvent);
  expect(instance.canvas.endCurrentTransform).toHaveBeenCalledOnce();
  expect(instance.bindings.syncRuntimeState).toHaveBeenCalledOnce();
  expect(instance.bindings.cancelTransientInteraction).not.toHaveBeenCalled();
  expect(instance.canvas.discardActiveObject).not.toHaveBeenCalled();
});

it.each(
  ['pencil', 'marker'].flatMap((kind) => [
    { kind, zoom: 0.2, cssX: 0.5, cssY: 1.5, backing: 2 },
    { kind, zoom: 1, cssX: 1, cssY: 1, backing: 3 },
    { kind, zoom: 4, cssX: 2, cssY: 0.75, backing: 2.5 },
  ])
)(
  'projects every coalesced $kind sample independently at zoom$zoom',
  ({ kind, zoom, cssX, cssY, backing }) => {
    resetDrawingMocks();
    const path = createBindings(kind);
    const object = new FabricObject({ visible: false });
    const seed = [{ x: 10, y: 30, t: 50 }];
    path.bindings.setDrawSession({ object, pointerId: 7, start: { x: 10, y: 30 }, tool: kind });
    mocks.readDrawing.mockReturnValue({ id: 'coalesced-stroke', kind, samples: seed });
    const pan = { x: 35, y: 45 };
    const expected = [
      { x: 40, y: 70, t: 101 },
      { x: 80, y: 100, t: 107 },
      { x: 120, y: 130, t: 115 },
    ];
    Object.assign(path.canvas, {
      viewportTransform: [zoom, 0, 0, zoom, pan.x, pan.y],
      getWidth: () => 800,
      getHeight: () => 600,
    });
    path.canvas.upperCanvasEl.width = 800 * backing;
    path.canvas.upperCanvasEl.height = 600 * backing;
    vi.spyOn(path.canvas.upperCanvasEl, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(120, 80, 800 * cssX, 600 * cssY)
    );
    // Fabric caches the dispatch event's scene point while its mouse:move handler runs.
    path.canvas.getScenePoint.mockReturnValue({ x: 120, y: 130 });
    const samples = expected.map(({ x, y, t }) =>
      createTypedTestFixture<PointerEvent>({
        clientX: 120 + (x * zoom + pan.x) * cssX,
        clientY: 80 + (y * zoom + pan.y) * cssY,
        timeStamp: t,
      })
    );
    const event = createTypedTestFixture<PointerEvent>({
      clientX: samples[2]!.clientX,
      clientY: samples[2]!.clientY,
      pointerId: 7,
      ctrlKey: false,
      shiftKey: false,
      timeStamp: 115,
      getCoalescedEvents: () => samples,
      composedPath: () => [path.canvas.upperCanvasEl, window],
    });
    path.handlers.handleMouseMove({ e: event });
    path.handlers.handleWindowPointerMove(event);
    path.handlers.handleMouseMove({ e: event });
    expect(mocks.appendSamples).toHaveBeenCalledTimes(1);
    expect(mocks.stageDrawing).toHaveBeenCalledTimes(1);
    const additions = mocks.appendSamples.mock.calls[0]![1];
    expect(additions).toHaveLength(3);
    for (const [index, point] of expected.entries())
      expect(additions![index]).toMatchObject({
        x: expect.closeTo(point.x, 6),
        y: expect.closeTo(point.y, 6),
        t: point.t,
      });
    expect(mocks.appendSamples).toHaveBeenCalledWith(seed, expect.any(Array), kind === 'pencil');
  }
);
