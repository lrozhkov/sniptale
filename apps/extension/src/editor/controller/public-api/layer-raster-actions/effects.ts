import { isListFilter } from '../../layer-effects/registry';
import { canCommitLayerChange, type LayerChangeController } from '../../layer-actions/compound';
import { applyMaskToSource, type ApplyLayerMask } from '../../layer-effects/apply-layer-mask';
import { setImageMask } from '../../../document/canvas-surface/layer-mask-transform';
import { util } from 'fabric';
import { RasterComputeError, rasterComputeFailure } from '../../../raster-editing/compute';
import { getEditorRasterRuntime } from '../../../raster-editing/runtime';
import { createEditorRasterMetadata } from '../../../raster-editing/image-state';
import { assertRasterSize } from '../../../raster-editing/contracts';
import { readFileAsDataUrl } from '../../../document/file-actions/file-reader';
import { isSourceObject } from '../../../document/model';
import { invalidateImagePlane } from '../../../objects/image-frame';
import { syncSourceStateFromObject } from '../../document/source';
import { EDITOR_RASTER_BINARY_FIELDS } from '../../../../features/editor/document/raster-state';
import { IMAGE_EDITOR_HISTORY_LIMITS } from '../../../../features/editor-history/policy';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../../history/transition-queue';
import { getRasterEffectSourceSize } from '../../layer-effects/shared-source-filter';
import { applyEditorRasterEffects, isEditorRasterObject } from '../../layer-effects/raster-effects';
import { commitLayerMutation, getRasterEffectObject } from '../../layer-effects/mutation-shared';
import type {
  EditorRasterEffect,
  EditorRasterEffectId,
} from '../../../../features/editor/document/effects';
import {
  applyEditorLayerRasterEffect,
  previewEditorLayerRasterEffect,
  removeEditorLayerRasterEffect,
  resetEditorLayerRasterEffectPreview,
  updateEditorLayerRasterEffect,
} from '../../layer-effects/raster-mutations/effects';
import {
  createControllerLayerCorrectionContext,
  createControllerLayerMutationContext,
  type LayerRasterMutationContextController,
} from './context';

