import { FabricImage, type FabricObject, type Canvas } from 'fabric';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { translate } from '../../../platform/i18n';
import { isStoredShapePlacement } from '../../../features/editor/document/compound-shape';
import type { LayerMask, PixelLayerMask } from '../../../features/editor/document/layer-mask';
import { EDITOR_RASTER_BINARY_FIELDS } from '../../../features/editor/document/raster-state';
import { isCompoundObject } from '../../objects/compound-shape';
import { readCompoundPart } from '../../drawing/object/compound-part';
import { maskFromShape, restoreMaskedShape } from '../../drawing/object/layer-mask-geometry';
import { isListFilter } from '../layer-effects/registry';
import {
  reserveRasterProjections,
  createRasterEffectProjectionBudget,
} from '../layer-effects/raster-effects';
import { maskedFilterOutput } from '../layer-effects/apply-layer-mask';
import { readLayerMaskAlpha, layerMaskPreviews } from '../../objects/layer-mask';
import {
  isMaskImage,
  maskImageBounds,
  validMask,
  previewMask,
  setImageMask,
} from '../../document/canvas-surface/layer-mask-transform';
import { restoreImagePresentation } from '../../objects/image-style';
import { invalidateImagePlane } from '../../objects/image-frame';
import { getEditorRasterRuntime } from '../../raster-editing/runtime';
import { findRasterContentObject } from '../document/layers';
import { serializeEditorCanvasObject } from '../document/serialization';
import {
  getEditorDocumentTransitionRevision,
  hasPendingEditorDocumentTransition,
} from '../history/transition-queue';
import type { EditorControllerPublicApiAdapter } from '../public-api/types';
import type { ApplyLayerMask } from '../layer-effects/apply-layer-mask';
import { canCommitLayerChange, ownsCompoundMember, type LayerChangeController } from './compound';
import { activeMaskImage, editLayerMask, leaveMaskEdit } from './layer-mask-edit';

type Controller = LayerChangeController &
  Pick<EditorControllerPublicApiAdapter, 'switchToSelectTool'>;
type Bake = (id: string, options: ApplyLayerMask) => Promise<void>;
type Settings = Partial<Pick<LayerMask, 'linked' | 'inverted' | 'enabled' | 'feather'>>;

function refuse(empty = false) {
  showToast(
    translate(empty ? 'editor.toolbar.layerMaskEmpty' : 'editor.toolbar.layerMaskUnavailable'),
    'warning',
    5000
  );
  return false;
}

function allowed(canvas: Canvas, object: FabricObject) {
  return (
    object instanceof FabricImage &&
    !!object.sniptaleId &&
    object.sniptaleRole !== 'background' &&
    findRasterContentObject(canvas, object.sniptaleId) === object
  );
}

function admit(
  controller: Controller,
  image: FabricImage,
  mask: LayerMask | null,
  remove?: FabricObject,
  add?: FabricObject
) {
  try {
    // A mask outside the crop remains editable even if its standalone shape cannot be reopened.
    const detached = add && serializeEditorCanvasObject(add);
    if (
      add &&
      !isCompoundObject(add) &&
      (!readCompoundPart(add) || !isStoredShapePlacement(detached))
    )
      return false;
    return canCommitLayerChange(controller, remove ? [remove, image] : [image], (item) => {
      if (item['sniptaleId'] !== image.sniptaleId) return [];
      if (mask) item['sniptaleLayerMask'] = mask;
      else delete item['sniptaleLayerMask'];
      return detached ? [item, detached] : [item];
    });
  } catch {
    return false;
  }
}

