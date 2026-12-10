import { FabricImage, Group, type FabricObject } from 'fabric';
import {
  isSharedSourceFilter,
  type EditorRasterEffect,
} from '../../../features/editor/document/effects';
import { createEditorRasterFilter } from './filter-catalog';
import {
  assignSharedSourceFilterOutput,
  getRasterEffectSourceSize,
  prepareSharedSourceFilters,
  renderSharedSourceFilters,
} from './shared-source-filter';
import { assertRasterSize } from '../../raster-editing/contracts';
import { RasterComputeError } from '../../raster-editing/compute';

const prepared = new WeakMap<
  FabricImage,
  {
    source: FabricImage['_originalElement'];
    filtered: HTMLCanvasElement;
    effects: EditorRasterEffect[];
  }
>();

export function isEditorRasterObject(
  object: FabricObject | null | undefined
): object is FabricImage {
  return object instanceof FabricImage;
}

function cloneEditorRasterEffects(effects: EditorRasterEffect[] | null | undefined) {
  return (effects ?? []).map((effect) => ({ ...effect }));
}

export function applyEditorRasterEffects(
  image: FabricImage,
  effects: EditorRasterEffect[] | null | undefined
): void {
  const nextEffects = cloneEditorRasterEffects(effects);
  renderEditorRasterEffects(image, nextEffects);
  image.sniptaleEffects = nextEffects;
}

export function hasSharedEditorRasterFilters(effects: readonly EditorRasterEffect[]): boolean {
  return effects.some((effect) => effect.enabled && isSharedSourceFilter(effect));
}

function retainsSharedProjection(object: FabricObject): object is FabricImage {
  return (
    object.sniptaleRole !== 'background' &&
    isEditorRasterObject(object) &&
    hasSharedEditorRasterFilters(object.sniptaleEffects ?? [])
  );
}

/** Cap the cumulative RGBA planes retained by native filtered layers to 512 MiB. */
export function createRasterEffectProjectionBudget(
  existing: readonly FabricObject[] = [],
  replacing?: FabricObject
): (image: FabricImage) => void {
  let remaining = 128 * 1024 * 1024;
  const reserve = (image: FabricImage) => {
    remaining -= assertRasterSize(getRasterEffectSourceSize(image));
    if (remaining < 0) throw new RasterComputeError('resource-limit');
  };
  const visit = (object: FabricObject) => {
    if (object === replacing) return;
    if (retainsSharedProjection(object)) reserve(object);
    if (object.sniptaleType === 'group' && object instanceof Group)
      object.getObjects().forEach(visit);
  };
  existing.forEach(visit);
  return reserve;
}

export async function prepareEditorRasterEffects(
  image: FabricImage,
  effects: readonly EditorRasterEffect[],
  signal?: AbortSignal
): Promise<void> {
  if (!hasSharedEditorRasterFilters(effects)) {
    applyEditorRasterEffects(image, [...effects]);
    return;
  }
  const output = await prepareSharedSourceFilters(image, effects, signal);
  signal?.throwIfAborted();
  publishPreparedRasterEffects(image, effects, output);
}

export function publishPreparedRasterEffects(
  image: FabricImage,
  effects: readonly EditorRasterEffect[],
  output: HTMLCanvasElement
): void {
  assignSharedSourceFilterOutput(image, output);
  const accepted = effects.map((effect) => ({ ...effect }));
  image.sniptaleEffects = accepted;
  prepared.set(image, { source: image._originalElement, filtered: output, effects: accepted });
}

/** Rebuild retained filters before a restored object enters the live canvas render. */
export async function prepareStoredRasterEffects(
  object: FabricObject,
  reserve?: (image: FabricImage) => void
): Promise<void> {
  if (object.sniptaleRole === 'background') return;
  if (retainsSharedProjection(object)) {
    reserve?.(object);
    if (!hasPreparedRasterEffects(object)) {
      await prepareEditorRasterEffects(object, object.sniptaleEffects ?? []);
    }
  } else if (object.sniptaleType === 'group' && object instanceof Group) {
    for (const child of object.getObjects()) await prepareStoredRasterEffects(child, reserve);
  }
}

function hasPreparedRasterEffects(image: FabricImage): boolean {
  const snapshot = prepared.get(image);
  return (
    !!snapshot &&
    snapshot.source === image._originalElement &&
    snapshot.filtered === image._filteredEl &&
    snapshot.effects === image.sniptaleEffects
  );
}

function renderEditorRasterEffects(image: FabricImage, effects: EditorRasterEffect[]): void {
  if (hasSharedEditorRasterFilters(effects)) {
    renderSharedSourceFilters(image, effects);
    return;
  }
  prepared.delete(image);
  const filters = effects
    .filter((effect) => !isSharedSourceFilter(effect))
    .map((effect) => createEditorRasterFilter(effect))
    .filter((filter) => filter !== null);
  const previous = {
    filters: image.filters,
    element: image._element,
    filteredElement: image._filteredEl,
    dirty: image.dirty,
  };
  // Fabric clears an existing filtered canvas before its backend can fail.
  // Start from the full original so that failed work cannot clear accepted pixels.
  image._element = image._originalElement;
  delete image._filteredEl;
  image.filters = filters;
  try {
    image.applyFilters();
  } catch (error) {
    image.filters = previous.filters;
    image._element = previous.element;
    if (previous.filteredElement) image._filteredEl = previous.filteredElement;
    else delete image._filteredEl;
    image.dirty = previous.dirty;
    throw error;
  }
}

export function previewEditorRasterEffects(
  image: FabricImage,
  effects: EditorRasterEffect[] | null | undefined
): void {
  const committedEffects = cloneEditorRasterEffects(image.sniptaleEffects);
  const nextEffects = cloneEditorRasterEffects(effects);

  renderEditorRasterEffects(image, nextEffects);
  image.sniptaleEffects = committedEffects;
}

export function syncEditorRasterEffects(object: FabricObject): void {
  if (object.sniptaleRole === 'background') return;
  if (isEditorRasterObject(object)) {
    if (!hasPreparedRasterEffects(object)) applyEditorRasterEffects(object, object.sniptaleEffects);
  } else if (object.sniptaleType === 'group' && object instanceof Group) {
    object.getObjects().forEach(syncEditorRasterEffects);
  }
}
