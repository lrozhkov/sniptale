import { Group, type Canvas, type FabricImage, type FabricObject } from 'fabric';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { translate } from '../../../platform/i18n';
import type { EditorRasterEffect } from '../../../features/editor/document/effects';
import { findObjectById, findRasterContentObject } from '../document/layers';
import { isSourceObject } from '../../document/model';
import { isBlurObject } from '../../objects/annotation/blur/object/identity';
import { RasterComputeError } from '../../raster-editing/compute';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../history/transition-queue';

import type { SourceState } from '../../document/model/source-state';
import { applyEditorRasterEffects, isEditorRasterObject } from './filters';
import {
  createRasterEffectProjectionBudget,
  hasSharedEditorRasterFilters,
  publishPreparedRasterEffects,
  reserveRasterProjections,
} from './raster-effects';
import { prepareSharedSourceFilters } from './shared-source-filter';
import { getRasterEffectOrder } from './registry';
import { buildRasterizedSourceState } from './rasterize/source-state';
import { createRasterizedEditorImage } from './rasterize/image-object';
import { isEditorRasterLayerType } from './rasterize/layer-type';
import { renderFrameAnnotationForRasterLayer } from './rasterize/frame-render-data';
import { rasterizeEditorObjects } from './rasterize/render-data';

export type LayerMutationContext = {
  canvas: Canvas | null;
  source: SourceState | null;
  setSource: (source: SourceState | null) => void;
  prepareObject: (object: FabricObject) => void;
  sendFrameObjectsToBack: () => void;
  commitHistory: () => void;
  syncRuntimeState: () => void;
  createLayerMutationToken: () => number;
  isLayerMutationTokenCurrent: (token: number) => boolean;
  rasterCorrections?: {
    apply: (
      id: string,
      effects: (accepted: EditorRasterEffect[]) => EditorRasterEffect[],
      preview: boolean
    ) => Promise<void>;
    reset: () => void;
  };
};

/** Admit raster content independently of the native position lock. */
export function getRasterEffectObject(canvas: Canvas | null, id: string): FabricObject | null {
  const content = findRasterContentObject(canvas, id);
  if (content) return content;
  const object = getEditableObject(canvas, id);
  return object &&
    !isEditorRasterObject(object) &&
    object.sniptaleRole !== 'background' &&
    !isBlurObject(object)
    ? object
    : null;
}

export function getEditableObject(canvas: Canvas | null, id: string): FabricObject | null {
  const object = findObjectById(canvas, id);
  return object && !object.sniptaleLocked ? object : null;
}

export function moveObjectToIndex(canvas: Canvas, object: FabricObject, index: number) {
  const boundedIndex = Math.max(0, Math.min(index, Math.max(canvas.getObjects().length - 1, 0)));
  canvas.moveObjectTo(object, boundedIndex);
}

function usesImageBackdrop(object: FabricObject): boolean {
  if (object instanceof Group) return object.getObjects().some(usesImageBackdrop);
  return (
    isEditorRasterLayerType(object.sniptaleType) &&
    object.sniptaleRole !== 'background' &&
    Boolean(object.globalCompositeOperation && object.globalCompositeOperation !== 'source-over')
  );
}

/** A transparent selection bitmap cannot represent a blend against omitted layers. */
export function canFlattenEditorLayers(canvas: Canvas, objects: FabricObject[]): boolean {
  if (!objects.some(usesImageBackdrop)) return true;
  const stack = canvas.getObjects();
  const completeBase =
    !canvas.backgroundImage &&
    !canvas.backgroundColor &&
    objects.every((object, index) => stack[index] === object);
  if (completeBase) return true;
  showToast(translate('editor.layerEffects.mergeBlendUnavailable'), 'warning', 5_000);
  return false;
}