/** Bind menu actions to the exact layer, source, pose, selection and parent that opened them. */
function capture(
  controller: Controller,
  canvas: Canvas,
  image: FabricImage,
  member?: FabricObject
) {
  const { source, layerMutationToken } = controller;
  const revision = getEditorDocumentTransitionRevision(canvas);
  const owner = image.parent;
  const collection = owner ?? canvas;
  const order = collection.getObjects();
  const mask = image.sniptaleLayerMask;
  const filterMask = image.sniptaleFilterMask;
  const active = canvas.getActiveObject();
  const original = image._originalElement;
  const pose = image.calcTransformMatrix().slice();
  const shapePose = member?.calcTransformMatrix().slice();
  const selected = canvas.getActiveObjects();
  const current = () =>
    controller.canvas === canvas &&
    controller.source === source &&
    controller.layerMutationToken === layerMutationToken &&
    !canvas.disposed &&
    !canvas._currentTransform &&
    !hasPendingEditorDocumentTransition(canvas) &&
    getEditorDocumentTransitionRevision(canvas) === revision &&
    !getEditorRasterRuntime(canvas)?.getSnapshot().busy &&
    image.parent === owner &&
    image._originalElement === original &&
    image.sniptaleLayerMask === mask &&
    image.sniptaleFilterMask === filterMask &&
    allowed(canvas, image) &&
    canvas.getActiveObject() === active &&
    canvas.getActiveObjects().length === selected.length &&
    selected.every((o) => canvas.getActiveObjects().includes(o)) &&
    image.calcTransformMatrix().every((n, i) => n === pose[i]) &&
    (!member ||
      (member.parent === owner &&
        ownsCompoundMember(canvas, member) &&
        member.calcTransformMatrix().every((n, i) => n === shapePose?.[i]))) &&
    collection.size() === order.length &&
    collection.getObjects().every((o, i) => o === order[i]);
  return { current, collection };
}

function commit(
  controller: Controller,
  canvas: Canvas,
  image: FabricImage,
  mask: LayerMask | null
) {
  setImageMask(image, mask);
  if (!mask?.enabled) invalidateImagePlane(image);
  restoreImagePresentation(image);
  return finish(controller, canvas);
}

function finish(controller: Controller, canvas: Canvas) {
  canvas.requestRenderAll();
  controller.commitHistory();
  controller.syncRuntimeState();
  getEditorRasterRuntime(canvas)?.refresh();
  return true;
}

function pixelMaskWriter(controller: Controller, canvas: Canvas) {
  return (image: FabricImage, mask: PixelLayerMask) => {
    if (
      controller.canvas !== canvas ||
      canvas.disposed ||
      canvas._currentTransform ||
      hasPendingEditorDocumentTransition(canvas) ||
      canvas.getActiveObject() !== image ||
      !allowed(canvas, image) ||
      !validMask(mask) ||
      !admit(controller, image, mask)
    )
      return false;
    return commit(controller, canvas, image, mask);
  };
}

function commitFilterMask(
  controller: Controller,
  canvas: Canvas,
  image: FabricImage,
  mask: LayerMask | null
) {
  if (
    controller.canvas !== canvas ||
    canvas.disposed ||
    canvas._currentTransform ||
    hasPendingEditorDocumentTransition(canvas) ||
    !allowed(canvas, image)
  )
    return false;
  try {
    if (
      (mask && !validMask(mask)) ||
      !canCommitLayerChange(controller, [image], (item) => {
        if (mask) item['sniptaleFilterMask'] = mask;
        else delete item['sniptaleFilterMask'];
        return [item];
      })
    )
      return false;
    if (mask?.enabled)
      reserveRasterProjections(
        image,
        image.sniptaleEffects ?? [],
        mask,
        createRasterEffectProjectionBudget(canvas.getObjects(), image)
      );
    const full = image._filteredEl;
    const display = full
      ? maskedFilterOutput(image, image.sniptaleEffects ?? [], full, mask ?? undefined)
      : image._originalElement;
    if (mask) image.sniptaleFilterMask = mask;
    else delete image.sniptaleFilterMask;
    image._element = display;
    image.set('dirty', true);
    invalidateImagePlane(image);
  } catch {
    return false;
  }
  return finish(controller, canvas);
}

