import {
  ActiveSelection,
  Group,
  util,
  type Canvas,
  type FabricImage,
  type FabricObject,
} from 'fabric';

import { convertBackgroundDuplicateToAnnotation } from '../../../background';
import {
  createObjectLabel,
  CUSTOM_JSON_PROPS,
  isBackgroundObject,
  isSourceObject,
} from '../../../../document/model';
import { parseScenarioBlurMetadata } from '../../../../document/scenario-blur-metadata';
import {
  createRasterEffectProjectionBudget,
  isEditorRasterObject,
  prepareStoredRasterEffects,
} from '../../../layer-effects/raster-effects';
import {
  restoreRasterPixelProjection,
  setRasterPixelSource,
} from '../../../../raster-editing/pixel-projection';
import { getMutableEditorSelection } from './active-selection';
import { bindClonedVectorResources, collectSelectionVectorDefinitions } from './vector-resources';
import {
  commitFrameAnnotationProxy,
  readFrameAnnotationSnapshot,
} from '../../../../frame-annotation/proxy';
import {
  readEditorDrawingObject,
  translateEditorDrawingObject,
  writeEditorDrawingObject,
} from '../../../../drawing/object/metadata';

function refreshScenarioBlurIdentity(object: FabricObject): void {
  const metadata = parseScenarioBlurMetadata(object.sniptaleScenarioBlurJson);
  if (metadata) {
    object.sniptaleScenarioBlurJson = JSON.stringify({
      version: 1,
      ...metadata,
      id: object.sniptaleId,
    });
  }
}

/** Assign independent identities to a cloned selection and its logical descendants. */
export function refreshEditorCloneIdentities(object: FabricObject): string {
  object.sniptaleId = crypto.randomUUID();
  refreshScenarioBlurIdentity(object);
  const drawing = readEditorDrawingObject(object);
  if (drawing) writeEditorDrawingObject(object, { ...drawing, id: object.sniptaleId });
  const frame = readFrameAnnotationSnapshot(object);
  if (frame) commitFrameAnnotationProxy(object, { ...frame, id: object.sniptaleId });
  if (object.sniptaleRichShape)
    object.sniptaleRichShape = {
      ...structuredClone(object.sniptaleRichShape),
      id: object.sniptaleId,
    };
  if (object instanceof Group && object.sniptaleType === 'group')
    object.getObjects().forEach(refreshEditorCloneIdentities);
  return object.sniptaleId;
}

async function cloneEditorSelectionObject(args: {
  object: FabricObject;
  nextLabelIndex: (type: string) => number;
  prepareObject: (object: FabricObject) => void;
  frameOrdering: number;
  reserve: (image: FabricImage) => void;
}): Promise<FabricObject> {
  const rasterizedBackground =
    isBackgroundObject(args.object) &&
    (args.object.sniptaleRasterTiles || (args.object.sniptaleBackgroundBlurAmount ?? 0) > 0);
  const clone = rasterizedBackground
    ? args.object.cloneAsImage({})
    : await args.object.clone([...CUSTOM_JSON_PROPS]);
  if (rasterizedBackground && isEditorRasterObject(clone)) {
    setRasterPixelSource(clone, clone.getSrc());
    // The duplicate is an independent annotation of the accepted background projection.
    const { left, top } = args.object.getBoundingRect();
    clone.set({ originX: 'left', originY: 'top', left, top });
    clone.sniptaleType = 'image';
    clone.sniptaleRole = 'annotation';
    clone.sniptaleContentLocked = false;
  } else if (args.object.group || args.object.parent) {
    util.applyTransformToObject(clone, args.object.calcTransformMatrix());
  }
  clone.set({
    left: (clone.left ?? 0) + 24,
    top: (clone.top ?? 0) + 24,
  });
  const cloneId = refreshEditorCloneIdentities(clone);
  const drawing = readEditorDrawingObject(clone);
  if (drawing) {
    writeEditorDrawingObject(
      clone,
      translateEditorDrawingObject(drawing, { x: 24, y: 24 }, cloneId)
    );
  }
  const frameSnapshot = readFrameAnnotationSnapshot(args.object);
  if (frameSnapshot) {
    commitFrameAnnotationProxy(clone, {
      ...frameSnapshot,
      id: cloneId,
      ordering: args.frameOrdering,
      x: frameSnapshot.x + 24,
      y: frameSnapshot.y + 24,
    });
  }
  if (args.object.sniptaleRichShape) {
    clone.sniptaleRichShape = {
      ...structuredClone(args.object.sniptaleRichShape),
      id: cloneId,
    };
  }
  if (isSourceObject(args.object)) {
    clone.sniptaleType = 'image';
    clone.sniptaleRole = 'annotation';
  }
  convertBackgroundDuplicateToAnnotation(clone);
  clone.sniptaleLabel = createObjectLabel(
    clone.sniptaleType ?? 'image',
    args.nextLabelIndex(clone.sniptaleType ?? 'image')
  );
  try {
    await restoreRasterPixelProjection(clone, new Map());
    await prepareStoredRasterEffects(clone, args.reserve);
    args.prepareObject(clone);
    return clone;
  } catch (error) {
    clone.dispose();
    throw error;
  }
}

