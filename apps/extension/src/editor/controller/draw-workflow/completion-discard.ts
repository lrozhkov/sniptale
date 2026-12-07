import type { Canvas } from 'fabric';
import type { DrawSession } from '../core/types';
import type { DrawWorkflowState } from './completion-types';
import { clearEditorDrawingSelectionContinuity } from './selection-actions-continuity';

export function createDiscardDrawWorkflowState(
  canvas: Canvas,
  drawSession: DrawSession,
  syncRuntimeState: () => void
): DrawWorkflowState {
  if (drawSession.object) {
    canvas.remove(drawSession.object);
  }
  if (drawSession.tool === 'crop') canvas.skipTargetFind = false;
  clearEditorDrawingSelectionContinuity(canvas);
  syncRuntimeState();

  return {
    drawSession: null,
    cropGuide: null,
    cropSelection: null,
  };
}