async function replaceObjectWithRasterizedImage(
  context: LayerMutationContext,
  object: FabricObject,
  mutationToken: number,
  prepareReplacement?: (replacement: FabricImage) => Promise<void>
): Promise<FabricObject | null> {
  const { canvas } = context;
  if (!canvas || !canFlattenEditorLayers(canvas, [object])) {
    return null;
  }

  const isCurrent = () => context.isLayerMutationTokenCurrent(mutationToken);
  const renderData =
    object.sniptaleType === 'frame-annotation'
      ? await renderFrameAnnotationForRasterLayer(canvas, object, isCurrent)
      : rasterizeEditorObjects(canvas, [object]);
  if (!renderData || !isCurrent()) {
    return null;
  }

  const targetIndex = canvas.getObjects().indexOf(object);
  const replacement = await createRasterizedEditorImage({
    dataUrl: renderData.dataUrl,
    id: object.sniptaleId ?? crypto.randomUUID(),
    left: renderData.bounds.left,
    locked: Boolean(object.sniptaleLocked),
    name: object.sniptaleLabel ?? 'Layer',
    role: object.sniptaleType === 'source-image' ? 'source' : 'annotation',
    top: renderData.bounds.top,
    type: object.sniptaleType === 'source-image' ? 'source-image' : 'image',
    visible: object.visible !== false,
  });
  if (renderData.scale) replacement.set({ scaleX: renderData.scale.x, scaleY: renderData.scale.y });
  if (prepareReplacement) {
    try {
      await prepareReplacement(replacement);
    } catch (error) {
      replacement.dispose();
      throw error;
    }
  }
  if (
    !context.isLayerMutationTokenCurrent(mutationToken) ||
    (prepareReplacement && getRasterEffectObject(canvas, object.sniptaleId ?? '') !== object)
  ) {
    replacement.dispose?.();
    return null;
  }
  if (prepareReplacement) {
    try {
      createRasterEffectProjectionBudget(canvas.getObjects(), object)(replacement);
    } catch (error) {
      replacement.dispose();
      throw error;
    }
  }

  context.prepareObject(replacement);
  canvas.remove(object);
  canvas.add(replacement);
  moveObjectToIndex(canvas, replacement, targetIndex);
  if (replacement.sniptaleType === 'source-image') {
    context.sendFrameObjectsToBack();
  }
  canvas.setActiveObject(replacement);
  canvas.requestRenderAll();
  if (isSourceObject(replacement)) syncSourceFromObject(context, replacement);

  return replacement;
}

export async function ensureRasterObject(
  context: LayerMutationContext,
  object: FabricObject,
  mutationToken: number,
  prepareReplacement?: (replacement: FabricImage) => Promise<void>
): Promise<FabricObject | null> {
  if (object.sniptaleRole === 'background' || isBlurObject(object)) return null;
  if (isEditorRasterLayerType(object.sniptaleType)) {
    return object;
  }

  return replaceObjectWithRasterizedImage(context, object, mutationToken, prepareReplacement);
}

export function syncSourceFromObject(context: LayerMutationContext, object: FabricObject) {
  context.setSource(buildRasterizedSourceState(context.source, object));
}

export function commitLayerMutation(context: LayerMutationContext, canvas: Canvas) {
  canvas.requestRenderAll();
  context.commitHistory();
  context.syncRuntimeState();
}

export function upsertEditorRasterEffect(
  effects: EditorRasterEffect[],
  effect: EditorRasterEffect
): EditorRasterEffect[] {
  if (effects.some((item) => item.id === effect.id)) {
    return effects.map((item) => (item.id === effect.id ? effect : item));
  }
  const order = getRasterEffectOrder(effect.id);
  const before = effects.findIndex((entry) => getRasterEffectOrder(entry.id) > order);
  if (before === -1) return [...effects, effect];
  return [...effects.slice(0, before), effect, ...effects.slice(before)];
}

export async function applyRasterEffectsToObject(
  context: LayerMutationContext,
  object: FabricObject,
  effects: EditorRasterEffect[],
  canvas: Canvas
): Promise<void> {
  if (!isEditorRasterObject(object)) return;
  if (hasPendingEditorDocumentTransition(canvas)) throw new RasterComputeError('cancelled');
  const reserve = () =>
    reserveRasterProjections(
      object,
      effects,
      object.sniptaleFilterMask,
      createRasterEffectProjectionBudget(canvas.getObjects(), object)
    );
  if (hasSharedEditorRasterFilters(effects)) {
    reserve();
    const id = object.sniptaleId;
    const revision = getEditorDocumentTransitionRevision(canvas);
    const token = context.createLayerMutationToken();
    const accepted = object.sniptaleEffects;
    const mask = object.sniptaleFilterMask;
    const original = object._originalElement;
    const output = await prepareSharedSourceFilters(object, effects);
    if (
      !id ||
      !context.isLayerMutationTokenCurrent(token) ||
      hasPendingEditorDocumentTransition(canvas) ||
      getEditorDocumentTransitionRevision(canvas) !== revision ||
      getRasterEffectObject(canvas, id) !== object ||
      object.sniptaleEffects !== accepted ||
      object.sniptaleFilterMask !== mask ||
      object._originalElement !== original
    )
      throw new RasterComputeError('cancelled');
    reserve();
    publishPreparedRasterEffects(object, effects, output);
  } else {
    if (object.sniptaleFilterMask?.enabled) reserve();
    applyEditorRasterEffects(object, effects);
  }
  if (isSourceObject(object)) syncSourceFromObject(context, object);
  commitLayerMutation(context, canvas);
}
