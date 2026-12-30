import { endEditorCanvasTransform } from './transform';
import { EditorCanvas } from '../../../document/canvas-surface/render-region';
import { cancelPendingEditorSimplify } from '../../../drawing/simplify-runtime';
import type { Canvas, Rect } from 'fabric';
import type { DrawSession } from '../../core/types';
import { cancelEditorDrawingArrowBend } from '../../../drawing/object/controls/arrow';
import { clearEditorDrawingSelectionContinuity } from '../../draw-workflow/selection-actions-continuity';
import { leaveMaskEdit } from '../../layer-actions/layer-mask-edit';
import { leaveCompoundEdit } from '../../layer-actions/compound-edit';

interface CancelEditorTransientInteractionOptions {
  canvas: Canvas | null;
  drawSession: DrawSession | null;
  cropGuide: Rect | null;
  activeTool: string;
  preserveActiveTool?: boolean;
  preserveSelection?: boolean;
  preservePendingSimplify?: boolean;
  clearCropSelection: () => void;
  switchToSelectTool: () => void;
  syncRuntimeState: () => void;
}

export function cancelEditorTransientInteraction(
  options: CancelEditorTransientInteractionOptions
): { changed: boolean; drawSession: DrawSession | null } {
  const {
    canvas,
    drawSession,
    cropGuide,
    activeTool,
    clearCropSelection,
    switchToSelectTool,
    syncRuntimeState,
  } = options;
  if (!canvas) {
    return { changed: false, drawSession };
  }

  // Pointer cleanup on focus loss must not cancel work submitted on pointerup.
  let changed = options.preservePendingSimplify ? false : cancelPendingEditorSimplify(canvas);
  let nextDrawSession = drawSession;

  if (canvas instanceof EditorCanvas && canvas.cancelSelectionMarquee()) {
    syncRuntimeState();
    return { changed: true, drawSession };
  }

  if (cancelEditorDrawingArrowBend(canvas)) {
    syncRuntimeState();
    return { changed: true, drawSession };
  }

  if (canvas._currentTransform) {
    endEditorCanvasTransform(canvas);
    canvas.requestRenderAll();
    syncRuntimeState();
    return { changed: true, drawSession };
  }

  if (!options.preserveSelection && (leaveMaskEdit(canvas) || leaveCompoundEdit(canvas))) {
    syncRuntimeState();
    return { changed: true, drawSession };
  }
  if (drawSession?.object || cropGuide) {
    if (drawSession?.object) {
      canvas.remove(drawSession.object);
      nextDrawSession = null;
    }
    if (cropGuide) clearCropSelection();
    clearEditorDrawingSelectionContinuity(canvas);
    changed = true;
  } else if (clearEditorDrawingSelectionContinuity(canvas)) {
    changed = true;
  } else if (
    !changed &&
    !options.preserveActiveTool &&
    canvas instanceof EditorCanvas &&
    canvas.exitSelectionGroup()
  ) {
    changed = true;
  } else if (!options.preserveSelection && canvas.getActiveObjects().length > 0) {
    canvas.discardActiveObject();
    changed = true;
  } else if (activeTool !== 'select' && !options.preserveActiveTool) {
    switchToSelectTool();
    changed = true;
  }

  if (changed) {
    canvas.requestRenderAll();
    syncRuntimeState();
  }

  return { changed, drawSession: nextDrawSession };
}
