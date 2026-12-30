import type {
  RenderCanvasLease,
  RenderResources,
} from '../../features/video/composition/canvas/render-resources';
import { PreviewRenderResourceError } from './preview-render-resources';
import { resolveQuickEditShadow } from '../../features/video/review/advanced/shadow';
import type { QuickEditBackgroundSettings } from '../../features/video/review/advanced/types';
import type { QuickEditRect } from '../../features/video/review/advanced/scene';

/** Shadow storage stays in original scene coordinates, independently of camera projection. */
export function reviewSpatialSourceRect(args: {
  output: { width: number; height: number };
  window: QuickEditRect;
  background: QuickEditBackgroundSettings;
  sceneScale?: number;
}): QuickEditRect {
  const shadow = resolveQuickEditShadow(args.background, args.sceneScale ?? 1);
  if (!shadow) return { x: 0, y: 0, width: args.output.width, height: args.output.height };
  const margin = Math.max(1, shadow.blur * 4);
  const x = Math.floor(Math.min(0, args.window.x - margin)) - 2;
  const y = Math.floor(Math.min(0, args.window.y - margin)) - 2;
  const right =
    Math.ceil(Math.max(args.output.width, args.window.x + args.window.width + margin)) + 2;
  const bottom =
    Math.ceil(Math.max(args.output.height, args.window.y + args.window.height + margin)) + 2;
  return { x, y, width: right - x, height: bottom - y };
}

/** Clip out the entire window so the caster never becomes a backing plate. */
export function drawReviewSceneShadow(
  context: CanvasRenderingContext2D,
  background: QuickEditBackgroundSettings,
  window: QuickEditRect,
  radius: number,
  scale = 1,
  rasterScale = 1
) {
  const shadow = resolveQuickEditShadow(background, scale);
  if (!shadow) return;
  const margin = Math.max(1, shadow.blur * 4);
  const corner = Math.min(radius, window.width / 2, window.height / 2);
  context.save();
  context.beginPath();
  context.rect(
    window.x - margin,
    window.y - margin,
    window.width + margin * 2,
    window.height + margin * 2
  );
  context.roundRect(window.x, window.y, window.width, window.height, corner);
  context.clip('evenodd');
  context.shadowColor = shadow.color;
  // Canvas shadow blur is measured in physical pixels and is not scaled by its transform.
  context.shadowBlur = shadow.blur * rasterScale;
  context.shadowOffsetX = 0;
  context.shadowOffsetY = 0;
  context.globalAlpha *= shadow.opacity;
  context.fillStyle = '#000000';
  context.beginPath();
  context.roundRect(window.x, window.y, window.width, window.height, corner);
  context.fill();
  context.restore();
}

type ShadowBacking = { width: number; height: number };
type WindowShadow = {
  background: QuickEditBackgroundSettings;
  window: QuickEditRect;
  radius: number;
  scale: number;
  rasterScale: number;
};

/** Only an untransformed, full-size, opaque base can replace both draws 1:1. */
function solidShadowKey(
  context: CanvasRenderingContext2D,
  backing: ShadowBacking,
  args: WindowShadow
) {
  const { background, window, radius, scale, rasterScale } = args;
  if (!background.enabled || background.type !== 'solid' || background.motion) return null;
  const shadow = background.layout.shadow;
  if (
    !shadow ||
    shadow.intensity <= 0 ||
    context.canvas.width !== backing.width ||
    context.canvas.height !== backing.height ||
    context.globalAlpha !== 1 ||
    context.globalCompositeOperation !== 'source-over' ||
    context.filter !== 'none' ||
    context.shadowBlur ||
    context.shadowOffsetX ||
    context.shadowOffsetY ||
    !context.getTransform().isIdentity
  )
    return null;
  return JSON.stringify([
    background.color,
    shadow.color,
    shadow.intensity,
    window.x,
    window.y,
    window.width,
    window.height,
    radius,
    scale,
    rasterScale,
  ]);
}

/** One optional RGBA surface per prepared export. It never contains a video or overlay pixel. */
export function createReviewExportShadowCache(
  resources: RenderResources,
  backing: ShadowBacking,
  background: QuickEditBackgroundSettings
) {
  const bytes = backing.width * backing.height * 4;
  if (
    bytes > 16 * 1024 * 1024 ||
    !background.enabled ||
    background.type !== 'solid' ||
    background.motion ||
    !resolveQuickEditShadow(background)
  )
    return undefined;

  let previous: string | null = null;
  let cached: RenderCanvasLease | undefined;
  let retired = false;
  function clear() {
    previous = null;
    cached?.canvas.removeEventListener('contextlost', clear);
    cached?.release();
    cached = undefined;
  }
  function acquire() {
    try {
      return resources.canvas('export-window-shadow', backing);
    } catch (error) {
      if (!(error instanceof PreviewRenderResourceError)) throw error;
      retired = true;
      return undefined;
    }
  }
  return {
    bytes,
    draw(
      context: CanvasRenderingContext2D,
      args: WindowShadow,
      paint: (target: CanvasRenderingContext2D) => void
    ) {
      if (retired) return false;
      const key = solidShadowKey(context, backing, args);
      if (key === null || key !== previous || cached?.context.isContextLost()) {
        clear();
        previous = key;
        return false;
      }
      // A moving window never requests a surface until two consecutive draws agree.
      if (!cached) {
        const lease = acquire();
        if (!lease) return false;
        try {
          paint(lease.context);
          lease.canvas.addEventListener('contextlost', clear);
          cached = lease;
        } finally {
          if (!cached) lease.release();
        }
      }
      if (cached.context.isContextLost()) {
        clear();
        return false;
      }
      context.drawImage(cached.canvas, 0, 0);
      return true;
    },
    clear,
    dispose() {
      retired = true;
      clear();
    },
  };
}
