// @vitest-environment jsdom
import type { Canvas, FabricObject } from 'fabric';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachEditorDrawingSelectionContinuityObject,
  beginEditorDrawingSelectionContinuity,
  clearEditorDrawingSelectionContinuity,
  getEditorDrawingSelectionContinuityTool,
  reconcileEditorDrawingSelectionContinuity,
  replaceEditorDrawingSelectionContinuityObject,
  subscribeEditorDrawingSelectionContinuity,
  type EditorDrawingSelectionContinuityTool,
} from './selection-actions-continuity';
import { createDiscardDrawWorkflowState } from './completion-discard';
import { deferEditorFreehandCompletion, flushEditorFreehandCompletion } from './released';
import { cancelEditorTransientInteraction } from '../input/canvas-actions/transient';
import {
  clearSelectionForController,
  setActiveToolForController,
  suspendToolModeForController,
} from '../instance/actions/lifecycle/tool-mode';
import { createEditorDrawingEventHandlers } from '../events/drawing';

function createMockCanvas() {
  const objects: FabricObject[] = [];
  let activeObjects: FabricObject[] = [];
  const canvas = {
    _currentTransform: null as unknown,
    disposed: false,
    destroyed: false,
    defaultCursor: 'crosshair',
    skipTargetFind: false,
    upperCanvasEl: document.createElement('canvas'),
    add: vi.fn((object: FabricObject) => {
      objects.push(object);
    }),
    remove: vi.fn((object: FabricObject) => {
      const index = objects.indexOf(object);
      if (index >= 0) objects.splice(index, 1);
      activeObjects = activeObjects.filter((item) => item !== object);
    }),
    getObjects: vi.fn(() => [...objects]),
    getActiveObjects: vi.fn(() => [...activeObjects]),
    getActiveObject: vi.fn(() => activeObjects[0]),
    setActiveObject: vi.fn((object: FabricObject) => {
      activeObjects = [object];
    }),
    discardActiveObject: vi.fn(() => {
      activeObjects = [];
    }),
    getScenePoint: vi.fn(() => ({ x: 40, y: 50 })),
    setCursor: vi.fn(),
    requestRenderAll: vi.fn(),
    renderTop: vi.fn(),
    setObjects(next: FabricObject[]) {
      objects.splice(0, objects.length, ...next);
    },
    setActive(next: FabricObject[]) {
      activeObjects = [...next];
    },
  };
  return canvas as unknown as Canvas & {
    setObjects(next: FabricObject[]): void;
    setActive(next: FabricObject[]): void;
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('editor drawing selection actions continuity', () => {
  it.each(['shape', 'arrow', 'blur', 'simplify', 'text', 'pencil', 'marker'] as const)(
    'captures continuity in mouse:down:before before native Fabric discard and keeps it through mouse:down for %s',
    (tool: EditorDrawingSelectionContinuityTool) => {
      const canvas = createMockCanvas();
      const existing = { sniptaleId: `${tool}-1`, sniptaleType: tool } as unknown as FabricObject;
      canvas.setObjects([existing]);
      canvas.setActive([existing]);

      let continuityObservedDuringNativeDiscard: string | null = null;
      let activeCountObservedDuringNativeDiscard = -1;
      let drawSession: { tool: string; object: FabricObject } | null = null;

      const bindings = {
        getCanvas: () => canvas,
        getSource: () => ({ left: 0, top: 0, displayWidth: 400, displayHeight: 300 }),
        getActiveTool: () => tool,
        getDrawSession: () => drawSession,
        setDrawSession: (next: typeof drawSession) => {
          drawSession = next;
        },
        nextLabelIndex: () => 2,
        prepareObject: vi.fn(),
        startDrawSession: vi.fn((sessionTool: string, _point: unknown, object: FabricObject) => {
          drawSession = { tool: sessionTool, object };
          canvas.add(object);
          attachEditorDrawingSelectionContinuityObject(canvas, sessionTool, object);
        }),
        cancelTransientInteraction: vi.fn(() => false),
        commitHistory: vi.fn(),
        syncRuntimeState: vi.fn(() => {
          reconcileEditorDrawingSelectionContinuity(canvas, canvas.getActiveObjects().length > 0);
          continuityObservedDuringNativeDiscard = getEditorDrawingSelectionContinuityTool(canvas);
          activeCountObservedDuringNativeDiscard = canvas.getActiveObjects().length;
        }),
      };

      const handlers = createEditorDrawingEventHandlers(bindings as never);
      const pointerDownEvent = {
        button: 0,
        isPrimary: true,
        ctrlKey: false,
        shiftKey: false,
        timeStamp: 10,
      };

      // 1. Fabric fires mouse:down:before while existing object is still active
      handlers.handleMouseDownBefore({ e: pointerDownEvent } as never);
      expect(getEditorDrawingSelectionContinuityTool(canvas)).toBe(tool);

      // 2. Native Fabric _shouldClearSelection / _discardActiveObject runs before mouse:down
      canvas.discardActiveObject();
      bindings.syncRuntimeState();
      expect(continuityObservedDuringNativeDiscard).toBe(tool);
      expect(activeCountObservedDuringNativeDiscard).toBe(0);
      expect(canvas.getActiveObjects()).toEqual([]);

      // 3. Fabric fires mouse:down with active selection ALREADY empty
      handlers.handleMouseDown({ e: pointerDownEvent } as never);
      expect(canvas.getActiveObjects()).toEqual([]);
      expect(bindings.getDrawSession()?.tool).toBe(tool);
      expect(getEditorDrawingSelectionContinuityTool(canvas)).toBe(tool);

      // 4. Reconciling when real selection returns (new object committed) clears continuity
      reconcileEditorDrawingSelectionContinuity(canvas, true);
      expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();
    }
  );

  it('clears pre-event continuity when mouse:down guard rejects or pointer cancels before creation', () => {
    const canvas = createMockCanvas();
    const existing = { sniptaleId: 'arrow-1', sniptaleType: 'arrow' } as unknown as FabricObject;
    canvas.setObjects([existing]);
    canvas.setActive([existing]);

    const bindings = {
      getCanvas: () => canvas,
      getSource: () => ({ left: 0, top: 0, displayWidth: 400, displayHeight: 300 }),
      getActiveTool: () => 'arrow',
      getDrawSession: () => null,
      setDrawSession: vi.fn(),
      nextLabelIndex: () => 2,
      prepareObject: vi.fn(),
      startDrawSession: vi.fn(),
      cancelTransientInteraction: vi.fn(() => false),
      commitHistory: vi.fn(),
      syncRuntimeState: vi.fn(),
    };
    const handlers = createEditorDrawingEventHandlers(bindings as never);
    const downEvent = {
      button: 0,
      isPrimary: true,
      ctrlKey: false,
      shiftKey: false,
      timeStamp: 10,
    };

    // Corner transform guard rejects in mouse:down -> pre-event continuity must clear
    handlers.handleMouseDownBefore({ e: downEvent } as never);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBe('arrow');
    canvas.discardActiveObject();
    handlers.handleMouseDown({
      e: downEvent,
      transform: { target: { __corner: 'br' } },
    } as never);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();
    expect(bindings.startDrawSession).not.toHaveBeenCalled();

    // Pointer cancel after mouse:down:before without mouse:down -> pre-event continuity must clear
    canvas.setActive([existing]);
    handlers.handleMouseDownBefore({ e: downEvent } as never);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBe('arrow');
    handlers.handlePointerCancel({ isPrimary: true } as never);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();

    // Clicking a corner handle directly in mouse:down:before -> continuity never starts
    canvas.setActive([existing]);
    handlers.handleMouseDownBefore({
      e: downEvent,
      target: { __corner: 'tl' },
    } as never);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();
  });

  it('does not start continuity when no object is selected or selected type differs from active tool', () => {
    const canvas = createMockCanvas();
    const other = { sniptaleId: 'arrow-1', sniptaleType: 'arrow' } as unknown as FabricObject;
    canvas.setObjects([other]);
    canvas.setActive([other]);

    let drawSession: unknown = null;
    const bindings = {
      getCanvas: () => canvas,
      getSource: () => ({ left: 0, top: 0, displayWidth: 400, displayHeight: 300 }),
      getActiveTool: () => 'shape',
      getDrawSession: () => drawSession,
      setDrawSession: (next: unknown) => {
        drawSession = next;
      },
      nextLabelIndex: () => 1,
      prepareObject: vi.fn(),
      startDrawSession: vi.fn((tool: string, _point: unknown, object: FabricObject) => {
        drawSession = { tool, object };
      }),
      cancelTransientInteraction: vi.fn(() => false),
      commitHistory: vi.fn(),
      syncRuntimeState: vi.fn(),
    };
    const handlers = createEditorDrawingEventHandlers(bindings as never);
    handlers.handleMouseDown({
      e: { button: 0, ctrlKey: false, shiftKey: false, timeStamp: 10 },
    } as never);

    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();
  });

  it('clears continuity on discard, cancel, undo, tool switch, deselect and freehand flush', () => {
    const canvas = createMockCanvas();
    const listener = vi.fn();
    const unsubscribe = subscribeEditorDrawingSelectionContinuity(canvas, listener);

    // 1. Discard (too-small)
    const draft1 = { sniptaleId: 'draft-1', sniptaleType: 'shape' } as unknown as FabricObject;
    beginEditorDrawingSelectionContinuity(canvas, 'shape');
    canvas.add(draft1);
    attachEditorDrawingSelectionContinuityObject(canvas, 'shape', draft1);
    createDiscardDrawWorkflowState(
      canvas,
      {
        tool: 'shape',
        object: draft1,
        objectId: 'draft-1',
        pointerId: 1,
        start: { x: 0, y: 0 },
      } as never,
      vi.fn()
    );
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();

    // 2. Cancel transient interaction (Esc / pointercancel)
    const draft2 = { sniptaleId: 'draft-2', sniptaleType: 'arrow' } as unknown as FabricObject;
    beginEditorDrawingSelectionContinuity(canvas, 'arrow');
    canvas.add(draft2);
    attachEditorDrawingSelectionContinuityObject(canvas, 'arrow', draft2);
    cancelEditorTransientInteraction({
      canvas,
      drawSession: {
        tool: 'arrow',
        object: draft2,
        objectId: 'draft-2',
        pointerId: 1,
        start: { x: 0, y: 0 },
      } as never,
      cropGuide: null,
      activeTool: 'arrow',
      clearCropSelection: vi.fn(),
      switchToSelectTool: vi.fn(),
      syncRuntimeState: vi.fn(),
    });
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();

    // 3. Undo / document replay removes draft object -> reconcile clears continuity
    const draft3 = { sniptaleId: 'draft-3', sniptaleType: 'blur' } as unknown as FabricObject;
    const draft3Replacement = {
      sniptaleId: 'draft-3',
      sniptaleType: 'blur',
    } as unknown as FabricObject;
    beginEditorDrawingSelectionContinuity(canvas, 'blur');
    canvas.add(draft3);
    attachEditorDrawingSelectionContinuityObject(canvas, 'blur', draft3);
    canvas.remove(draft3);
    canvas.add(draft3Replacement);
    replaceEditorDrawingSelectionContinuityObject(canvas, draft3, draft3Replacement);
    reconcileEditorDrawingSelectionContinuity(canvas, false);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBe('blur');
    canvas.setObjects([]);
    reconcileEditorDrawingSelectionContinuity(canvas, false);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();

    // 4. Deferred freehand completion settles -> clears continuity
    const stroke = { sniptaleId: 'pencil-2', sniptaleType: 'pencil' } as unknown as FabricObject;
    beginEditorDrawingSelectionContinuity(canvas, 'pencil');
    canvas.add(stroke);
    attachEditorDrawingSelectionContinuityObject(canvas, 'pencil', stroke);
    deferEditorFreehandCompletion({
      canvas,
      object: stroke,
      complete: vi.fn(),
      onFailure: vi.fn(),
    });
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBe('pencil');
    flushEditorFreehandCompletion(canvas);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();

    // 5. Explicit clearSelection, tool switch, suspendToolMode
    const controller = {
      canvas,
      activeTool: 'shape' as const,
      toolModeEnabled: true,
      drawSession: null,
      cancelTransientInteraction: vi.fn(),
      syncRuntimeState: vi.fn(),
      applyToolMode: vi.fn(),
    };
    beginEditorDrawingSelectionContinuity(canvas, 'shape');
    clearSelectionForController(controller as never);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();
    expect(controller.syncRuntimeState).toHaveBeenCalledTimes(1);

    beginEditorDrawingSelectionContinuity(canvas, 'shape');
    setActiveToolForController(controller as never, 'arrow');
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();

    beginEditorDrawingSelectionContinuity(canvas, 'arrow');
    suspendToolModeForController(controller as never);
    expect(getEditorDrawingSelectionContinuityTool(canvas)).toBeNull();

    clearEditorDrawingSelectionContinuity(canvas);
    unsubscribe();
    expect(listener).toHaveBeenCalled();
  });
});
