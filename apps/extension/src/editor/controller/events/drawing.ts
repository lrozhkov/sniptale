import type { Canvas, FabricObject, TPointerEvent, Transform } from 'fabric';
import {
  createDrawingObject,
  createDrawingCleanup,
  clampDrawingTextWidth,
  resolveDrawingTextHeight,
  type DrawingObject,
} from '../../../features/drawing/public';
import { useEditorStore } from '../../state/useEditorStore';
import { cropDown } from '../crop-workflow/pointer';
import { activateTextTarget, isTextTarget } from './text-target';
import { releaseFreehandDrawWorkflowFromBindings } from './draw-completion';
import type { EditorControllerEventBindings, EditorControllerEventHandlers } from './types';
import { handleStepMouseDown } from '../tools/step-drawing/pointer';
import { isEditorDrawingSelection } from '../../drawing/object/metadata';
import { createEditorDrawingFabricObject } from '../../drawing/object/vector';
import { createEditorDrawingSimplifyObject } from '../../drawing/object/simplify';
import { createEditorDrawingBlurObject } from '../../drawing/object/blur';
import {
  beginEditorSelectionModifierGesture,
  finishEditorSelectionModifierGesture,
  finishEditorSelectionModifierMouseDown,
  type EditorSelectionModifierGesture,
} from './selection-modifiers';
import { updateEditorDrawingDraft } from './drawing-draft';
import {
  isEditorDrawingSessionPointer,
  readEditorDrawingPointerId,
} from './drawing-pointer-session';
import { endEditorCanvasTransform } from '../input/canvas-actions';
import { updateEditorDrawingArrowHover } from '../../drawing/object/controls/arrow';
import { getSingleSelectionType, isUserObject } from '../../document/model';
import {
  beginEditorDrawingSelectionContinuity,
  clearEditorDrawingSelectionContinuity,
  isEditorDrawingSelectionContinuityTool,
  type EditorDrawingSelectionContinuityTool,
} from '../draw-workflow/selection-actions-continuity';

function isPrimaryPointerEvent(event: TPointerEvent | undefined): boolean {
  if (!event) return false;
  if ('button' in event && event.button !== 0) return false;
  if ('isPrimary' in event && event.isPrimary === false) return false;
  return true;
}

function clearSelection(canvas: Canvas, bindings: EditorControllerEventBindings): void {
  if (canvas.getActiveObjects().length === 0) return;
  canvas.discardActiveObject();
  bindings.syncRuntimeState();
}

function getDrawingObjectType(drawing: Exclude<DrawingObject, { kind: 'blur' }>) {
  return drawing.kind === 'rectangle' ||
    drawing.kind === 'ellipse' ||
    drawing.kind === 'triangle' ||
    drawing.kind === 'parallelogram'
    ? ('shape' as const)
    : drawing.kind;
}

function addDrawingDraft(
  bindings: EditorControllerEventBindings,
  drawing: Exclude<DrawingObject, { kind: 'blur' }>,
  point: import('fabric').Point,
  pointerId: number | null
): void {
  const type = getDrawingObjectType(drawing);
  const object = createEditorDrawingFabricObject(drawing, bindings.nextLabelIndex(type));
  if (drawing.kind === 'pencil' || drawing.kind === 'marker') object.visible = false;
  bindings.prepareObject(object);
  bindings.startDrawSession(type, point, object, pointerId);
}

function startText(
  bindings: EditorControllerEventBindings,
  point: import('fabric').Point,
  pointerId: number | null
): void {
  const defaults = useEditorStore.getState().toolSettings.text;
  const source = bindings.getSource();
  if (!source) return;
  const maxWidth = Math.max(80, source.left + source.displayWidth - point.x);
  const width = clampDrawingTextWidth('', defaults.fontSize, 80, maxWidth);
  const drawing = {
    id: `drawing-${crypto.randomUUID()}`,
    kind: 'text',
    bounds: {
      x: point.x,
      y: point.y,
      width,
      height: resolveDrawingTextHeight('', defaults.fontSize, width),
    },
    text: '',
    ...defaults,
  } as const;
  const object = createEditorDrawingFabricObject(drawing, bindings.nextLabelIndex('text'));
  object.sniptaleDrawingTextAutoWidth = true;
  object.sniptaleDrawingTextMaxWidth = maxWidth;
  bindings.prepareObject(object);
  bindings.startDrawSession('text', point, object, pointerId);
}

