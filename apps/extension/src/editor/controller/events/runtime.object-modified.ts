import { EditorSelectionCanvas } from '../../document/canvas-surface/canvas-selection';
import { ActiveSelection } from 'fabric';
import { synchronizeFrameAnnotationProxyTransform } from '../../frame-annotation/proxy';
import {
  getBlurSettings,
  isBlurObject,
  normalizeScaledBlurTarget,
  updateBlurObject,
} from '../../objects/annotation/blur/object';
import { normalizeScaledRichShapeObject } from '../../objects/rich-shape';
import { readEditorDrawingObject } from '../../drawing/object/metadata';
import { canonicalizeModifiedEditorDrawingSelection } from '../../drawing/object/canonicalize';
import { syncCropGuideInteraction } from './runtime.crop-guide';
import { syncSourceState } from './runtime.source-sync';
import { finishMaskGesture } from '../layer-actions/layer-mask-edit';
import { finishCompoundGesture } from '../layer-actions/compound-edit';
import type {
  EditorControllerEventCommandBindings,
  EditorControllerEventCropBindings,
  EditorControllerEventObjectBindings,
  EditorControllerEventStateBindings,
} from './types';

type CanvasObject = import('fabric').FabricObject;
type TransformOrigin = Pick<import('fabric').Transform, 'originX' | 'originY'>;

export function createObjectModifiedHandler(
  bindings: EditorControllerEventStateBindings &
    EditorControllerEventCropBindings &
    Pick<EditorControllerEventObjectBindings, 'ensureObjectReachable' | 'prepareObject'> &
    Pick<EditorControllerEventCommandBindings, 'commitHistory' | 'syncRuntimeState'>
) {
  return (event: { target?: CanvasObject; transform?: TransformOrigin }) => {
    if (event.target) {
      if (event.target.sniptaleType === 'compound-shape' && !event.target.sniptaleCompoundShape) {
        if (
          (finishMaskGesture(bindings.getCanvas(), event.target) ??
            finishCompoundGesture(bindings.getCanvas(), event.target)) &&
          !bindings.getHistoryMuted()
        )
          bindings.commitHistory();
        bindings.syncRuntimeState();
        return;
      }
      if (syncCropGuideInteraction(bindings, event.target)) {
        bindings.syncRuntimeState();
        return;
      }
      if (normalizeScaledRichShapeObject(event.target)) {
        event.target.setCoords();
      }
      const sharedDrawing = readEditorDrawingObject(event.target);
      if (
        isBlurObject(event.target) &&
        sharedDrawing?.kind !== 'blur' &&
        normalizeScaledBlurTarget(event.target)
      ) {
        updateBlurObject(event.target, { settings: getBlurSettings(event.target) });
      }
      const canvas = bindings.getCanvas();
      // Resolve the final position before pinning the mask and before replacing any peer.
      const members =
        event.target instanceof ActiveSelection ? event.target.getObjects() : [event.target];
      for (const member of members) {
        if (member.sniptaleLayerMask?.linked === false) bindings.ensureObjectReachable(member);
      }
      if (canvas instanceof EditorSelectionCanvas && !canvas.finishLayerMaskTransform(event.target))
        return;
      const canonical = canvas
        ? canonicalizeModifiedEditorDrawingSelection({
            canvas,
            object: event.target,
            prepareObject: bindings.prepareObject,
            source: bindings.getSource(),
          })
        : null;
      const modified = canonical ?? members;
      modified.forEach((object) => {
        if (object.sniptaleLayerMask?.linked !== false) bindings.ensureObjectReachable(object);
        synchronizeFrameAnnotationProxyTransform(object);
        syncSourceState(bindings, object);
      });
    }

    if (bindings.getHistoryMuted() > 0) {
      return;
    }
    bindings.commitHistory();
    bindings.syncRuntimeState();
  };
}