export function getFilterMaskActions(controller: Controller, id: string) {
  const canvas = controller.canvas;
  if (!canvas || hasPendingEditorDocumentTransition(canvas)) return null;
  const image = findRasterContentObject(canvas, id);
  if (!isMaskImage(image)) return null;
  const raster = getEditorRasterRuntime(canvas);
  const mask = image.sniptaleFilterMask;
  const source = image.sniptaleLayerMask;
  const filters = image.sniptaleEffects?.some(isListFilter);
  if (!mask && !filters) return null;
  const { current } = capture(controller, canvas, image);
  const update = (value: LayerMask | null) => {
    if (!current()) return false;
    raster?.clearPreparedPreview();
    return commitFilterMask(controller, canvas, image, value) || refuse();
  };
  return {
    mask,
    thumbnail: mask ? layerMaskPreviews(image, mask).mask : null,
    select() {
      if (!raster || !current()) return refuse();
      raster.clearPreparedPreview();
      leaveMaskEdit(canvas);
      if (raster.getSnapshot().maskEditing) raster.exitEditing();
      if (canvas.getActiveObject() !== image) canvas.setActiveObject(image);
      raster.refresh();
      if (raster.getTarget()?.identity !== image) return refuse();
      raster.setTool('select', true);
      controller.syncRuntimeState();
      if (!raster.getSnapshot().filterMaskSelection) return refuse();
      if (raster.getSnapshot().selection === 'active')
        return getCreateMaskAction(controller, 'filters')?.() ?? false;
      return true;
    },
    copy:
      !mask && source
        ? () => {
            if (source.kind === 'pixel') return update({ ...source, enabled: true, linked: true });
            const value = structuredClone(source);
            value.shape.id = crypto.randomUUID();
            if ('compound' in value.shape)
              for (const part of value.shape.compound.parts) part.id = crypto.randomUUID();
            return update({ ...value, enabled: true, linked: true });
          }
        : null,
    change(settings: Omit<Settings, 'linked'>) {
      return !!mask && update({ ...mask, ...settings });
    },
    remove: () => update(null),
  };
}

/** Ordinary canvas commands can only create visibility masks. */
export function getCreateMaskAction(controller: Controller, target: 'layer' | 'filters' = 'layer') {
  const canvas = controller.canvas;
  if (
    !canvas ||
    controller.activeTool !== 'select' ||
    canvas._currentTransform ||
    hasPendingEditorDocumentTransition(canvas)
  )
    return null;
  const selected = canvas.getActiveObjects();
  if (selected.length === 1) {
    const raster = getEditorRasterRuntime(canvas);
    const snapshot = raster?.getSnapshot();
    const image = selected[0];
    if (
      !raster ||
      !snapshot?.editing ||
      snapshot.busy ||
      snapshot.selection !== 'active' ||
      !isMaskImage(image) ||
      !!snapshot.filterMaskSelection !== (target === 'filters') ||
      (target === 'layer' && image.sniptaleLayerMask) ||
      raster.getTarget()?.identity !== image ||
      !allowed(canvas, image)
    )
      return null;
    const { current } = capture(controller, canvas, image);
    return () => {
      if (!current() || raster.getSnapshot() !== snapshot) return false;
      if (target === 'filters') {
        const previous = image.sniptaleFilterMask;
        void raster.createMask((target, next) => {
          if (
            target !== image ||
            canvas.getActiveObject() !== image ||
            image.sniptaleFilterMask !== previous ||
            (!previous && !image.sniptaleEffects?.some(isListFilter))
          )
            return false;
          return commitFilterMask(
            controller,
            canvas,
            image,
            previous
              ? {
                  ...next,
                  feather: previous.feather,
                  inverted: previous.inverted,
                }
              : next
          );
        });
      } else void raster.createMask(pixelMaskWriter(controller, canvas));
      return true;
    };
  }
  if (target !== 'layer' || selected.length !== 2) return null;
  const image = selected.find(isMaskImage);
  const shape = selected.find((obj) => obj !== image);
  if (
    !image ||
    !shape ||
    image.sniptaleLayerMask ||
    !allowed(canvas, image) ||
    image.parent !== shape.parent ||
    !ownsCompoundMember(canvas, shape) ||
    (!isCompoundObject(shape) && !readCompoundPart(shape))
  )
    return null;
  const { current, collection } = capture(controller, canvas, image, shape);
  return () => {
    if (!current()) return false;
    try {
      const mask = maskFromShape(image, shape);
      if (!mask || !admit(controller, image, mask, shape)) return refuse();
      if (!readLayerMaskAlpha(mask, maskImageBounds(image)).some(Boolean)) return refuse(true);
      if (!current()) return false;
      controller.withHistoryMuted(() => {
        canvas.discardActiveObject();
        collection.remove(shape);
        canvas.setActiveObject(image);
      });
      return commit(controller, canvas, image, mask);
    } catch {
      return refuse();
    }
  };
}

