import type { Canvas, FabricObject } from 'fabric';

export type EditorDrawingSelectionContinuityTool =
  | 'pencil'
  | 'marker'
  | 'shape'
  | 'arrow'
  | 'blur'
  | 'simplify'
  | 'text';

type ContinuityEntry = {
  tool: EditorDrawingSelectionContinuityTool;
  object: FabricObject | null;
};

const entries = new WeakMap<Canvas, ContinuityEntry>();
const listenersByCanvas = new WeakMap<Canvas, Set<() => void>>();

function notify(canvas: Canvas): void {
  listenersByCanvas.get(canvas)?.forEach((listener) => listener());
}

export function isEditorDrawingSelectionContinuityTool(
  tool: string | null | undefined
): tool is EditorDrawingSelectionContinuityTool {
  switch (tool) {
    case 'pencil':
    case 'marker':
    case 'shape':
    case 'arrow':
    case 'blur':
    case 'simplify':
    case 'text':
      return true;
    case null:
    case undefined:
    default:
      return false;
  }
}

/** Retains the layer actions strip across same-tool creation while real selection stays empty. */
export function beginEditorDrawingSelectionContinuity(
  canvas: Canvas | null,
  tool: EditorDrawingSelectionContinuityTool
): void {
  if (!canvas) return;
  const current = entries.get(canvas);
  if (current?.tool === tool && current.object === null) return;
  entries.set(canvas, { tool, object: null });
  notify(canvas);
}

export function attachEditorDrawingSelectionContinuityObject(
  canvas: Canvas | null,
  tool: string,
  object: FabricObject
): void {
  if (!canvas) return;
  const current = entries.get(canvas);
  if (!current) return;
  if (current.tool !== tool) {
    entries.delete(canvas);
    notify(canvas);
    return;
  }
  current.object = object;
}

export function replaceEditorDrawingSelectionContinuityObject(
  canvas: Canvas | null,
  previous: FabricObject,
  next: FabricObject
): void {
  if (!canvas) return;
  const current = entries.get(canvas);
  if (current && current.object === previous) {
    current.object = next;
  }
}

export function clearEditorDrawingSelectionContinuity(canvas: Canvas | null): boolean {
  if (!canvas || !entries.has(canvas)) return false;
  entries.delete(canvas);
  notify(canvas);
  return true;
}

export function reconcileEditorDrawingSelectionContinuity(
  canvas: Canvas | null,
  hasRealSelection: boolean
): void {
  if (!canvas) return;
  const current = entries.get(canvas);
  if (!current) return;
  if (hasRealSelection) {
    entries.delete(canvas);
    notify(canvas);
    return;
  }
  const objects = canvas.getObjects?.();
  if (current.object !== null && objects && !objects.includes(current.object)) {
    entries.delete(canvas);
    notify(canvas);
  }
}

export function getEditorDrawingSelectionContinuityTool(
  canvas: Canvas | null
): EditorDrawingSelectionContinuityTool | null {
  if (!canvas) return null;
  return entries.get(canvas)?.tool ?? null;
}

export function subscribeEditorDrawingSelectionContinuity(
  canvas: Canvas | null,
  listener: () => void
): () => void {
  if (!canvas) return () => undefined;
  let listeners = listenersByCanvas.get(canvas);
  if (!listeners) {
    listeners = new Set();
    listenersByCanvas.set(canvas, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners?.delete(listener);
  };
}
