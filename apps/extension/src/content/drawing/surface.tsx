import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { RefObject } from 'react';
import {
  getDrawingSelectionBounds,
  hitTestDrawingDocument,
  removeDrawingArrowBendAtPoint,
  resolveDrawingResizeHandleCursor,
  resolveDrawingToolCursor,
  type DrawingObject,
  type DrawingPoint,
  type DrawingSessionSnapshot,
} from '../../features/drawing/public';
import type { ContentDrawingController } from './controller';
import { useDrawingSessionSnapshot } from './controller';
import { translate } from '../../platform/i18n';
import { drawDrawingFrame } from './frame';
import { useDrawingFrameRedraw } from './frame-redraw';
import { resolveDrawingVisualLayers } from './frame-renderables';
import { handleDrawingKeyDown, useDrawingEscapeOwnership } from './keyboard';
import {
  getDrawingViewportProjection,
  isDrawingMultiRotationHandle,
  isDrawingMultiSelectionBody,
  resolveDrawingResizeHandle,
  resolveDrawingRotationHandle,
  toDrawingScenePoint,
  type PointerDraft,
} from './interaction';
import { TEXT_DRAG_THRESHOLD, useDrawingPointerRuntime } from './pointer-runtime';
import { DrawingTextEditor, useDrawingTextEditor, type DrawingTextDraft } from './text-editor';
import { DrawingVisualLayers } from './surface-visual-layers';
import { DrawingSimplifyFeedback } from './simplify-layer';
import { DrawingMoveAlignmentGuides } from './move-alignment-guides';
import type { PageScrollRoot } from '../platform/page-scroll';
import { toggleContentHostClass } from '../platform/dom-host';
import { isTrustedKeyboardEvent } from '../platform/trusted-events';

export { getDrawingViewportProjection, toDrawingScenePoint } from './interaction';

type DrawingPointerRuntime = ReturnType<typeof useDrawingPointerRuntime>;
type DrawingTextEditorRuntime = ReturnType<typeof useDrawingTextEditor>;
type TextPointerGesture = { dragged: boolean; start: DrawingPoint } | null;

function consumeTextGestureClick(ref: React.MutableRefObject<TextPointerGesture>): boolean {
  const suppress = ref.current?.dragged === true;
  ref.current = null;
  return suppress;
}

const DRAWING_MODE_HOST_CLASS = 'sniptale-drawing-mode-active';
const NO_VISUAL_EFFECTS_SUBSCRIPTION = () => () => undefined;
const ZERO_VISUAL_EFFECTS_REVISION = () => 0;
function resolveDrawingCanvasCursor(active: boolean, snapshot: DrawingSessionSnapshot): string {
  if (!active) return 'default';
  return resolveDrawingToolCursor(snapshot.activeTool, snapshot.defaults.arrow.drawFromTip);
}

function stopDrawingHostEvent(event: React.SyntheticEvent<Element>): void {
  event.stopPropagation();
}

function blockDrawingHostEvent(event: React.SyntheticEvent<HTMLCanvasElement>): void {
  event.preventDefault();
  event.stopPropagation();
}

function removeSelectedDrawingArrowBend(
  args: {
    active: boolean;
    serviceUiSuppressed: boolean;
    controller: ContentDrawingController;
    pointer: DrawingPointerRuntime;
  },
  point: DrawingPoint
): boolean {
  if (!args.active || args.serviceUiSuppressed || args.pointer.draftRef.current) return false;
  const snapshot = args.controller.session.getSnapshot();
  if (
    snapshot.selectedObjectIds.length !== 1 ||
    (snapshot.activeTool !== 'select' && snapshot.activeTool !== 'arrow')
  )
    return false;
  const selected = snapshot.document.objects.find(
    (object) => object.id === snapshot.selectedObjectId
  );
  if (selected?.kind !== 'arrow') return false;
  const next = removeDrawingArrowBendAtPoint(selected, point);
  if (next === selected) return false;
  args.controller.session.replaceObject(next);
  args.pointer.hoverBendRef.current = null;
  args.pointer.hoverPointRef.current = null;
  args.pointer.changed();
  return true;
}

