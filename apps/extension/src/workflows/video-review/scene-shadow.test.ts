import { createReviewExportShadowCache } from './scene-shadow';
import { PreviewRenderResourceError } from './preview-render-resources';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { expect, it, vi } from 'vitest';
import { computeQuickEditSceneLayout } from '../../features/video/review/advanced/scene';

it.each([
  ['fixed', 1],
  ['follow-video', 1],
  ['fixed', 0.5],
] as const)(
  'draws one exterior-only shadow with %s zoom at raster scale %s',
  async (zoomBehavior, rasterScale) => {
    const { drawReviewSceneShadow } = await import('./scene-shadow');
    const { computeQuickEditSceneCamera } =
      await import('../../features/video/review/advanced/scene');
    const background = {
      enabled: true,
      type: 'solid',
      color: '#ffffffff',
      zoomBehavior,
      layout: { padding: 40, cornerRadius: 24, shadow: { intensity: 60, color: '#47556980' } },
    } as const;
    const layout = computeQuickEditSceneLayout({
      source: { width: 640, height: 360 },
      output: { width: 640, height: 426 },
      background,
      windowHeader: { ...DEFAULT_WINDOW_HEADER, kind: 'browser' as const, title: '' },
      camera: { scale: 2, centerX: 0.4, centerY: 0.5 },
    });
    const motion = computeQuickEditSceneCamera(layout, background);
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      clip: vi.fn(),
      fill: vi.fn(),
      globalAlpha: 1,
    };
    drawReviewSceneShadow(
      context as unknown as CanvasRenderingContext2D,
      background,
      motion.windowClip,
      24 * motion.scale,
      0.5 * motion.scale,
      rasterScale
    );
    expect(context.clip).toHaveBeenCalledWith('evenodd');
    expect(context.roundRect).toHaveBeenCalledWith(
      motion.windowClip.x,
      motion.windowClip.y,
      motion.windowClip.width,
      motion.windowClip.height,
      Math.min(24 * motion.scale, motion.windowClip.width / 2, motion.windowClip.height / 2)
    );
    expect(context).toMatchObject({
      shadowColor: '#47556980',
      shadowBlur: 22.5 * motion.scale * rasterScale,
      globalAlpha: 0.6,
      shadowOffsetX: 0,
      shadowOffsetY: 0,
    });
    expect(context.restore).toHaveBeenCalledOnce();
  }
);

it('preserves the shadow contract when resolving scaled export layout', async () => {
  const { resolveReviewSceneOutput } = await import('./render-settings');
  const { VideoResolutionPreset } = await import('@sniptale/runtime-contracts/video/types/types');
  const shadow = { intensity: 40, color: '#ffffff00' };
  const background = {
    enabled: true,
    type: 'solid',
    color: '#ffffffff',
    layout: { padding: 40, cornerRadius: 24, shadow },
  } as const;
  const output = resolveReviewSceneOutput(
    { width: 1920, height: 1080 },
    { background },
    VideoResolutionPreset.P720
  );
  expect(output.scale).toBeCloseTo(2 / 3);
  expect(output.background.enabled && output.background.layout.shadow).toEqual(shadow);
});

it('pads the original scene for the full scaled shadow envelope with asymmetric integer bounds', async () => {
  const { reviewSpatialSourceRect } = await import('./scene-shadow');
  const output = { width: 641, height: 401 };
  const window = { x: -3.25, y: 12.5, width: 620.5, height: 360.25 };
  const background = {
    enabled: true,
    type: 'solid',
    color: '#ffffffff',
    layout: { padding: 4, cornerRadius: 12, shadow: { intensity: 80, color: '#000000ff' } },
  } as const;
  expect(reviewSpatialSourceRect({ output, window, background, sceneScale: 0.5 })).toEqual({
    x: -126,
    y: -110,
    width: 866,
    height: 605,
  });
  expect(
    reviewSpatialSourceRect({ output, window, background: { enabled: false }, sceneScale: 8 })
  ).toEqual({ x: 0, y: 0, ...output });
  expect(
    reviewSpatialSourceRect({
      output,
      window,
      background: {
        ...background,
        layout: { ...background.layout, shadow: { ...background.layout.shadow, intensity: 0 } },
      },
    })
  ).toEqual({ x: 0, y: 0, ...output });
});

it('reads no-shadow dimensions from canvas-style inherited accessors', async () => {
  const { reviewSpatialSourceRect } = await import('./scene-shadow');
  class CanvasSize {
    get width() {
      return 641;
    }
    get height() {
      return 401;
    }
  }
  expect(
    reviewSpatialSourceRect({
      output: new CanvasSize(),
      window: { x: 4, y: 4, width: 633, height: 393 },
      background: { enabled: false },
    })
  ).toEqual({ x: 0, y: 0, width: 641, height: 401 });
});

const size = { width: 640, height: 360 };
const solid = {
  enabled: true,
  type: 'solid',
  color: '#315f7dff',
  layout: { padding: 38, cornerRadius: 16, shadow: { color: '#181828cc', intensity: 55 } },
} as const;
const geometry = {
  background: solid,
  window: { x: 38, y: 38, width: 564, height: 284 },
  radius: 16,
  scale: 1,
  rasterScale: 1,
};