function startBlur(
  bindings: EditorControllerEventBindings,
  point: import('fabric').Point,
  pointerId: number | null
): void {
  const source = bindings.getSource();
  if (!source) return;
  const drawing: Extract<DrawingObject, { kind: 'blur' }> = {
    id: `drawing-${crypto.randomUUID()}`,
    kind: 'blur',
    amount: useEditorStore.getState().toolSettings.blur.amount,
    bounds: { x: point.x, y: point.y, width: 1, height: 1 },
  };
  const labelIndex = bindings.nextLabelIndex('blur');
  const object = useEditorStore.getState().toolSettings.blur.clean
    ? createEditorDrawingSimplifyObject(createDrawingCleanup(drawing), labelIndex)
    : createEditorDrawingBlurObject({ drawing, labelIndex, source });
  bindings.prepareObject(object);
  bindings.startDrawSession('blur', point, object, pointerId);
}

function startDrawing(
  bindings: EditorControllerEventBindings,
  canvas: Canvas,
  event: { e: TPointerEvent; target?: FabricObject; transform?: Pick<Transform, 'target'> | null },
  preEventContinuityTool: EditorDrawingSelectionContinuityTool | null = null
): boolean {
  const tool = bindings.getActiveTool();
  if (tool === 'select') return false;
  if (event.transform && isEditorDrawingSelection(event.transform.target)) return false;
  if (tool === 'crop') return cropDown(bindings, canvas, tool, event);
  const point = canvas.getScenePoint(event.e);
  const pointerId = readEditorDrawingPointerId(event.e);
  if (tool === 'step') {
    handleStepMouseDown(bindings, point);
    bindings.commitHistory();
    bindings.syncRuntimeState();
    return false;
  }
  if (tool === 'frame-annotation') return false;
  if (preEventContinuityTool !== null && preEventContinuityTool !== tool) {
    clearEditorDrawingSelectionContinuity(canvas);
  }
  const activeSelectionType = getSingleSelectionType(
    canvas.getActiveObjects().filter(isUserObject)
  );
  const startedContinuity =
    isEditorDrawingSelectionContinuityTool(tool) &&
    (preEventContinuityTool === tool || activeSelectionType === tool);
  if (startedContinuity) {
    beginEditorDrawingSelectionContinuity(canvas, tool);
  }
  clearSelection(canvas, bindings);
  const abortContinuity = () => {
    if (startedContinuity && clearEditorDrawingSelectionContinuity(canvas)) {
      bindings.syncRuntimeState();
    }
  };
  if (tool === 'text') {
    startText(bindings, point, pointerId);
    if (!bindings.getDrawSession()) {
      abortContinuity();
      return false;
    }
    return true;
  }
  if (tool === 'simplify') {
    const drawing = {
      id: `drawing-${crypto.randomUUID()}`,
      kind: 'simplify',
      bounds: { x: point.x, y: point.y, width: 1, height: 1 },
      settings: useEditorStore.getState().toolSettings.simplify,
    } as const;
    const object = createEditorDrawingSimplifyObject(drawing, bindings.nextLabelIndex('simplify'));
    bindings.prepareObject(object);
    bindings.startDrawSession('simplify', point, object, pointerId);
    return true;
  }
  if (tool === 'blur') {
    startBlur(bindings, point, pointerId);
    if (!bindings.getDrawSession()) {
      abortContinuity();
      return false;
    }
    return true;
  }
  if (tool !== 'pencil' && tool !== 'marker' && tool !== 'shape' && tool !== 'arrow') {
    abortContinuity();
    return false;
  }
  const drawing = createDrawingObject(
    tool,
    point,
    event.e.timeStamp,
    useEditorStore.getState().toolSettings
  );
  if (!drawing || drawing.kind === 'blur') {
    abortContinuity();
    return false;
  }
  addDrawingDraft(bindings, drawing, point, pointerId);
  if (drawing.kind === 'arrow') {
    const session = bindings.getDrawSession();
    if (session) {
      bindings.setDrawSession({
        ...session,
        arrowDrawFromTip: useEditorStore.getState().toolSettings.arrow.drawFromTip,
      });
    }
  }
  return true;
}

