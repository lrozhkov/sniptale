import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import { compoundBoundary } from './compound-geometry';
import { isCompoundEnvelope, isCompoundShape, isCompoundLabel } from './compound-shape';
import { isLayerMask, layerMaskBoundary, MAX_LAYER_MASK_PIXELS } from './layer-mask';

function isMaskOwner(value: Record<string, unknown>, root: boolean) {
  const role = value['sniptaleRole'];
  const type = value['sniptaleType'];
  return (
    typeof value['type'] === 'string' &&
    value['type'].toLowerCase() === 'image' &&
    isCompoundLabel(value['sniptaleId']) &&
    value['objects'] === undefined &&
    ((type === 'image' && role === 'annotation') ||
      (root && type === 'source-image' && role === 'source'))
  );
}

/** Admit the entire identity closure before rendering or staging any resources. */
export function inspectCanvasContent(canvas: unknown) {
  // The canvas envelope is outside the Fabric tree. Each root object starts at depth zero.
  const pending = [{ value: canvas, depth: -1, allowed: false }];
  const ids = new Set<string>();
  let hasCompounds = false;
  let hasMasks = false;
  let hasFilterMasks = false;
  let remainingMaskPixels = MAX_LAYER_MASK_PIXELS;
  const budget = { remaining: 20000 };
  let nodes = 0;
  let duplicate = false;
  while (pending.length) {
    const { value, depth, allowed } = pending.pop()!;
    if (depth >= 0) nodes++;
    if (nodes > 20_000 || depth > 40) return null;
    if (!isRecord(value)) continue;
    const id = value['sniptaleId'];
    if (typeof id === 'string') {
      if (ids.has(id)) duplicate = true;
      ids.add(id);
    }
    const shape = value['sniptaleCompoundShape'];
    if (shape !== undefined || value['sniptaleType'] === 'compound-shape') {
      if (!allowed || !isCompoundEnvelope(value) || !isCompoundShape(shape)) return null;
      for (const part of shape.parts) {
        if (ids.has(part.id)) return null;
        ids.add(part.id);
      }
      if (!compoundBoundary(shape, budget)?.length) return null;
      hasCompounds = true;
    }
    for (const key of ['sniptaleLayerMask', 'sniptaleFilterMask']) {
      if (!(key in value)) continue;
      const mask = value[key];
      if (!allowed || !isMaskOwner(value, depth === 0) || !isLayerMask(mask)) return null;
      if (key === 'sniptaleFilterMask') {
        if (!mask.linked) return null;
        hasFilterMasks = true;
      }
      if (mask.kind === 'pixel') {
        const { width, height } = mask.shape.bitmap;
        remainingMaskPixels -= width * height;
        if (remainingMaskPixels < 0) return null;
      } else {
        const { shape: outline } = mask;
        const members = 'compound' in outline ? [outline, ...outline.compound.parts] : [outline];
        for (const member of members) {
          if (ids.has(member.id)) return null;
          ids.add(member.id);
        }
        if (!layerMaskBoundary(outline, budget)?.length) return null;
      }
      hasMasks = true;
    }
    const children = value['objects'];
    if (Array.isArray(children)) {
      if (nodes + pending.length + children.length > 20_000) return null;
      const group =
        allowed &&
        value['sniptaleType'] === 'group' &&
        typeof value['type'] === 'string' &&
        value['type'].toLowerCase() === 'group';
      for (const child of children)
        pending.push({ value: child, depth: depth + 1, allowed: depth === -1 || group });
    }
    if (value['clipPath'] !== undefined)
      pending.push({ value: value['clipPath'], depth: depth + 1, allowed: false });
  }
  if (duplicate && (hasCompounds || hasMasks)) return null;
  return {
    hasCompounds,
    hasMasks,
    hasFilterMasks,
    hasPixelMasks: remainingMaskPixels < MAX_LAYER_MASK_PIXELS,
  };
}

export function acceptsCanvasVersion(canvas: unknown, version: unknown) {
  const content = inspectCanvasContent(canvas);
  if (!content) return false;
  if (content.hasFilterMasks) return version === 8;
  if (content.hasPixelMasks) return version === 7;
  if (content.hasMasks) return version === 6;
  if (content.hasCompounds) return version === 5;
  return version === 2 || version === 3 || version === 4;
}