function handleDrawingCanvasClick(args: {
  controller: ContentDrawingController;
  editText: DrawingTextEditorRuntime['edit'];
  event: React.MouseEvent<HTMLCanvasElement>;
  hasTextDraft: boolean;
  root: ReturnType<ContentDrawingController['getScrollRoot']>;
  setTextDraft: (draft: DrawingTextDraft) => void;
  suppress: boolean;
}): void {
  blockDrawingHostEvent(args.event);
  if (
    args.suppress ||
    args.hasTextDraft ||
    args.controller.session.getSnapshot().activeTool !== 'text'
  )
    return;
  const point = toDrawingScenePoint(args.event, args.root);
  const object = hitTestDrawingDocument(
    args.controller.session.getSnapshot().document.objects,
    point
  );
  if (object?.kind === 'text') {
    args.controller.session.select(object.id);
    args.editText(object);
    return;
  }
  args.setTextDraft(createAutoWidthTextDraft(point, args.root));
}

function createAutoWidthTextDraft(point: DrawingPoint, root: PageScrollRoot): DrawingTextDraft {
  const projection = getDrawingViewportProjection(root);
  const rightEdge =
    root.kind === 'element' ? root.element.getBoundingClientRect().right : window.innerWidth;
  return {
    autoWidth: true,
    id: null,
    maxWidth: Math.max(80, rightEdge + projection.x - point.x - 8),
    point,
    value: '',
    width: 80,
  };
}

const DRAWING_SURFACE_EVENT_SHIELD = {
  onPointerDown: stopDrawingHostEvent,
  onPointerMove: stopDrawingHostEvent,
  onPointerUp: stopDrawingHostEvent,
  onPointerCancel: stopDrawingHostEvent,
  onMouseDown: stopDrawingHostEvent,
  onMouseUp: stopDrawingHostEvent,
  onClick: stopDrawingHostEvent,
  onAuxClick: stopDrawingHostEvent,
  onContextMenu: stopDrawingHostEvent,
  onDoubleClick: stopDrawingHostEvent,
};

function resolveDrawingCanvasHoverCursor(args: {
  active: boolean;
  serviceUiSuppressed?: boolean;
  point: DrawingPoint;
  pointer: DrawingPointerRuntime;
  snapshot: DrawingSessionSnapshot;
}): string {
  const baseCursor = resolveDrawingCanvasCursor(args.active, args.snapshot);
  if (!args.active || args.serviceUiSuppressed) return baseCursor;
  const draft = args.pointer.draftRef.current;
  if (draft?.kind === 'bend') return draft.target.insert ? 'grabbing' : 'none';
  if (draft?.kind === 'rotate' || draft?.kind === 'rotate-selection') return 'grabbing';
  if (draft?.kind === 'resize')
    return resolveDrawingResizeHandleCursor(draft.handle, draft.object, {
      original: draft.original,
      start: draft.start,
      point: args.point,
    });
  if (draft?.kind === 'move' || draft?.kind === 'move-selection') return 'move';
  if (draft?.kind === 'marquee') return baseCursor;
  const selected =
    args.snapshot.selectedObjectIds.length === 1
      ? args.snapshot.document.objects.find(
          (object) => object.id === args.snapshot.selectedObjectIds[0]
        )
      : null;
  const rotationHandle = selected ? resolveDrawingRotationHandle(selected, args.point) : null;
  if (rotationHandle) return 'grab';
  if (args.snapshot.selectedObjectIds.length > 1) {
    const bounds = getDrawingSelectionBounds(
      args.snapshot.document.objects.filter((object) =>
        args.snapshot.selectedObjectIds.includes(object.id)
      )
    );
    if (bounds && isDrawingMultiRotationHandle(bounds, args.point)) return 'grab';
    if (
      args.snapshot.activeTool === 'select' &&
      isDrawingMultiSelectionBody(
        args.snapshot.document.objects.filter((object) =>
          args.snapshot.selectedObjectIds.includes(object.id)
        ),
        args.point
      )
    )
      return 'move';
  }
  const handle = selected ? resolveDrawingResizeHandle(selected, args.point) : null;
  if (handle && selected) return resolveDrawingResizeHandleCursor(handle, selected);
  if (args.pointer.hoverBendRef.current) return 'grab';
  if (
    args.snapshot.activeTool === 'select' &&
    args.snapshot.selectedObjectIds.includes(
      hitTestDrawingDocument(args.snapshot.document.objects, args.point)?.id ?? ''
    )
  )
    return 'move';
  return baseCursor;
}

