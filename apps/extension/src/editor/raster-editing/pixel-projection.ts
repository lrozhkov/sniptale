import { FabricImage, Group, util, type FabricObject } from 'fabric';
import { EDITOR_RASTER_BINARY_FIELDS } from '../../features/editor/document/raster-state';
import type { EditorRasterEffect } from '../../features/editor/document/effects';
import {
  hasSharedEditorRasterFilters,
  isEditorRasterObject,
  prepareEditorRasterEffects,
  publishPreparedRasterEffects,
} from '../controller/layer-effects/raster-effects';
import { decodeEditorRasterPixels } from './image-state';
import { replayRasterTiles } from './pixel-history';
import { composeRasterPixels, type RasterPixelData } from './pixels';

const livePlanes = new WeakMap<
  FabricObject,
  { original: FabricImage['_originalElement']; pixels: RasterPixelData }
>();

export function retainRasterProjectionPlanes(image: FabricImage, pixels: RasterPixelData) {
  livePlanes.set(image, { original: image._originalElement, pixels });
}

function readCompatiblePlanes(object: FabricImage, previous: FabricObject | undefined) {
  if (!isEditorRasterObject(previous)) return null;
  const cached = livePlanes.get(previous);
  const state = object.sniptaleRasterState;
  if (
    !cached ||
    cached.original !== previous._originalElement ||
    !state ||
    state.width !== cached.pixels.width ||
    state.height !== cached.pixels.height ||
    !EDITOR_RASTER_BINARY_FIELDS.every((field) => previous[field] === object[field])
  )
    return null;
  return replayRasterTiles(cached.pixels, previous.sniptaleRasterTiles, object.sniptaleRasterTiles);
}

const rasterPixelSources = new WeakMap<FabricImage['_originalElement'], string>();
const rasterPixelImages = new WeakSet<FabricImage>();

/** Reuse the canonical source when Fabric serializes a canvas-backed projection. */
export function setRasterPixelSource(image: FabricImage, src: string) {
  rasterPixelSources.set(image._originalElement, src);
  if (rasterPixelImages.has(image)) return;
  rasterPixelImages.add(image);
  const getSrc = image.getSrc;
  image.getSrc = function (filtered) {
    const source = rasterPixelSources.get(filtered ? this.getElement() : this._originalElement);
    return source ?? getSrc.call(this, filtered);
  };
}
export function cropRasterPixelProjection(
  image: FabricImage,
  crop: { x: number; y: number; width: number; height: number }
) {
  const bitmap = util.createCanvasElement();
  bitmap.width = crop.width;
  bitmap.height = crop.height;
  const context = bitmap.getContext('2d');
  if (!context) throw new Error('Raster pixel context is unavailable');
  context.drawImage(
    image.getElement(),
    crop.x,
    crop.y,
    crop.width,
    crop.height,
    0,
    0,
    crop.width,
    crop.height
  );
  return bitmap;
}

/** Project accepted pixels without a PNG round trip. The retained metadata stays with its owner. */
export async function prepareRasterPixelSource(
  pixels: RasterPixelData,
  effects: readonly EditorRasterEffect[],
  signal?: AbortSignal,
  filterMask?: FabricImage['sniptaleFilterMask']
): Promise<FabricImage> {
  signal?.throwIfAborted();
  const element = util.createCanvasElement();
  element.width = pixels.width;
  element.height = pixels.height;
  const context = element.getContext('2d');
  if (!context) throw new Error('Raster pixel context is unavailable');
  const imageData = context.createImageData(pixels.width, pixels.height);
  imageData.data.set(
    pixels.visibility === null && pixels.key === null ? pixels.color : composeRasterPixels(pixels)
  );
  context.putImageData(imageData, 0, 0);
  const image = new FabricImage(element);
  if (filterMask) image.sniptaleFilterMask = filterMask;
  try {
    await prepareEditorRasterEffects(image, effects, signal);
    signal?.throwIfAborted();
    return image;
  } catch (error) {
    image.dispose();
    throw error;
  }
}

/** Transfer an already prepared canvas and its effects to their live Fabric owner. */
export function installRasterPixelProjection(
  image: FabricImage,
  prepared: FabricImage,
  size: { width: number; height: number },
  retainedSource?: string
): void {
  const original = prepared._originalElement;
  const filtered = prepared._filteredEl;
  image.filters = [];
  delete image._filteredEl;
  image.setElement(original, size);
  if (retainedSource !== undefined) setRasterPixelSource(image, retainedSource);
  image.filters = prepared.filters;
  if (filtered) {
    const effects = prepared.sniptaleEffects ?? [];
    if (hasSharedEditorRasterFilters(effects))
      publishPreparedRasterEffects(image, effects, filtered, prepared.getElement());
    else {
      image._filteredEl = filtered;
      image._element = prepared.getElement();
    }
  }
  prepared._originalElement = prepared._element = util.createCanvasElement();
  delete prepared._filteredEl;
  image.set('dirty', true);
}

/** Hydrate the exact retained tile state before the object can be presented. */
export async function restoreRasterPixelProjection(
  object: FabricObject,
  previousObjects: ReadonlyMap<string, FabricObject>
): Promise<void> {
  if (object instanceof Group) {
    for (const child of object.getObjects())
      await restoreRasterPixelProjection(child, previousObjects);
  } else if (isEditorRasterObject(object) && object.sniptaleRasterTiles) {
    const source = object.getSrc();
    const previous = object.sniptaleId ? previousObjects.get(object.sniptaleId) : undefined;
    const pixels =
      readCompatiblePlanes(object, previous) ?? (await decodeEditorRasterPixels(object));
    const prepared = await prepareRasterPixelSource(
      pixels,
      object.sniptaleEffects ?? [],
      undefined,
      object.sniptaleFilterMask
    );
    try {
      installRasterPixelProjection(
        object,
        prepared,
        { width: object.width, height: object.height },
        source
      );
      retainRasterProjectionPlanes(object, pixels);
    } finally {
      prepared.dispose();
    }
  }
}