function shadowContext() {
  const canvas = Object.assign(new EventTarget(), size) as HTMLCanvasElement;
  return {
    canvas,
    drawImage: vi.fn(),
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    filter: 'none',
    getTransform: () => ({ isIdentity: true }),
    isContextLost: vi.fn(() => false),
  } as unknown as CanvasRenderingContext2D;
}

function shadowFixture() {
  const targets: ReturnType<typeof shadowContext>[] = [];
  const release = vi.fn();
  const canvas = vi.fn(() => {
    const context = shadowContext();
    targets.push(context);
    return { canvas: context.canvas, context, release };
  });
  const resources = { canvas, bytes: vi.fn() };
  const cache = createReviewExportShadowCache(resources, size, solid)!;
  return { resources, cache, targets, release, context: shadowContext(), paint: vi.fn() };
}

it('retains one export base only for repeating geometry within the scene and releases on loss', () => {
  const { resources, cache, targets, release, context, paint } = shadowFixture();
  const draw = () => cache.draw(context, geometry, paint);
  expect(cache.bytes).toBe(640 * 360 * 4);
  expect(draw()).toBe(false);
  expect(resources.canvas).not.toHaveBeenCalled();
  expect(draw()).toBe(true);
  expect(draw()).toBe(true);
  expect(resources.canvas).toHaveBeenCalledExactlyOnceWith('export-window-shadow', size);
  expect(paint).toHaveBeenCalledExactlyOnceWith(targets[0]);
  expect(context.drawImage).toHaveBeenCalledTimes(2);
  expect(context.drawImage).toHaveBeenCalledWith(targets[0]!.canvas, 0, 0);
  targets[0]!.canvas.dispatchEvent(new Event('contextlost'));
  expect(release).toHaveBeenCalledOnce();
  expect(draw()).toBe(false);
  expect(draw()).toBe(true);
  expect(paint).toHaveBeenCalledTimes(2);
  expect(context.drawImage).toHaveBeenLastCalledWith(targets[1]!.canvas, 0, 0);
  cache.dispose();
  cache.dispose();
  expect(release).toHaveBeenCalledTimes(2);
  expect(draw()).toBe(false);
  const next = createReviewExportShadowCache(resources, size, solid)!;
  expect(next.draw(context, geometry, paint)).toBe(false);
  next.dispose();
});

it('invalidates the base on paint, window, scale or raster changes and leaves the target untouched', () => {
  const { cache, release, context, paint } = shadowFixture();
  const changed: Parameters<typeof cache.draw>[1][] = [
    { ...geometry, background: { ...solid, color: '#765432ff' } },
    ...[{ intensity: 10 }, { color: '#ff00ffff' }].map((change) => ({
      ...geometry,
      background: {
        ...solid,
        layout: { ...solid.layout, shadow: { ...solid.layout.shadow, ...change } },
      },
    })),
    { ...geometry, background: { enabled: false } },
    { ...geometry, radius: 12 },
    { ...geometry, scale: 0.5 },
    { ...geometry, rasterScale: 0.5 },
    ...[{ x: 30 }, { y: 28 }, { width: 520 }, { height: 240 }].map((change) => ({
      ...geometry,
      window: { ...geometry.window, ...change },
    })),
  ];
  for (const [i, other] of changed.entries()) {
    expect(cache.draw(context, geometry, paint)).toBe(false);
    expect(cache.draw(context, geometry, paint)).toBe(true);
    expect(cache.draw(context, other, paint)).toBe(false);
    expect(release).toHaveBeenCalledTimes(i + 1);
    expect(context.drawImage).toHaveBeenCalledTimes(i + 1);
  }
  expect(cache.draw(context, geometry, paint)).toBe(false);
  expect(cache.draw(context, geometry, paint)).toBe(true);
  context.canvas.width++;
  expect(cache.draw(context, geometry, paint)).toBe(false);
  context.canvas.width--;
  context.globalAlpha = 0.5;
  expect(cache.draw(context, geometry, paint)).toBe(false);
  expect(cache.draw(context, geometry, paint)).toBe(false);
  cache.dispose();
});

it('keeps the ordinary draw after optional allocation refusal and releases a failed paint', () => {
  const { resources, cache, release, context, paint } = shadowFixture();
  expect(
    createReviewExportShadowCache(resources, { width: 3840, height: 2160 }, solid)
  ).toBeUndefined();
  expect(createReviewExportShadowCache(resources, size, { enabled: false })).toBeUndefined();
  resources.canvas.mockImplementationOnce(() => {
    throw new PreviewRenderResourceError();
  });
  expect(cache.draw(context, geometry, paint)).toBe(false);
  expect(cache.draw(context, geometry, paint)).toBe(false);
  expect(cache.draw(context, geometry, paint)).toBe(false);
  expect(resources.canvas).toHaveBeenCalledOnce();
  expect(paint).not.toHaveBeenCalled();
  cache.dispose();
  const next = createReviewExportShadowCache(resources, size, solid)!;
  const fail = new Error('paint failed');
  paint.mockImplementationOnce(() => {
    throw fail;
  });
  expect(next.draw(context, geometry, paint)).toBe(false);
  expect(() => next.draw(context, geometry, paint)).toThrow(fail);
  expect(release).toHaveBeenCalledOnce();
  expect(context.drawImage).not.toHaveBeenCalled();
  next.dispose();
  expect(release).toHaveBeenCalledOnce();
});