function isNonTextSelectionDrag(draft: PointerDraft | null): boolean {
  if (!draft) return false;
  if (draft.kind === 'move-selection' || draft.kind === 'rotate-selection')
    return draft.originals.every((object) => object.kind !== 'text');
  return (draft.kind === 'move' || draft.kind === 'rotate') && draft.original.kind !== 'text';
}

function createDrawingPointerHandlers(args: {
  active: boolean;
  controller: ContentDrawingController;
  serviceUiSuppressed?: boolean;
  pointer: DrawingPointerRuntime;
  root: PageScrollRoot;
  selectionDragHiddenRef: React.MutableRefObject<boolean>;
  setSelectionDragHidden: (hidden: boolean) => void;
  snapshot: DrawingSessionSnapshot;
  suppressNextMouseDownFocusRef: React.MutableRefObject<boolean>;
  textGestureRef: React.MutableRefObject<TextPointerGesture>;
  textEditor: DrawingTextEditorRuntime;
}) {
  const {
    active,
    pointer,
    root,
    selectionDragHiddenRef,
    setSelectionDragHidden,
    snapshot,
    suppressNextMouseDownFocusRef,
    textEditor,
    textGestureRef,
  } = args;
  const updateSelectionCursor = (event: React.PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.style.cursor = selectionDragHiddenRef.current
      ? 'none'
      : resolveDrawingCanvasHoverCursor({
          active,
          serviceUiSuppressed: args.serviceUiSuppressed ?? false,
          point: toDrawingScenePoint(event, root),
          pointer,
          snapshot,
        });
  };
  return {
    onPointerDown: (event: React.PointerEvent<HTMLCanvasElement>) => {
      event.stopPropagation();
      suppressNextMouseDownFocusRef.current = false;
      if (textEditor.draft) {
        textGestureRef.current = {
          dragged: true,
          start: toDrawingScenePoint(event, root),
        };
        textEditor.commit();
        return;
      }
      const startedNewText = pointer.onPointerDown(event);
      if (startedNewText) {
        suppressNextMouseDownFocusRef.current = true;
      }
      const draft = pointer.draftRef.current;
      setSelectionDragHidden(false);
      textGestureRef.current =
        draft?.kind === 'rotate' || draft?.kind === 'rotate-selection' || draft?.kind === 'bend'
          ? { dragged: true, start: toDrawingScenePoint(event, root) }
          : (draft?.kind === 'marquee' && snapshot.activeTool === 'text') ||
              ((draft?.kind === 'move' || draft?.kind === 'resize') &&
                draft.original.kind === 'text')
            ? { dragged: false, start: toDrawingScenePoint(event, root) }
            : null;
      updateSelectionCursor(event);
    },
    onPointerMove: (event: React.PointerEvent<HTMLCanvasElement>) => {
      event.stopPropagation();
      const gesture = textGestureRef.current;
      if (gesture && !gesture.dragged) {
        const point = toDrawingScenePoint(event, root);
        gesture.dragged =
          Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) >= TEXT_DRAG_THRESHOLD;
      }
      pointer.onPointerMove(event);
      const draft = pointer.draftRef.current;
      if (draft && isNonTextSelectionDrag(draft)) {
        const point = toDrawingScenePoint(event, root);
        if (Math.hypot(point.x - draft.start.x, point.y - draft.start.y) >= TEXT_DRAG_THRESHOLD)
          setSelectionDragHidden(true);
      }
      updateSelectionCursor(event);
    },
    onPointerUp: (event: React.PointerEvent<HTMLCanvasElement>) => {
      event.stopPropagation();
      suppressNextMouseDownFocusRef.current = false;
      pointer.finishPointer(event);
      setSelectionDragHidden(false);
      event.currentTarget.style.cursor = resolveDrawingCanvasHoverCursor({
        active,
        serviceUiSuppressed: args.serviceUiSuppressed ?? false,
        point: toDrawingScenePoint(event, root),
        pointer,
        snapshot: args.controller.session.getSnapshot(),
      });
    },
    onPointerCancel: (event: React.PointerEvent<HTMLCanvasElement>) => {
      event.stopPropagation();
      suppressNextMouseDownFocusRef.current = false;
      textGestureRef.current = null;
      pointer.cancelPointer(event);
      setSelectionDragHidden(false);
      event.currentTarget.style.cursor = resolveDrawingCanvasCursor(active, snapshot);
    },
  };
}