function updateArrowHoverFromEvent(canvas: Canvas, event: TPointerEvent): void {
  updateEditorDrawingArrowHover(
    canvas,
    event.altKey || event.ctrlKey || event.shiftKey ? null : canvas.getScenePoint(event)
  );
}

type EditorDrawingEventHandlers = Pick<
  EditorControllerEventHandlers,
  | 'handlePathCreated'
  | 'handleMouseDownBefore'
  | 'handleMouseDown'
  | 'handleMouseMove'
  | 'handleMouseUp'
  | 'handlePointerDownBeforeFabric'
  | 'handlePointerCancel'
  | 'handleWindowPointerMove'
  | 'handleWindowPointerUp'
>;

export function createEditorDrawingEventHandlers(
  bindings: EditorControllerEventBindings
): EditorDrawingEventHandlers {
  let textTargetCandidate: {
    point: import('fabric').Point;
    target: FabricObject;
  } | null = null;
  let selectionModifierGesture: EditorSelectionModifierGesture | null = null;
  let lastHandledMoveEvent: TPointerEvent | null = null;
  let pendingContinuityTool: EditorDrawingSelectionContinuityTool | null = null;
  const clearPendingContinuity = (canvas: Canvas | null) => {
    if (pendingContinuityTool === null) return;
    pendingContinuityTool = null;
    if (canvas && !bindings.getDrawSession() && clearEditorDrawingSelectionContinuity(canvas)) {
      bindings.syncRuntimeState();
    }
  };
  const updateDraftOnce = (event: TPointerEvent) => {
    const session = bindings.getDrawSession();
    if (!session || !isEditorDrawingSessionPointer(session, event)) return false;
    if (
      (session.tool === 'pencil' || session.tool === 'marker') &&
      'buttons' in event &&
      (event.buttons & 1) === 0
    ) {
      // Chorded mouse input can release the primary button without a pointerup.
      lastHandledMoveEvent = null;
      releaseFreehandDrawWorkflowFromBindings(bindings);
      return true;
    }
    if (lastHandledMoveEvent === event) return true;
    lastHandledMoveEvent = event;
    updateEditorDrawingDraft(bindings, [event]);
    return true;
  };

  return {
    handlePathCreated: () => undefined,
    handleMouseDownBefore: (event) => {
      const canvas = bindings.getCanvas();
      if (!canvas) return;
      clearPendingContinuity(canvas);
      selectionModifierGesture = beginEditorSelectionModifierGesture({
        activeTool: bindings.getActiveTool(),
        canvas,
        event: event.e,
        ...(event.target ? { target: event.target } : {}),
      });
      const tool = bindings.getActiveTool();
      if (
        bindings.getSource() &&
        isPrimaryPointerEvent(event.e) &&
        isEditorDrawingSelectionContinuityTool(tool) &&
        !event.target?.__corner &&
        !(event.target && isEditorDrawingSelection(event.target)) &&
        !(tool === 'text' && isTextTarget(event.target))
      ) {
        const activeSelectionType = getSingleSelectionType(
          canvas.getActiveObjects().filter(isUserObject)
        );
        if (activeSelectionType === tool) {
          beginEditorDrawingSelectionContinuity(canvas, tool);
          pendingContinuityTool = tool;
        }
      }
    },
    handlePointerDownBeforeFabric: (event) => {
      if (event.button !== 0 || event.isPrimary === false) return;
      const canvas = bindings.getCanvas();
      clearPendingContinuity(canvas);
      lastHandledMoveEvent = null;
      textTargetCandidate = null;
      selectionModifierGesture = null;
      endEditorCanvasTransform(canvas, event);
      if (bindings.getDrawSession()) bindings.cancelTransientInteraction();
    },
    handleMouseDown: (event) => {
      lastHandledMoveEvent = null;
      const canvas = bindings.getCanvas();
      const preEventContinuityTool = pendingContinuityTool;
      pendingContinuityTool = null;
      const abortPreEventContinuity = () => {
        if (
          preEventContinuityTool !== null &&
          canvas &&
          clearEditorDrawingSelectionContinuity(canvas)
        ) {
          bindings.syncRuntimeState();
        }
      };
      if (canvas) {
        selectionModifierGesture = finishEditorSelectionModifierMouseDown(
          canvas,
          selectionModifierGesture
        );
      }
      if ('button' in event.e && event.e.button !== 0) {
        abortPreEventContinuity();
        return;
      }
      if (!canvas || !bindings.getSource()) {
        abortPreEventContinuity();
        return;
      }
      if (event.transform?.target.__corner) {
        abortPreEventContinuity();
        textTargetCandidate = null;
        return;
      }
      if (bindings.getActiveTool() === 'text' && isTextTarget(event.target)) {
        abortPreEventContinuity();
        const point = canvas.getScenePoint(event.e);
        canvas.setActiveObject(event.target, event.e);
        textTargetCandidate = { point, target: event.target };
        return;
      }
      textTargetCandidate = null;
      if (startDrawing(bindings, canvas, event, preEventContinuityTool)) {
        canvas.skipTargetFind = true;
        canvas.setCursor(canvas.defaultCursor);
      } else {
        abortPreEventContinuity();
      }
    },
    handleMouseMove: (event) => {
      const canvas = bindings.getCanvas();
      if (canvas) updateArrowHoverFromEvent(canvas, event.e);
      if (canvas && textTargetCandidate) {
        const point = canvas.getScenePoint(event.e);
        if (
          Math.hypot(point.x - textTargetCandidate.point.x, point.y - textTargetCandidate.point.y) >
          3
        ) {
          textTargetCandidate = null;
        }
      }
      updateDraftOnce(event.e);
    },
    handleMouseUp: (event) => {
      clearPendingContinuity(bindings.getCanvas());
      const drawSession = bindings.getDrawSession();
      if (drawSession) {
        if (event && !isEditorDrawingSessionPointer(drawSession, event.e)) return;
        lastHandledMoveEvent = null;
        textTargetCandidate = null;
        selectionModifierGesture = null;
        releaseFreehandDrawWorkflowFromBindings(bindings);
        return;
      }
      const canvas = bindings.getCanvas();
      if (canvas && finishEditorSelectionModifierGesture(canvas, selectionModifierGesture)) {
        selectionModifierGesture = null;
        bindings.syncRuntimeState();
        return;
      }
      selectionModifierGesture = null;
      if (canvas && textTargetCandidate) {
        activateTextTarget(canvas, textTargetCandidate.target, () => bindings.syncRuntimeState(), {
          selectAll: false,
        });
        textTargetCandidate = null;
        return;
      }
      releaseFreehandDrawWorkflowFromBindings(bindings);
    },
    handleWindowPointerMove: (event) => {
      const canvas = bindings.getCanvas();
      if (!canvas) return;
      if (!event.composedPath().includes(canvas.upperCanvasEl))
        updateEditorDrawingArrowHover(canvas, null);
      updateDraftOnce(event);
    },
    handleWindowPointerUp: (event) => {
      const drawSession = bindings.getDrawSession();
      if (!drawSession || !isEditorDrawingSessionPointer(drawSession, event)) return;
      lastHandledMoveEvent = null;
      releaseFreehandDrawWorkflowFromBindings(bindings);
    },
    handlePointerCancel: (event) => {
      if (event && 'isPrimary' in event && event.isPrimary === false) return;
      clearPendingContinuity(bindings.getCanvas());
      textTargetCandidate = null;
      selectionModifierGesture = null;
      lastHandledMoveEvent = null;
      const drawSession = bindings.getDrawSession();
      if (drawSession && !isEditorDrawingSessionPointer(drawSession, event)) return;
      const cancelled = endEditorCanvasTransform(bindings.getCanvas(), event);
      if (drawSession) bindings.cancelTransientInteraction();
      else if (cancelled) bindings.syncRuntimeState();
    },
  };
}
