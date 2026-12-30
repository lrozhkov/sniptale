import type { Canvas } from 'fabric';
import { isEditorImageBlendMode } from '../../../features/editor/document/image-composition';
import { normalizeEditorImageSettings } from '../../../features/editor/document/constants';
import { previewImageOpacity } from '../../raster-editing/preview';
import { getEditorRasterRuntime } from '../../raster-editing/runtime';
import { findRasterContentObject } from '../document/layers';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../history/transition-queue';
import type { EditorSceneStoreBridge } from '../public-actions/scene/helpers';
import { commitLayerMutation, type LayerMutationContext } from './mutation-shared';
import { isEditorRasterLayerType } from './rasterize/layer-type';

function validOpacity(value: number) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

/** Bind one inspector gesture to the object that was editable when it started. */
export function beginEditorImageComposition(
  context: LayerMutationContext,
  id: string,
  scene: Pick<EditorSceneStoreBridge, 'getFrame' | 'updateFrame'>,
  ownsCanvas: (canvas: Canvas) => boolean
) {
  const { canvas } = context;
  const image = findRasterContentObject(canvas, id);
  if (
    !canvas ||
    !image ||
    image.sniptaleRole === 'background' ||
    !isEditorRasterLayerType(image.sniptaleType)
  )
    return null;
  const runtime = getEditorRasterRuntime(canvas);
  if (hasPendingEditorDocumentTransition(canvas) || runtime?.getSnapshot().busy) return null;
  runtime?.clearPreparedPreview();
  const revision = getEditorDocumentTransitionRevision(canvas);
  const token = context.createLayerMutationToken();
  const { opacity, globalCompositeOperation } = image;
  const frame = scene.getFrame();
  const source = image.sniptaleType === 'source-image';
  let clear: (() => void) | undefined;
  let active = true;
  const current = () =>
    active &&
    ownsCanvas(canvas) &&
    !canvas.disposed &&
    context.isLayerMutationTokenCurrent(token) &&
    !hasPendingEditorDocumentTransition(canvas) &&
    getEditorDocumentTransitionRevision(canvas) === revision &&
    !runtime?.getSnapshot().busy &&
    image.sniptaleRole !== 'background' &&
    isEditorRasterLayerType(image.sniptaleType) &&
    (!source || scene.getFrame() === frame) &&
    image.opacity === opacity &&
    image.globalCompositeOperation === globalCompositeOperation &&
    findRasterContentObject(canvas, id) === image;
  const cancel = () => {
    active = false;
    clear?.();
    clear = undefined;
  };
  return {
    cancel,
    preview(value: number) {
      if (!current() || !validOpacity(value)) return cancel();
      clear?.();
      clear = previewImageOpacity(canvas, image, value, current);
    },
    commit(value: number | string) {
      const allowed = current();
      cancel();
      if (!allowed) return;
      if (typeof value === 'number') {
        if (!validOpacity(value) || value === opacity) return;
        image.sniptaleImageOpacity = value;
        image.set('opacity', value);
        if (source)
          scene.updateFrame({
            ...frame,
            sourceImage: { ...normalizeEditorImageSettings(frame.sourceImage), opacity: value },
          });
      } else {
        if (!isEditorImageBlendMode(value) || value === globalCompositeOperation) return;
        image.set('globalCompositeOperation', value);
      }
      image.set('dirty', true);
      commitLayerMutation(context, canvas);
      runtime?.refresh();
    },
  };
}