function useSelectionDragVisibility(
  active: boolean,
  controller: ContentDrawingController,
  canvasRef: RefObject<HTMLCanvasElement | null>
) {
  const selectionDragHiddenRef = useRef(false);
  const [selectionDragHidden, setSelectionDragHiddenState] = useState(false);
  const setSelectionDragHidden = (hidden: boolean) => {
    selectionDragHiddenRef.current = hidden;
    setSelectionDragHiddenState(hidden);
  };
  useEffect(() => {
    const restore = () => {
      if (!selectionDragHiddenRef.current) return;
      selectionDragHiddenRef.current = false;
      setSelectionDragHiddenState(false);
      const canvas = canvasRef.current;
      if (canvas)
        canvas.style.cursor = resolveDrawingCanvasCursor(active, controller.session.getSnapshot());
    };
    window.addEventListener('pointerup', restore);
    window.addEventListener('pointercancel', restore);
    window.addEventListener('blur', restore);
    const canvas = canvasRef.current;
    canvas?.addEventListener('lostpointercapture', restore);
    if (!active) restore();
    return () => {
      window.removeEventListener('pointerup', restore);
      window.removeEventListener('pointercancel', restore);
      window.removeEventListener('blur', restore);
      canvas?.removeEventListener('lostpointercapture', restore);
    };
  }, [active, canvasRef, controller]);
  return { selectionDragHidden, selectionDragHiddenRef, setSelectionDragHidden };
}