export async function duplicateEditorSelection(options: {
  canvas: Canvas | null;
  prepareObject: (object: FabricObject) => void;
  nextLabelIndex: (type: string) => number;
  commitHistory: () => void;
  syncRuntimeState: () => void;
  isCurrent?: () => boolean;
}): Promise<void> {
  const { canvas, prepareObject, nextLabelIndex, commitHistory, syncRuntimeState } = options;
  const activeObjects = getMutableEditorSelection(canvas);
  if (!canvas || !activeObjects) {
    return;
  }
  const definitions = collectSelectionVectorDefinitions(canvas, activeObjects);

  const parent = activeObjects[0]?.parent;
  const clones: FabricObject[] = [];
  const reserve = createRasterEffectProjectionBudget(canvas.getObjects?.() ?? activeObjects);
  let frameOrdering =
    Math.max(
      -1,
      ...(canvas.getObjects?.() ?? activeObjects).map(
        (object) => readFrameAnnotationSnapshot(object)?.ordering ?? -1
      )
    ) + 1;
  try {
    for (const object of activeObjects) {
      const clone = await cloneEditorSelectionObject({
        nextLabelIndex,
        object,
        prepareObject,
        frameOrdering,
        reserve,
      });
      if (readFrameAnnotationSnapshot(clone)) frameOrdering += 1;
      clones.push(clone);
    }
  } catch (error) {
    clones.forEach((clone) => clone.dispose());
    throw error;
  }
  await bindClonedVectorResources(clones, definitions);
  if (
    options.isCurrent?.() === false ||
    canvas.getActiveObjects().length !== activeObjects.length ||
    activeObjects.some((object, index) => canvas.getActiveObjects()[index] !== object)
  ) {
    clones.forEach((clone) => clone.dispose?.());
    return;
  }

  if (parent) {
    let root: FabricObject = parent;
    while (true) {
      if (root.sniptaleLocked || root.visible === false) return;
      if (!root.parent) break;
      if (!root.parent.getObjects().includes(root)) return;
      root = root.parent;
    }
    if (
      !canvas.getObjects().includes(root) ||
      activeObjects.some((object) => object.parent !== parent)
    )
      return;
  }
  try {
    createRasterEffectProjectionBudget([...(canvas.getObjects?.() ?? activeObjects), ...clones]);
  } catch (error) {
    clones.forEach((clone) => clone.dispose());
    throw error;
  }
  clones.forEach((clone) => (parent ?? canvas).add(clone));
  const [singleClone] = clones;
  canvas.setActiveObject(
    clones.length === 1 && singleClone ? singleClone : new ActiveSelection(clones, { canvas })
  );
  canvas.requestRenderAll();
  commitHistory();
  syncRuntimeState();
}
