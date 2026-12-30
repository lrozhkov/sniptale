import { layerMaskPreviews } from '../../objects/layer-mask';
import { isMaskImage } from '../../document/canvas-surface/layer-mask-transform';
import { isManagedBackgroundObject } from '../background/identity';
import { isBlurObject } from '../../objects/annotation/blur/object/identity';
import type { Canvas } from 'fabric';
import { FabricImage, Group, type FabricObject } from 'fabric';
import type { EditorLayerChild, EditorLayerItem } from '../../../features/editor/document/types';
import {
  createObjectLabel,
  getEditorObjectTypeLabel,
  isSourceObject,
  isBrowserFrameObject,
  isTransparentColor,
  isUserObject,
} from '../../document/model';

function resolveLayerPreviewColor(object: FabricObject): string | null {
  if (object.sniptaleBackgroundMode === 'color' && object.sniptaleBackgroundColor) {
    return object.sniptaleBackgroundColor;
  }

  if (typeof object.fill === 'string' && object.fill.trim().length > 0) {
    return object.fill;
  }

  return typeof object.stroke === 'string' && object.stroke.trim().length > 0
    ? object.stroke
    : null;
}

function isTransparentPreview(object: FabricObject): boolean {
  const color = resolveLayerPreviewColor(object);
  return isSourceObject(object) || object.sniptaleType === 'image' || isTransparentColor(color);
}

export function findObjectById(canvas: Canvas | null, id: string): FabricObject | undefined {
  return canvas?.getObjects?.().find((object) => object.sniptaleId === id);
}

function allowsRasterContent(object: FabricObject): boolean {
  return (
    object.sniptaleContentLocked !== true &&
    (object.sniptaleLocked !== true || object.sniptaleContentLocked === false)
  );
}

function imageComposition(object: FabricObject, blocked = false) {
  if (
    blocked ||
    object.visible === false ||
    isManagedBackgroundObject(object) ||
    !allowsRasterContent(object) ||
    !(object instanceof FabricImage) ||
    (object.sniptaleType !== 'image' && object.sniptaleType !== 'source-image')
  )
    return {};
  return {
    composition: {
      mode: object.globalCompositeOperation ?? 'source-over',
      opacity: object.sniptaleImageOpacity ?? object.opacity ?? 1,
    },
  };
}

/** Resolve content access without changing the object's position locks. */
export function findRasterContentObject(canvas: Canvas | null, id: string): FabricObject | null {
  const visit = (objects: FabricObject[], blocked: boolean): FabricObject | null => {
    for (const object of objects) {
      const hidden = blocked || object.visible === false;
      if (object.sniptaleId === id) {
        const supported =
          (object instanceof FabricImage &&
            (object.sniptaleType === 'image' || object.sniptaleType === 'source-image')) ||
          (isManagedBackgroundObject(object) && object.sniptaleBackgroundMode === 'image');
        return supported && !hidden && allowsRasterContent(object) ? object : null;
      }
      if (object instanceof Group) {
        const found = visit(
          object.getObjects(),
          hidden || object.sniptaleLocked === true || object.sniptaleContentLocked === true
        );
        if (found) return found;
      }
    }
    return null;
  };
  return visit(canvas?.getObjects?.() ?? [], false);
}

export function getLayerObjects(canvas: Canvas | null): FabricObject[] {
  return (canvas?.getObjects?.() ?? []).filter(
    (object) => isUserObject(object) && !isBrowserFrameObject(object)
  );
}

export function getSourceObject(canvas: Canvas | null): FabricObject | undefined {
  return getLayerObjects(canvas).find(isSourceObject);
}

export function getObjectDimensions(object: FabricObject): { width: number; height: number } {
  return {
    width: Math.max(1, Math.round(object.getScaledWidth())),
    height: Math.max(1, Math.round(object.getScaledHeight())),
  };
}

