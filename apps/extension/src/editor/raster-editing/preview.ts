import { FabricImage, Point, util, type Canvas, type FabricObject, type TMat2D } from 'fabric';
import { invalidateImagePlane } from '../objects/image-frame';
import { copyImagePresentation } from '../objects/image-style';
import type { RasterTarget, RasterTargetAdapter } from './adapters';
import type { RasterBrushPreview } from './brush';
import type { PixelBounds } from './contracts';
import { composeRasterPixels, composeRasterRegion, type RasterPixelData } from './pixels';

/** A prepared display resource. Disposal never changes the accepted target. */
interface PreparedRasterPreview {
  object: FabricObject;
  dispose(): void;
}
export interface RasterPreviewOptions {
  adapter?: Pick<RasterTargetAdapter, 'preparePreview' | 'isCurrent'>;
  onError?: (error: unknown) => void;
}
function isImage(object: FabricObject): object is FabricImage {
  return object instanceof FabricImage;
}
function dirtyAncestors(object: FabricObject) {
  object.dirty = true;
  let parent = object.group;
  while (parent) {
    parent.dirty = true;
    parent = parent.group;
  }
}
function positionPreview(image: FabricImage, target: RasterTarget, bounds: PixelBounds) {
  const source = target.geometry.sourceToScene;
  const matrix: TMat2D = [source[0], source[1], source[2], source[3], source[4], source[5]];
  const center = util.transformPoint(
    new Point(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2),
    matrix
  );
  matrix[4] = center.x;
  matrix[5] = center.y;
  const relative = target.identity.group
    ? util.multiplyTransformMatrices(
        util.invertTransform(target.identity.group.calcTransformMatrix()),
        matrix
      )
    : matrix;
  util.applyTransformToObject(image, relative);
  image.set({ cropX: bounds.x, cropY: bounds.y, width: bounds.width, height: bounds.height });
  image.setCoords();
}
function createBitmap(
  canvas: Canvas,
  before: RasterPixelData,
  accepted: FabricImage['_element'] | null
): HTMLCanvasElement {
  const bitmap = canvas.getElement().ownerDocument.createElement('canvas');
  bitmap.width = before.width;
  bitmap.height = before.height;
  const context = bitmap.getContext('2d', { willReadFrequently: accepted !== null });
  if (!context) throw new Error('Raster preview context is unavailable');
  if (accepted) {
    context.drawImage(accepted, 0, 0, before.width, before.height);
    return bitmap;
  }
  const data = context.createImageData(before.width, before.height);
  data.data.set(composeRasterPixels(before));
  context.putImageData(data, 0, 0);
  return bitmap;
}
function patchBitmap(
  bitmap: HTMLCanvasElement,
  draft: RasterBrushPreview,
  before: RasterPixelData,
  accepted: FabricImage['_element'] | null
): boolean {
  const bounds = draft.dirtyBounds;
  if (!bounds || !draft.pixels) return false;
  const context = bitmap.getContext('2d');
  if (!context) return false;
  const { x, y, width, height } = bounds;
  if (!accepted) {
    const data = context.createImageData(width, height);
    data.data.set(draft.pixels);
    context.putImageData(data, x, y);
    return true;
  }
  if (!draft.strokeBounds) return true;
  const sourceWidth = ('naturalWidth' in accepted && accepted.naturalWidth) || accepted.width;
  const sourceHeight = ('naturalHeight' in accepted && accepted.naturalHeight) || accepted.height;
  const sx = sourceWidth / bitmap.width;
  const sy = sourceHeight / bitmap.height;
  context.clearRect(x, y, width, height);
  context.drawImage(accepted, x * sx, y * sy, width * sx, height * sy, x, y, width, height);
  const projected = context.getImageData(x, y, width, height);
  const raw = composeRasterRegion(before, bounds);
  const next = draft.pixels;
  // Approximate just the stroke on the accepted projection. The commit renders the exact stack.
  for (let i = 0; i < next.length; i += 4) {
    const a = i + 3;
    if (
      next[i] === raw[i] &&
      next[i + 1] === raw[i + 1] &&
      next[i + 2] === raw[i + 2] &&
      next[a] === raw[a]
    )
      continue;
    const alpha = next[a]!;
    if (alpha === 0) {
      projected.data.fill(0, i, i + 4);
      continue;
    }
    const baseAlpha = raw[a]!;
    const projectedAlpha = projected.data[a]!;
    const correctedAlpha = Math.min(255, Math.max(0, alpha + projectedAlpha - baseAlpha));
    for (let c = i; c < a; c++) {
      projected.data[c] = next[c]! + (baseAlpha ? projected.data[c]! - raw[c]! : 0);
    }
    projected.data[a] = correctedAlpha;
  }
  context.putImageData(projected, x, y);
  return true;
}
const opacityDrafts = new WeakMap<
  Canvas,
  { image: FabricObject; opacity: number; current: () => boolean }