function DrawingCanvasLayer(props: {
  active: boolean;
  serviceUiSuppressed: boolean;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  chromeCanvasRef: RefObject<HTMLCanvasElement | null>;
  controller: ContentDrawingController;
  onExit?: () => void;
  pointer: DrawingPointerRuntime;
  pendingGeometry: boolean;
  root: PageScrollRoot;
  snapshot: DrawingSessionSnapshot;
  textEditor: DrawingTextEditorRuntime;
}) {
  const textGestureRef = useRef<TextPointerGesture>(null);
  const suppressNextMouseDownFocusRef = useRef(false);
  const { selectionDragHidden, selectionDragHiddenRef, setSelectionDragHidden } =
    useSelectionDragVisibility(props.active, props.controller, props.canvasRef);
  const pointerHandlers = createDrawingPointerHandlers({
    active: props.active,
    controller: props.controller,
    serviceUiSuppressed: props.serviceUiSuppressed,
    pointer: props.pointer,
    root: props.root,
    selectionDragHiddenRef,
    setSelectionDragHidden,
    snapshot: props.snapshot,
    suppressNextMouseDownFocusRef,
    textGestureRef,
    textEditor: props.textEditor,
  });
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  return (
    <>
      <canvas
        ref={props.canvasRef}
        className="sniptale-drawing-canvas"
        tabIndex={props.active ? 0 : -1}
        aria-label={translate('content.toolbar.drawingCanvas')}
        style={{
          position: 'fixed',
          inset: 0,
          touchAction: props.active ? 'none' : 'auto',
          pointerEvents: props.active ? 'auto' : 'none',
          cursor: resolveDrawingCanvasCursor(props.active, props.snapshot),
          zIndex: 0,
        }}
        {...pointerHandlers}
        onMouseDown={(event) => {
          event.stopPropagation();
          if (suppressNextMouseDownFocusRef.current) {
            suppressNextMouseDownFocusRef.current = false;
            event.preventDefault();
          }
        }}
        onMouseUp={stopDrawingHostEvent}
        onPointerLeave={() => {
          props.pointer.hoverBendRef.current = null;
          props.pointer.hoverPointRef.current = null;
          props.pointer.changed();
        }}
        onLostPointerCapture={props.pointer.cancelLostPointer}
        onClick={(event) =>
          handleDrawingCanvasClick({
            controller: props.controller,
            editText: props.textEditor.edit,
            event,
            hasTextDraft: Boolean(props.textEditor.draft),
            root: props.root,
            setTextDraft: props.textEditor.setDraft,
            suppress: consumeTextGestureClick(textGestureRef),
          })
        }
        onAuxClick={blockDrawingHostEvent}
        onContextMenu={blockDrawingHostEvent}
        onDoubleClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const point = toDrawingScenePoint(event, props.root);
          if (removeSelectedDrawingArrowBend(props, point)) {
            event.currentTarget.style.cursor = resolveDrawingCanvasCursor(
              props.active,
              props.controller.session.getSnapshot()
            );
            return;
          }
          const object = hitTestDrawingDocument(props.snapshot.document.objects, point);
          if (object?.kind === 'text') {
            props.controller.session.select(object.id);
            props.textEditor.edit(object);
          }
        }}
        onWheel={(event) => {
          const scrollRoot = props.controller.getScrollRoot();
          if (scrollRoot.kind === 'element' && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            scrollRoot.element.scrollBy({
              left: event.deltaX,
              top: event.deltaY,
              behavior: 'instant',
            });
          }
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (!isTrustedKeyboardEvent(event.nativeEvent)) return;
          handleDrawingKeyDown({
            event,
            hasDraft: Boolean(props.pointer.draftRef.current || props.textEditor.draft),
            onCancelDraft: props.pointer.cancelDraft,
            onEditText: props.textEditor.edit,
            ...(props.onExit === undefined ? {} : { onExit: props.onExit }),
            ...(props.controller.simplify ? { simplify: props.controller.simplify } : {}),
            session: props.controller.session,
            snapshot: props.snapshot,
          });
        }}
      />
      <canvas
        ref={props.chromeCanvasRef}
        data-ui="content.drawing.selection-chrome"
        hidden={props.serviceUiSuppressed}
        aria-hidden="true"
        style={{
          position: 'fixed',
          inset: 0,
          pointerEvents: 'none',
          opacity: selectionDragHidden || props.pendingGeometry ? 0 : 1,
          zIndex: 'var(--sniptale-drawing-chrome-layer)',
          transition: reducedMotion
            ? 'none'
            : `opacity ${selectionDragHidden ? 150 : 50}ms ease-out`,
        }}
      />
    </>
  );
}

function resolvePendingFrameObjects(
  objects: readonly DrawingObject[],
  pendingObjects: readonly DrawingObject[]
): { frameObjects: DrawingObject[]; pendingGeometry: boolean } {
  const pending = new Map(pendingObjects.map((object) => [object.id, object]));
  let pendingGeometry = false;
  const frameObjects = objects.map((object) => {
    const candidate = pending.get(object.id);
    if (
      object.kind !== 'simplify' ||
      candidate?.kind !== 'simplify' ||
      (!candidate.settings.automatic && candidate.settings.manualKind !== 'text')
    )
      return object;
    const changed =
      candidate.bounds.x !== object.bounds.x ||
      candidate.bounds.y !== object.bounds.y ||
      candidate.bounds.width !== object.bounds.width ||
      candidate.bounds.height !== object.bounds.height ||
      (candidate.rotation ?? 0) !== (object.rotation ?? 0);
    if (!changed) return object;
    pendingGeometry = true;
    const { result, ...preview } = candidate;
    void result;
    return preview;
  });
  const existingIds = new Set(objects.map((object) => object.id));
  for (const object of pendingObjects) {
    if (object.kind !== 'simplify' || existingIds.has(object.id)) continue;
    const { result, ...preview } = object;
    void result;
    frameObjects.push(preview);
  }
  return { frameObjects, pendingGeometry };
}