/** Make the accepted full-size projection the new source, preserving pose and crop. */
export async function bakeEditorControllerLayerEffects(
  controller: LayerRasterMutationContextController &
    Partial<Pick<LayerChangeController, 'history'>>,
  id: string,
  applyMask?: ApplyLayerMask
): Promise<void> {
  const context = createControllerLayerMutationContext(controller);
  const { canvas } = context;
  const image = getRasterEffectObject(canvas, id);
  const runtime = getEditorRasterRuntime(canvas);
  if (!canvas || !isEditorRasterObject(image) || image.sniptaleRole === 'background')
    throw new RasterComputeError('cancelled');
  if (hasPendingEditorDocumentTransition(canvas) || runtime?.getSnapshot().busy)
    throw new RasterComputeError('cancelled');
  const effects = image.sniptaleEffects;
  const mask = image.sniptaleLayerMask;
  const filterMask = image.sniptaleFilterMask;
  const bakeFilterMask =
    !applyMask && filterMask && effects?.some((effect) => effect.enabled && isListFilter(effect));
  // Baking only corrections must not discard a temporarily disabled filter stack.
  const remaining = applyMask
    ? (effects ?? [])
    : filterMask && !bakeFilterMask
      ? (effects?.filter(isListFilter) ?? [])
      : [];
  const placement = image.calcTransformMatrix().slice();
  const active = canvas.getActiveObject();
  if (!applyMask && !effects?.some((effect) => effect.enabled)) return;
  runtime?.clearPreparedPreview();
  const revision = getEditorDocumentTransitionRevision(canvas);
  const token = context.createLayerMutationToken();
  const original = image._originalElement;
  const accepted = image.getElement();
  const { width, height } = getRasterEffectSourceSize(image);
  assertRasterSize({ width, height });
  const crop = { x: image.cropX, y: image.cropY, width: image.width, height: image.height };
  const output = util.createCanvasElement();
  output.width = width;
  output.height = height;
  const draw = output.getContext('2d');
  if (!draw) throw new RasterComputeError('compute-failed');
  let blob: Blob | null;
  try {
    draw.drawImage(accepted, 0, 0, width, height);
    if (applyMask) applyMaskToSource(image, draw, applyMask.mask);
    blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
  } finally {
    output.width = 0;
  }
  if (!blob) throw new RasterComputeError('compute-failed');
  const data = await readFileAsDataUrl(new File([blob], 'baked.png', { type: blob.type }));
  const metadata = createEditorRasterMetadata(data, width, height, crop);
  const baked = await util.loadImage(data);
  if (
    controller.canvas !== canvas ||
    !context.isLayerMutationTokenCurrent(token) ||
    hasPendingEditorDocumentTransition(canvas) ||
    getEditorDocumentTransitionRevision(canvas) !== revision ||
    runtime?.getSnapshot().busy ||
    getRasterEffectObject(canvas, id) !== image ||
    image.sniptaleEffects !== effects ||
    image.sniptaleLayerMask !== mask ||
    image.sniptaleFilterMask !== filterMask ||
    (applyMask &&
      (canvas._currentTransform ||
        canvas.getActiveObject() !== active ||
        !image.calcTransformMatrix().every((n, i) => n === placement[i]))) ||
    image._originalElement !== original ||
    image.getElement() !== accepted ||
    image.cropX !== crop.x ||
    image.cropY !== crop.y ||
    image.width !== crop.width ||
    image.height !== crop.height
  ) {
    throw new RasterComputeError('cancelled');
  }
  const displaced = new Set([
    image.getSrc(),
    ...EDITOR_RASTER_BINARY_FIELDS.map((field) => image[field]),
    isSourceObject(image) ? controller.source?.dataUrl : undefined,
  ]);
  displaced.delete(data);
  let displacedBytes = 0;
  for (const resource of displaced) displacedBytes += resource?.length ?? 0;
  // Raster resources are base64 data URLs. These displaced tokens must fit the Undo asset budget.
  if (displacedBytes > IMAGE_EDITOR_HISTORY_LIMITS.maxAssetBytes)
    throw new RasterComputeError('resource-limit');
  if (filterMask && !applyMask) {
    const history = controller.history;
    if (
      !history ||
      !canCommitLayerChange(
        { canvas, history },
        [image],
        (item) => {
          for (const field of EDITOR_RASTER_BINARY_FIELDS) delete item[field];
          delete item['sniptaleRasterTiles'];
          if (bakeFilterMask) delete item['sniptaleFilterMask'];
          return [{ ...item, ...metadata, src: data, sniptaleEffects: remaining, filters: [] }];
        },
        isSourceObject(image) ? data : undefined
      )
    )
      throw new RasterComputeError('resource-limit');
    if (bakeFilterMask) delete image.sniptaleFilterMask;
  }
  if (applyMask) {
    if (!applyMask.admit(image, metadata, data)) throw new RasterComputeError('resource-limit');
    setImageMask(image, null);
    canvas.setActiveObject(image);
  }
  invalidateImagePlane(image);
  image.filters = [];
  image.setElement(baked, { width: crop.width, height: crop.height });
  applyEditorRasterEffects(image, remaining);
  for (const field of EDITOR_RASTER_BINARY_FIELDS) Reflect.deleteProperty(image, field);
  delete image.sniptaleRasterTiles;
  Object.assign(image, metadata);
  if (isSourceObject(image)) {
    const source = syncSourceStateFromObject(controller.source, image);
    if (source)
      context.setSource({
        ...source,
        dataUrl: data,
        intrinsicWidth: width,
        intrinsicHeight: height,
      });
  }
  commitLayerMutation(context, canvas);
  runtime?.refresh();
}

export async function applyEditorControllerLayerEffect(
  controller: LayerRasterMutationContextController,
  id: string,
  effect: EditorRasterEffect
): Promise<void> {
  await applyEditorLayerRasterEffect({
    ...createControllerLayerCorrectionContext(controller),
    effect,
    id,
  });
}

export async function updateEditorControllerLayerEffect(
  controller: LayerRasterMutationContextController,
  id: string,
  effect: EditorRasterEffect,
  moveBy?: -1 | 1
): Promise<void> {
  await updateEditorLayerRasterEffect({
    ...createControllerLayerCorrectionContext(controller),
    id,
    effect,
    ...(moveBy === undefined ? {} : { moveBy }),
  });
}

export function previewEditorControllerLayerEffect(
  controller: LayerRasterMutationContextController,
  id: string,
  effect: EditorRasterEffect
): void {
  void previewEditorLayerRasterEffect({
    ...createControllerLayerCorrectionContext(controller),
    id,
    effect,
  }).catch((error: unknown) => {
    if (controller.canvas) getEditorRasterRuntime(controller.canvas)?.reportError(error);
  });
}

export function resetEditorControllerLayerEffectPreview(
  controller: LayerRasterMutationContextController,
  id: string
): void {
  try {
    resetEditorLayerRasterEffectPreview({
      ...createControllerLayerCorrectionContext(controller),
      id,
    });
  } catch (error) {
    if (controller.canvas) getEditorRasterRuntime(controller.canvas)?.reportError(error);
  }
}

export async function removeEditorControllerLayerEffect(
  controller: LayerRasterMutationContextController,
  id: string,
  effectId: EditorRasterEffectId
): Promise<void> {
  await removeEditorLayerRasterEffect({
    ...createControllerLayerCorrectionContext(controller),
    id,
    effectId,
  }).catch((error: unknown) => {
    if (controller.canvas && rasterComputeFailure(error) !== 'cancelled')
      getEditorRasterRuntime(controller.canvas)?.reportError(error);
  });
}