>();

/** Present a live adjustment without changing the properties read by history and export. */
export function previewImageOpacity(
  canvas: Canvas,
  image: FabricObject,
  opacity: number,
  current: () => boolean
) {
  const draft = { image, opacity, current };
  opacityDrafts.set(canvas, draft);
  canvas.requestRenderAll();
  return () => {
    if (opacityDrafts.get(canvas) !== draft) return;
    opacityDrafts.delete(canvas);
    dirtyAncestors(image);
    canvas.requestRenderAll();
  };
}

function interceptOpacity(canvas: Canvas) {
  const draft = opacityDrafts.get(canvas);
  if (!draft?.current()) return;
  const { image, opacity } = draft;
  const render = image.render;
  image.render = function (ctx) {
    const accepted = this.opacity;
    try {
      if (ctx === canvas.getContext()) this.opacity = opacity;
      render.call(this, ctx);
    } finally {
      this.opacity = accepted;
    }
  };
  return { image, restore: () => (image.render = render) };
}

/** Own native interception, draft resources and cancellation for one Canvas. Other render contexts use accepted pixels. */
export function createRasterPreview(canvas: Canvas, options: RasterPreviewOptions = {}) {
  let binding: {
    target: RasterTarget;
    value: PreparedRasterPreview;
    render: FabricObject['render'];
  } | null = null;
  let source: {
    target: RasterTarget;
    bitmap: HTMLCanvasElement;
    accepted: FabricImage['_element'] | null;
  } | null = null;
  let pendingRefresh: { target: RasterTarget; bitmap: HTMLCanvasElement } | null = null;
  let native = false,
    disposed = false,
    sequence = 0,
    abort: AbortController | null = null;
  const originalCanvasRender = canvas.renderCanvas;
  canvas.renderCanvas = function (context, objects) {
    native = context === canvas.getContext();
    const flags: Array<readonly [FabricObject, boolean]> = [];
    const opacity = native && !binding ? interceptOpacity(canvas) : undefined;
    const target = binding?.target.identity ?? opacity?.image;
    if (target) {
      dirtyAncestors(target);
      let ancestor = native ? target.group : undefined;
      while (ancestor) {
        flags.push([ancestor, ancestor.objectCaching]);
        ancestor.objectCaching = false;
        ancestor = ancestor.group;
      }
    }
    try {
      return originalCanvasRender.call(this, context, objects);
    } finally {
      opacity?.restore();
      for (const [object, value] of flags) {
        object.objectCaching = value;
        object.dirty = true;
      }
      native = false;
    }
  };
  function clear() {
    pendingRefresh = null;
    sequence++;
    abort?.abort();
    abort = null;
    if (binding) {
      binding.target.identity.render = binding.render;
      dirtyAncestors(binding.target.identity);
      delete binding.value.object.group;
      binding.value.dispose();
      binding = null;
    }
    source = null;
    canvas.requestRenderAll();
  }
  function install(target: RasterTarget, value: PreparedRasterPreview) {
    if (disposed) {
      value.dispose();
      return;
    }
    clear();
    const accepted = target.identity,
      render = accepted.render;
    binding = { target, value, render };
    if (accepted.group) value.object.group = accepted.group;
    else delete value.object.group;
    value.object.canvas = canvas;
    accepted.render = function (context) {
      if (native) value.object.render(context);
      else render.call(this, context);
    };
    dirtyAncestors(accepted);
    canvas.requestRenderAll();
  }
  function ensureBitmap(target: RasterTarget, before: RasterPixelData) {
    if (source?.target === target) return source;
    const identity = target.identity;
    const accepted =
      target.kind !== 'background' &&
      isImage(identity) &&
      identity.sniptaleEffects?.some((effect) => effect.enabled)
        ? identity.getElement()
        : null;
    const bitmap = createBitmap(canvas, before, accepted);
    if (target.kind === 'background' && options.adapter) {
      clear();
    } else {
      const image = new FabricImage(bitmap, {
        objectCaching: false,
        opacity: identity.opacity,
        selectable: false,
        evented: false,
      });
      positionPreview(image, target, target.geometry.crop);
      if (target.kind !== 'background') copyImagePresentation(identity, image);
      install(target, { object: image, dispose: () => image.dispose() });
    }
    source = { target, bitmap, accepted };
    return source;
  }
  function prepareBackground(target: RasterTarget, bitmap: HTMLCanvasElement) {
    const adapter = options.adapter;
    if (!adapter) return;
    const revision = ++sequence;
    abort?.abort();
    abort = new AbortController();
    const signal = abort.signal;
    void adapter.preparePreview(target, bitmap, signal).then(
      (value) => {
        if (!value) return;
        if (
          disposed ||
          signal.aborted ||
          revision !== sequence ||
          source?.target !== target ||
          !adapter.isCurrent(target)
        ) {
          value.dispose();
          return;
        }
        install(target, value);
        source = { target, bitmap, accepted: null };
      },
      (error) => {
        if (!signal.aborted && revision === sequence) options.onError?.(error);
      }
    );
  }
  const removeBefore = canvas.on('before:render', ({ ctx }) => {
    if (ctx !== canvas.getContext() || !pendingRefresh) return;
    const pending = pendingRefresh;
    pendingRefresh = null;
    if (source?.target !== pending.target) return;
    if (pending.target.kind === 'background') prepareBackground(pending.target, pending.bitmap);
  });
  return {
    install,
    clear,
    pixels(target: RasterTarget, before: RasterPixelData, draft: RasterBrushPreview) {
      if (disposed || !draft.dirtyBounds || !draft.pixels) return;
      const { bitmap, accepted } = ensureBitmap(target, before);
      if (!patchBitmap(bitmap, draft, before, accepted)) return;
      if (binding?.target === target) invalidateImagePlane(binding.value.object);
      if (target.kind === 'background' && options.adapter) {
        sequence++;
        abort?.abort();
        abort = null;
        pendingRefresh = { target, bitmap };
      }
      dirtyAncestors(target.identity);
      canvas.requestRenderAll();
    },
    expandSource(target: RasterTarget) {
      if (
        binding?.target !== target ||
        !isImage(binding.value.object) ||
        target.kind === 'background'
      )
        return;
      positionPreview(binding.value.object, target, {
        x: 0,
        y: 0,
        width: target.geometry.width,
        height: target.geometry.height,
      });
      dirtyAncestors(target.identity);
      canvas.requestRenderAll();
    },
    dispose() {
      if (disposed) return;
      clear();
      disposed = true;
      opacityDrafts.delete(canvas);
      removeBefore();
      canvas.renderCanvas = originalCanvasRender;
    },
  };
}
