import { EditorSelectionCanvas } from '../../document/canvas-surface/canvas-selection';
import { refreshBlurObjectsForSource } from '../../objects/annotation/blur/object';
import { clearLegacyBlurMetadata } from '../../drawing/object/blur';
import { readEditorDrawingObject } from '../../drawing/object/metadata';
import { syncSourceStateFromObject } from '../document/source';
import type { EditorControllerEventStateBindings } from './types';

type CanvasObject = import('fabric').FabricObject;

export function syncSourceState(
  bindings: EditorControllerEventStateBindings,
  object: CanvasObject
) {
  const source = bindings.getSource();
  bindings.setSource(syncSourceStateFromObject(source, object));
  if (object.sniptaleType === 'source-image') {
    const canvas = bindings.getCanvas();
    const refreshBlur = () => {
      refreshBlurObjectsForSource(canvas, bindings.getSource());
      // Runtime blur settings must stay out of the saved drawing, including after rollback.
      canvas?.getObjects().forEach((candidate) => {
        if (readEditorDrawingObject(candidate)?.kind === 'blur') {
          clearLegacyBlurMetadata(candidate);
        }
      });
    };
    if (source && object.sniptaleLayerMask && canvas instanceof EditorSelectionCanvas) {
      canvas.rememberMaskSource(object, () => {
        if (bindings.getCanvas() !== canvas || object.canvas !== canvas) return;
        const current = bindings.getSource();
        if (current?.id !== source.id || current.dataUrl !== source.dataUrl) return;
        bindings.setSource(source);
        refreshBlur();
      });
    }
    refreshBlur();
  }
}