export function DrawingSurface(props: {
  active: boolean;
  alignMovesToPage?: boolean;
  chromeHidden: boolean;
  controller: ContentDrawingController;
  escapeImmediately?: boolean;
  onExit?: () => void;
  showSelectionChrome?: boolean;
  serviceUiSuppressed?: boolean;
  visualEffects?: {
    getOpacity(objectId: string): number;
    getRevision(): number;
    subscribe(listener: () => void): () => void;
  };
}) {
  const { active, chromeHidden, controller } = props;
  const serviceUiSuppressed = props.serviceUiSuppressed ?? false;
  const getObjectOpacity = props.visualEffects?.getOpacity;
  const snapshot = useDrawingSessionSnapshot(controller.session);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const chromeCanvasRef = useRef<HTMLCanvasElement>(null);
  const [viewportRevision, setViewportRevision] = useState(0);
  const visualRevision = useSyncExternalStore(
    props.visualEffects?.subscribe ?? NO_VISUAL_EFFECTS_SUBSCRIPTION,
    props.visualEffects?.getRevision ?? ZERO_VISUAL_EFFECTS_REVISION,
    ZERO_VISUAL_EFFECTS_REVISION
  );
  useSyncExternalStore(
    controller.simplify?.subscribe ?? NO_VISUAL_EFFECTS_SUBSCRIPTION,
    controller.simplify?.getRevision ?? ZERO_VISUAL_EFFECTS_REVISION,
    ZERO_VISUAL_EFFECTS_REVISION
  );
  const textEditor = useDrawingTextEditor(controller);
  const {
    cancel: cancelText,
    draft: textDraft,
    finalize: finalizeText,
    setDraft: setTextDraft,
  } = textEditor;
  const root = controller.getScrollRoot();
  const pointer = useDrawingPointerRuntime({
    active,
    alignMoves: props.alignMovesToPage ?? false,
    controlsEnabled: !serviceUiSuppressed,
    ...(getObjectOpacity ? { getObjectOpacity } : {}),
    controller,
    root,
    onCancelText: cancelText,
    onText: (draft) => setTextDraft(createAutoWidthTextDraft(draft.point, root)),
  });
  useDrawingEscapeOwnership({
    active,
    cancelDraft: pointer.cancelDraft,
    cancelText: textEditor.cancel,
    editText: textEditor.edit,
    hasTextDraft: Boolean(textEditor.draft),
    exitImmediately: props.escapeImmediately ?? false,
    ...(props.onExit === undefined ? {} : { onExit: props.onExit }),
    ...(controller.simplify ? { simplify: controller.simplify } : {}),
    pointerDraftRef: pointer.draftRef,
    session: controller.session,
  });
  const { draftRevision, finalizeDraft } = pointer;
  const { frameObjects, pendingGeometry } = resolvePendingFrameObjects(
    snapshot.document.objects.filter((object) => object.id !== textDraft?.id),
    controller.simplify?.getPendingObjects() ?? []
  );
  const editingTextObject = textDraft?.id
    ? snapshot.document.objects.find(
        (object) => object.id === textDraft.id && object.kind === 'text'
      )
    : null;

  useEffect(() => {
    toggleContentHostClass(DRAWING_MODE_HOST_CLASS, active);
    return () => toggleContentHostClass(DRAWING_MODE_HOST_CLASS, false);
  }, [active]);

  useDrawingFrameRedraw({
    active,
    canvasRef,
    chromeCanvasRef,
    chromeHidden: chromeHidden || pendingGeometry || serviceUiSuppressed,
    controller,
    draftRef: pointer.visualDraftRef,
    draftRevision,
    hoverBendRef: pointer.hoverBendRef,
    hoverPointRef: pointer.hoverPointRef,
    objects: frameObjects,
    selectedIds: snapshot.selectedObjectIds,
    showSelectionChrome: props.showSelectionChrome ?? true,
    setViewportRevision,
    visualRevision,
    ...(getObjectOpacity ? { getObjectOpacity } : {}),
  });

  const finalizeInteraction = useCallback(() => {
    finalizeDraft();
    finalizeText();
    const canvas = canvasRef.current;
    if (canvas) {
      const finalSnapshot = controller.session.getSnapshot();
      const layers = resolveDrawingVisualLayers(finalSnapshot.document.objects, null);
      const initial = layers[0];
      drawDrawingFrame({
        canvas,
        objects: initial?.kind === 'ink' ? initial.objects : [],
        draft: null,
        selectedIds: [],
        root: controller.getScrollRoot(),
        showChrome: false,
        suppressText: true,
        pixelBudget: 16_777_216 / layers.filter((layer) => layer.kind === 'ink').length,
        ...(getObjectOpacity ? { getObjectOpacity } : {}),
      });
      const chromeCanvas = chromeCanvasRef.current;
      if (chromeCanvas)
        drawDrawingFrame({
          canvas: chromeCanvas,
          objects: finalSnapshot.document.objects,
          draft: null,
          selectedIds: [],
          root: controller.getScrollRoot(),
          showChrome: false,
          renderObjects: false,
        });
    }
  }, [canvasRef, chromeCanvasRef, controller, finalizeDraft, finalizeText, getObjectOpacity]);
  useDrawingInteractionLifecycle({ active, controller, finalizeInteraction });

  const projection = getDrawingViewportProjection(root);
  void viewportRevision;
  return (
    <DrawingSurfaceContent
      active={active}
      canvasRef={canvasRef}
      chromeCanvasRef={chromeCanvasRef}
      controller={controller}
      editingTextObject={editingTextObject}
      frameObjects={frameObjects}
      pendingGeometry={pendingGeometry}
      alignmentVisible={active && !chromeHidden && !serviceUiSuppressed}
      serviceUiSuppressed={serviceUiSuppressed}
      pointer={pointer}
      projection={projection}
      root={root}
      snapshot={snapshot}
      textDraft={textDraft}
      textEditor={textEditor}
      viewportRevision={viewportRevision}
      {...(props.onExit === undefined ? {} : { onExit: props.onExit })}
      {...(getObjectOpacity ? { getObjectOpacity } : {})}
    />
  );
}

