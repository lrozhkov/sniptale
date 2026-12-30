import { FabricImage, FabricObject, Group, type Canvas } from 'fabric';
import { isPlainRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { sameHistoryArray } from '@sniptale/foundation/history/equal';
import { restorePixelMasks } from '../../../raster-editing/mask-pixels';
import { restoreRasterPixelProjection } from '../../../raster-editing/pixel-projection';
import { restoreImagePresentation } from '../../../objects/image-style';
import { getSourceObject } from '../layers';
import { serializeEditorCanvasObject } from '../serialization';
import {
  createRasterEffectProjectionBudget,
  prepareStoredRasterEffects,
} from '../../layer-effects/raster-effects';

function sameJsonValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) && Array.isArray(right))
    return sameHistoryArray(left, right, sameJsonValue);
  if (!isPlainRecord(left) || !isPlainRecord(right)) return false;
  const keys = Object.keys(left).filter((key) => left[key] !== undefined);
  return (
    keys.length === Object.keys(right).length &&
    keys.every((key) => Object.hasOwn(right, key) && sameJsonValue(left[key], right[key]))
  );
}

async function prepareRestoredObject<T extends FabricObject>(
  object: T,
  reserve: (image: FabricImage) => void,
  previousObjects: ReadonlyMap<string, FabricObject>
): Promise<T> {
  try {
    await restorePixelMasks(object);
    await restoreRasterPixelProjection(object, previousObjects);
    await prepareStoredRasterEffects(object, reserve);
    restoreImagePresentation(object);
    return object;
  } catch (error) {
    object.dispose();
    throw error;
  }
}

function indexPreviousObjects(objects: FabricObject[], indexed = new Map<string, FabricObject>()) {
  for (const object of objects) {
    if (object.sniptaleId) indexed.set(object.sniptaleId, object);
    if (object instanceof Group) indexPreviousObjects(object.getObjects(), indexed);
  }
  return indexed;
}

async function hydrateCanvas(canvas: Canvas, json: string, source?: FabricImage): Promise<void> {
  const renderOnAddRemove = canvas.renderOnAddRemove;
  const reserve = createRasterEffectProjectionBudget();
  const previousObjects = indexPreviousObjects(canvas.getObjects());
  try {
    if (source) await prepareStoredRasterEffects(source, reserve);
    // Fabric awaits the reviver before it clears and replaces the live objects.
    await canvas.loadFromJSON(json, (_serialized, object, error) => {
      if (source && (error !== undefined || object === undefined)) {
        throw error ?? new Error('Editor object restoration failed.');
      }
      if (object instanceof FabricObject)
        return prepareRestoredObject(object, reserve, previousObjects);
    });
  } finally {
    canvas.renderOnAddRemove = renderOnAddRemove;
  }
}

/** Reuses only an exactly unchanged, canvas-owned source during a history transition. */
export async function loadEditorCanvasWithSourceReuse(
  canvas: Canvas,
  canvasJson: string,
  preserveSource: boolean
): Promise<void> {
  const source = preserveSource ? getSourceObject(canvas) : undefined;
  if (!(source instanceof FabricImage) || typeof source.sniptaleId !== 'string') {
    await hydrateCanvas(canvas, canvasJson);
    return;
  }
  const serialized: unknown = JSON.parse(canvasJson);
  if (!isPlainRecord(serialized) || !Array.isArray(serialized['objects'])) {
    await hydrateCanvas(canvas, canvasJson);
    return;
  }
  const objects: unknown[] = serialized['objects'];
  const matches = objects.flatMap((object, index) =>
    isPlainRecord(object) && object['sniptaleId'] === source.sniptaleId ? [index] : []
  );
  const position = matches[0];
  const current = serializeEditorCanvasObject(source);
  // Source clipping is a derived projection and is omitted by the export owner as well.
  delete current.clipPath;
  if (
    matches.length !== 1 ||
    position === undefined ||
    !sameJsonValue(current, objects[position])
  ) {
    await hydrateCanvas(canvas, canvasJson);
    return;
  }
  await hydrateCanvas(
    canvas,
    JSON.stringify({ ...serialized, objects: objects.filter((_, index) => index !== position) }),
    source
  );
  canvas.insertAt(position, source);
}