export function collectLayers(canvas: Canvas | null): EditorLayerItem[] {
  const hasBrowserWindow = (canvas?.getObjects?.() ?? []).some(isBrowserFrameObject);
  const activeIds = new Set(
    (canvas?.getActiveObjects?.() ?? []).map((object) => object.sniptaleId)
  );
  const selectedCount = activeIds.size;
  const maskDetails = (object: FabricObject, blocked = false) => {
    const value = object.sniptaleLayerMask;
    if (!value || !isMaskImage(object)) return {};
    const active = canvas?.getActiveObject?.();
    const { enabled, linked } = value;
    const { content, mask } = layerMaskPreviews(object, value);
    return {
      layerMask: {
        enabled,
        linked,
        content,
        mask,
        editable: !blocked && object.visible !== false && allowsRasterContent(object),
        editing:
          active?.sniptaleType === 'compound-shape' &&
          !active.sniptaleCompoundShape &&
          active.sniptaleId === object.sniptaleId,
      },
    };
  };
  const compoundChildren = (
    object: FabricObject,
    blocked = false
  ): EditorLayerChild[] | undefined =>
    object.sniptaleCompoundShape?.parts
      .slice()
      .reverse()
      .map((part) => ({
        id: part.id,
        name: part.name,
        type: 'shape',
        typeLabel: getEditorObjectTypeLabel('shape'),
        selected: activeIds.has(part.id),
        locked: blocked || !!object.sniptaleLocked || !!object.sniptaleContentLocked,
        visible: object.visible !== false,
        compoundPart: true,
      }));
  const collectChildren = (group: Group, ancestorBlocked = false): EditorLayerChild[] => {
    const blocked =
      ancestorBlocked ||
      group.visible === false ||
      group.sniptaleLocked === true ||
      group.sniptaleContentLocked === true;
    return group
      .getObjects()
      .slice()
      .reverse()
      .map((child) => {
        const children =
          child instanceof Group && child.sniptaleType === 'group'
            ? collectChildren(child, blocked)
            : compoundChildren(child, blocked);
        return {
          ...imageComposition(child, blocked),
          ...maskDetails(child, blocked),
          effects: (child.sniptaleEffects ?? []).map((effect) => ({ ...effect })),
          id: child.sniptaleId ?? crypto.randomUUID(),
          name: child.sniptaleLabel ?? getEditorObjectTypeLabel(child.sniptaleType ?? 'image'),
          type: child.sniptaleType ?? 'image',
          typeLabel: getEditorObjectTypeLabel(child.sniptaleType ?? 'image'),
          selected: Boolean(child.sniptaleId && activeIds.has(child.sniptaleId)),
          locked: Boolean(group.sniptaleLocked || child.sniptaleLocked),
          visible: group.visible !== false && child.visible !== false,
          containsSelection:
            children?.some((member) => member.selected || member.containsSelection) ?? false,
          ...(children ? { groupChildren: children } : {}),
        };
      });
  };
  function groupDetails(group: Group) {
    const groupChildren = collectChildren(group);
    return {
      groupSize: groupChildren.length,
      containsSelection: groupChildren.some((child) => child.selected || child.containsSelection),
      groupChildren,
    };
  }
  function nestedDetails(object: FabricObject) {
    if (object instanceof Group && object.sniptaleType === 'group') return groupDetails(object);
    const children = compoundChildren(object);
    return children
      ? { groupChildren: children, containsSelection: children.some((child) => child.selected) }
      : {};
  }
  return getLayerObjects(canvas)
    .slice()
    .reverse()
    .map((object) => ({
      ...imageComposition(object),
      ...maskDetails(object),
      effectCount: object.sniptaleEffects?.length ?? 0,
      effects: (object.sniptaleEffects ?? []).map((effect) => ({ ...effect })),
      id: object.sniptaleId ?? crypto.randomUUID(),
      immutable: Boolean(object.sniptaleType === 'source-image'),
      reorderable: hasBrowserWindow && isSourceObject(object),
      type: object.sniptaleType ?? 'image',
      previewColor: resolveLayerPreviewColor(object),
      previewDataUrl: null,
      previewTransparent: isTransparentPreview(object),
      raster:
        object.sniptaleType === 'image' ||
        object.sniptaleType === 'source-image' ||
        (isManagedBackgroundObject(object) && object.sniptaleBackgroundMode === 'image'),
      ...(object.sniptaleType === 'blur' ? { rasterizable: !isBlurObject(object) } : {}),
      name:
        hasBrowserWindow && isSourceObject(object)
          ? getEditorObjectTypeLabel('browser-frame')
          : (object.sniptaleLabel ?? createObjectLabel(object.sniptaleType ?? 'image', 1)),
      locked: Boolean(object.sniptaleLocked),
      selected: Boolean(object.sniptaleId && activeIds.has(object.sniptaleId)),
      selectedCount,
      typeLabel:
        hasBrowserWindow && isSourceObject(object)
          ? getEditorObjectTypeLabel('browser-frame')
          : getEditorObjectTypeLabel(object.sniptaleType ?? 'image'),
      ...nestedDetails(object),
      visible: object.visible !== false,
    }));
}
