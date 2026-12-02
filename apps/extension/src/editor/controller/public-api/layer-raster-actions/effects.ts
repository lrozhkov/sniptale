import { util } from 'fabric';
import { RasterComputeError, rasterComputeFailure } from '../../../raster-editing/compute';
import { getEditorRasterRuntime } from '../../../raster-editing/runtime';
import { createEditorRasterMetadata } from '../../../raster-editing/image-state';
import { assertRasterSize } from '../../../raster-editing/contracts';
import { readFileAsDataUrl } from '../../../document/file-actions/file-reader';
import { isSourceObject } from '../../../document/model';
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
  controller: LayerRasterMutationContextController,
  id: string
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
  if (!effects?.some((effect) => effect.enabled)) return;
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
  draw.drawImage(accepted, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => output.toBlob(resolve, 'image/png'));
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
  image.filters = [];
  image.setElement(baked, { width: crop.width, height: crop.height });
  applyEditorRasterEffects(image, []);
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