function DrawingSurfaceContent(props: {
  active: boolean;
  alignmentVisible: boolean;
  serviceUiSuppressed: boolean;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  chromeCanvasRef: RefObject<HTMLCanvasElement | null>;
  controller: ContentDrawingController;
  editingTextObject: DrawingObject | null | undefined;
  frameObjects: readonly DrawingObject[];
  pendingGeometry: boolean;
  getObjectOpacity?: (objectId: string) => number;
  onExit?: () => void;
  pointer: DrawingPointerRuntime;
  projection: DrawingPoint;
  root: PageScrollRoot;
  snapshot: DrawingSessionSnapshot;
  textDraft: DrawingTextDraft | null;
  textEditor: DrawingTextEditorRuntime;
  viewportRevision: number;
}) {
  const layers = resolveDrawingVisualLayers(
    props.frameObjects,
    props.pointer.visualDraftRef.current
  );
  return (
    <div
      aria-hidden={!props.active}
      data-ui="content.drawing.surface"
      data-service-ui-suppressed={props.serviceUiSuppressed ? 'true' : undefined}
      style={{
        position: 'fixed',
        inset: 0,
        pointerEvents: props.active ? 'auto' : 'none',
        ...{
          '--sniptale-drawing-chrome-layer': layers.length,
          '--sniptale-drawing-editor-layer': layers.length + 1,
        },
      }}
      {...DRAWING_SURFACE_EVENT_SHIELD}
    >
      {props.serviceUiSuppressed ? (
        <style>
          {
            '[data-service-ui-suppressed="true"] [data-simplify-pending="true"] { border: 0 !important; }'
          }
        </style>
      ) : null}
      <DrawingVisualLayers
        layers={layers}
        projection={props.projection}
        root={props.root}
        {...(props.controller.getObjectAnchor
          ? { getObjectAnchor: props.controller.getObjectAnchor }
          : {})}
        {...(props.getObjectOpacity ? { getObjectOpacity: props.getObjectOpacity } : {})}
      />
      <DrawingSimplifyFeedback
        controller={props.controller}
        projection={props.projection}
        suppressed={props.serviceUiSuppressed}
      />
      <DrawingCanvasLayer
        active={props.active}
        serviceUiSuppressed={props.serviceUiSuppressed}
        canvasRef={props.canvasRef}
        chromeCanvasRef={props.chromeCanvasRef}
        controller={props.controller}
        pointer={props.pointer}
        pendingGeometry={props.pendingGeometry}
        root={props.root}
        snapshot={props.snapshot}
        textEditor={props.textEditor}
        {...(props.onExit === undefined ? {} : { onExit: props.onExit })}
      />
      {props.alignmentVisible ? (
        <DrawingMoveAlignmentGuides
          feedback={props.pointer.alignmentFeedbackRef.current}
          projection={props.projection}
          layer={Math.max(0, layers.length - 1)}
        />
      ) : null}
      {props.active && props.textDraft ? (
        <DrawingTextEditor
          serviceUiSuppressed={props.serviceUiSuppressed}
          draft={props.textDraft}
          layoutRevision={props.viewportRevision}
          projection={props.projection}
          style={
            props.editingTextObject?.kind === 'text'
              ? {
                  backgroundColor: props.editingTextObject.backgroundColor,
                  color: props.editingTextObject.color,
                  fontFamily: props.editingTextObject.fontFamily ?? 'sans',
                  fontSize: props.editingTextObject.fontSize,
                }
              : props.snapshot.defaults.text
          }
          onCancel={props.textEditor.cancel}
          onChange={props.textEditor.setDraft}
          onCommit={props.textEditor.commit}
        />
      ) : null}
      {props.active && props.snapshot.activeTool === 'select' ? (
        <DrawingObjectList
          objects={props.snapshot.document.objects}
          onSelect={(id) => props.controller.session.select(id)}
        />
      ) : null}
    </div>
  );
}

function useDrawingInteractionLifecycle(args: {
  active: boolean;
  controller: ContentDrawingController;
  finalizeInteraction: () => void;
}) {
  const { active, controller, finalizeInteraction } = args;
  useEffect(() => {
    controller.registerInteractionFinalizer(finalizeInteraction);
    return () => controller.registerInteractionFinalizer(null);
  }, [controller, finalizeInteraction]);
  useEffect(() => {
    if (!active) finalizeInteraction();
  }, [active, finalizeInteraction]);
}

function DrawingObjectList(props: {
  objects: readonly DrawingObject[];
  onSelect: (id: string) => void;
}) {
  return (
    <div
      aria-label={translate('content.toolbar.drawingObjects')}
      style={{ position: 'fixed', left: -10000, top: 0, width: 1, height: 1, overflow: 'hidden' }}
    >
      {props.objects.map((object, index) => (
        <button
          key={object.id}
          type="button"
          aria-label={`${translate('content.toolbar.drawingObject')} ${index + 1}`}
          onFocus={() => props.onSelect(object.id)}
          onClick={() => props.onSelect(object.id)}
        />
      ))}
    </div>
  );
}