export type LayerMaskActions = NonNullable<ReturnType<typeof getLayerMaskActions>>;

export function getLayerMaskActions(controller: Controller, bake: Bake, id?: string) {
  const canvas = controller.canvas;
  if (!canvas || hasPendingEditorDocumentTransition(canvas)) return null;
  const raster = getEditorRasterRuntime(canvas);
  const editing = raster?.getSnapshot().maskEditing
    ? raster.getTarget()?.identity
    : activeMaskImage(canvas);
  const image = id ? findRasterContentObject(canvas, id) : editing;
  if (!isMaskImage(image) || !image.sniptaleLayerMask || !allowed(canvas, image)) return null;
  const mask = image.sniptaleLayerMask;
  const { current, collection } = capture(controller, canvas, image);
  const edit = () => {
    if (!current()) return false;
    controller.switchToSelectTool();
    if (mask.kind === 'pixel') {
      if (!raster || !mask.enabled) return refuse();
      canvas.setActiveObject(image);
      const started = raster.editMask(image, pixelMaskWriter(controller, canvas));
      controller.syncRuntimeState();
      canvas.requestRenderAll();
      return started || refuse();
    }
    const result = editLayerMask(canvas, image, (next) => admit(controller, image, next));
    controller.syncRuntimeState();
    return result || refuse();
  };
  const change = (settings: Settings) => {
    if (!current()) return false;
    const next = { ...mask, ...settings };
    if (
      mask.inverted === next.inverted &&
      mask.linked === next.linked &&
      mask.enabled === next.enabled &&
      mask.feather === next.feather
    )
      return false;
    if (!validMask(next) || !admit(controller, image, next)) return refuse();
    setImageMask(image, next);
    if (editing === image && next.kind === 'vector')
      editLayerMask(canvas, image, (value) => admit(controller, image, value));
    return commit(controller, canvas, image, next);
  };
  const remove = (detach = false) => {
    if (!current()) return false;
    let shape: FabricObject | undefined;
    if (detach) {
      if (mask.kind === 'pixel') return false;
      try {
        shape = restoreMaskedShape(image, mask.shape);
        controller.prepareObject(shape);
      } catch {
        shape?.dispose();
        return refuse();
      }
    }
    if (!admit(controller, image, null, undefined, shape)) {
      shape?.dispose();
      return refuse();
    }
    controller.withHistoryMuted(() => {
      canvas.discardActiveObject();
      if (shape) collection.insertAt(collection.getObjects().indexOf(image) + 1, shape);
      canvas.setActiveObject(shape ?? image);
    });
    return commit(controller, canvas, image, null);
  };
  const needsEffects = !!image.sniptaleEffects?.some((effect) => effect.enabled);
  const apply = async () => {
    if (!current() || !mask.enabled || needsEffects) return false;
    try {
      await bake(image.sniptaleId!, {
        mask,
        admit: (target, metadata, src) => {
          if (image !== target) return false;
          return canCommitLayerChange(
            controller,
            [image],
            (item) => {
              for (const field of EDITOR_RASTER_BINARY_FIELDS) delete item[field];
              delete item['sniptaleLayerMask'];
              delete item['sniptaleRasterTiles'];
              return [{ ...item, ...metadata, src }];
            },
            image.sniptaleType === 'source-image' ? src : undefined
          );
        },
      });
      return true;
    } catch {
      return refuse();
    }
  };
  const featherPreview = (feather: number) => {
    if (!current()) return;
    return previewMask(canvas, { image, read: () => (current() ? { ...mask, feather } : null) });
  };
  return {
    id: image.sniptaleId!,
    ...(mask.kind === 'pixel' ? { pixel: true } : {}),
    enabled: mask.enabled,
    inverted: mask.inverted,
    feather: mask.feather,
    editing: image === editing,
    edit,
    change,
    remove,
    apply,
    needsEffects,
    current,
    featherPreview,
  };
}
