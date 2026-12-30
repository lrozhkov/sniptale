import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { createQuickEditSpotlight } from '../../features/video/project/scene/focus-appearance';
import { expect, it, vi } from 'vitest';
import { drawReviewSceneOverlays } from './render-scene-overlays';
import { drawSceneSpotlights } from '../../features/video/composition/draw/spotlight';
import {
  computeQuickEditSceneLayout,
  computeQuickEditSpatialRasterLayout,
  computeQuickEditSpatialWindow,
} from '../../features/video/review/advanced/scene';
import { quickEditSpatialTargetCamera } from '../../features/video/review/advanced/spatial';
import { DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE } from '../../features/video/project/motion/spatial';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import type { ReviewSpatialRenderer } from '../../features/video/composition/canvas/spatial-renderer';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import * as annotationText from '../../features/video/composition/draw/annotation-text';
import * as cursorPaint from '../../features/video/project/cursor-motion/paint';
vi.mock('../../features/video/composition/draw/spotlight', () => ({
  drawSceneSpotlights: vi.fn(),
}));
vi.mock('./render-click-animation', () => ({ drawReviewClicks: vi.fn() }));
vi.mock('../../features/video/composition/draw/border', () => ({ drawSceneBorders: vi.fn() }));
vi.mock('./scene-frame', async (original) => ({
  ...(await original<typeof import('./scene-frame')>()),
  drawReviewSceneComments: vi.fn(),
}));

it.each([
  [false, false, false],
  [true, false, false],
  [true, true, false],
  [true, true, true],
] as const)(
  'clips content before viewport annotations with projection=%s, blending=%s, track=%s',
  (spatial, blended, track) => {
    const events: string[] = [];
    const bitmap = { width: 20, height: 10, close: vi.fn() };
    const context = (role: string) =>
      ({
        resetTransform: vi.fn(),
        clearRect: vi.fn(),
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        rect: vi.fn(),
        roundRect: vi.fn(),
        clip: vi.fn(() => events.push(`clip-${role}`)),
        translate: vi.fn(),
        rotate: vi.fn(),
        drawImage: vi.fn(() => events.push(`annotation-${role}`)),
      }) as unknown as CanvasRenderingContext2D;
    const main = context('main'),
      overlay = context('overlay');
    const canvas = { width: 800, height: 450 } as HTMLCanvasElement;
    const background = { enabled: false as const };
    const region = {
      ...createQuickEditZoomRegion({ id: 'annotation-zoom', at: 0 }),
      transform: { scale: 2, centerX: 0.4, centerY: 0.5 },
      perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: spatial, rotateY: 30 },
    };
    const layout = computeQuickEditSceneLayout({
      output: canvas,
      source: canvas,
      background,
      camera: quickEditSpatialTargetCamera(region),
    });
    const instance: ReviewAnnotationEffect = {
      id: 'content',
      snapshotId: 'effect:test',
      start: 0,
      end: 1,
      enabled: true,
      attachment: 'content',
      order: 0,
      controls: {},
      transform: { x: 0.2, y: 0.3, width: 0.4, height: 0.1, rotation: 0.2 },
    };
    const renderer: ReviewSpatialRenderer = {
      validateSizes: vi.fn(),
      surface: vi.fn(() => ({ canvas, context: overlay })),
      draw: vi.fn(() => {
        events.push('projection');
        if (blended)
          expect(main.globalCompositeOperation).toBe(
            events.length === 3 ? 'multiply' : events.length === 6 ? 'screen' : 'difference'
          );
      }),
      dispose: vi.fn(),
    };
    drawReviewSceneOverlays({
      scene: { canvas, layout, background, image: null, sample: { draw: vi.fn() } },
      renderer,
      projectTrackGraphics: track,
      context: main,
      canvas,
      spotlightScratch: null,
      regions: [{ ...region, spotlight: createQuickEditSpotlight() }],
      globalResultTime: 0.5,
      cameraScale: 2,
      sourceWidth: 800,
      annotationFrames: [
        {
          instance: blended ? { ...instance, layerStyle: { blend: 'multiply' } } : instance,
          bitmap,
          bitmapBounds: { x: -0.1, y: 0, width: 1.1, height: 1 },
        },
        ...(blended
          ? [
              {
                instance: {
                  ...instance,
                  id: 'second',
                  order: 1,
                  layerStyle: { blend: 'screen' as const },
                },
                bitmap,
                bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
              },
            ]
          : []),
        {
          instance: {
            ...instance,
            id: 'viewport',
            attachment: 'viewport',
            order: 2,
            ...(track ? { layerStyle: { blend: 'difference' } } : {}),
          },
          bitmap,
          bitmapBounds: { x: 0, y: 0, width: 1, height: 1 },
        },
      ],
    });
    expect(events).toEqual(
      spatial
        ? [
            ...(blended ? ['clip-overlay', 'annotation-overlay', 'projection'] : []),
            'clip-overlay',
            'annotation-overlay',
            'projection',
            ...(track ? ['annotation-overlay', 'projection'] : ['annotation-main']),
          ]
        : ['clip-main', 'annotation-main', 'annotation-main']
    );
    const contentContext = spatial ? overlay : main;
    expect(contentContext.clip).toHaveBeenCalledTimes(blended ? 2 : 1);
    expect(overlay.clearRect).toHaveBeenCalledTimes(track ? 2 : blended ? 1 : 0);
    expect((track ? overlay : main).translate).toHaveBeenLastCalledWith(
      (0.2 + 0.4 / 2) * 800,
      (0.3 + 0.1 / 2) * 450
    );
    expect((track ? overlay : main).rotate).toHaveBeenLastCalledWith(0.2);
    expect(contentContext.drawImage).toHaveBeenCalledWith(
      bitmap,
      spatial ? -192 : -384,
      spatial ? -22.5 : -45,
      spatial ? 352 : 704,
      spatial ? 45 : 90
    );
    expect(renderer.draw).toHaveBeenCalledTimes(track ? 3 : blended ? 2 : spatial ? 1 : 0);
  }
);

it('paints result-time content text inside the scene projection when viewport text is deferred', () => {
  const events: string[] = [];
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    clip: vi.fn(() => events.push('clip')),
    translate: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const main = {} as CanvasRenderingContext2D;
  const canvas = { width: 640, height: 480 } as HTMLCanvasElement;
  const source = { width: 640, height: 360 };
  const background = { enabled: false as const };
  const region = {
    ...createQuickEditZoomRegion({ id: 'text-zoom', at: 0 }),
    transform: { scale: 2, centerX: 0.4, centerY: 0.5 },
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 30 },
  };
  const layout = computeQuickEditSceneLayout({
    output: canvas,
    source,
    background,
    camera: quickEditSpatialTargetCamera(region),
  });
  const viewport = createReviewAnnotationTextClip('fixed', 'Fixed', 2, 4, 0);
  const content = { ...viewport, id: 'attached', order: 1, attachment: 'content' as const };
  const paint = vi.spyOn(annotationText, 'drawReviewAnnotationText').mockImplementation(() => {
    events.push('text');
  });
  try {
    drawReviewSceneOverlays({
      scene: { canvas, layout, background, image: null, sample: { draw: vi.fn() } },
      renderer: {
        validateSizes: vi.fn(),
        surface: vi.fn(() => ({ canvas, context })),
        draw: vi.fn(() => events.push('projection')),
        dispose: vi.fn(),
      },
      context: main,
      canvas,
      spotlightScratch: null,
      regions: [region],
      globalResultTime: 0.5,
      cameraScale: 2,
      sourceWidth: source.width,
      annotationText: {
        clips: [viewport, content],
        viewport: canvas,
        content: source,
        resultTime: 3,
        includeViewport: false,
      },
    });
    expect(events).toEqual(['clip', 'text', 'projection']);
    expect(paint).toHaveBeenCalledExactlyOnceWith(
      context,
      content,
      3,
      source,
      computeQuickEditSpatialRasterLayout(layout, background).videoTransform,
      undefined
    );
  } finally {
    paint.mockRestore();
  }
});

it.each([false, true])(
  'clips spotlight corners to the same decorated window with perspective=%s',
  (spatial) => {
    const canvas = { width: 800, height: 450 } as HTMLCanvasElement;
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const background = {
      enabled: true as const,
      type: 'solid' as const,
      color: '#333333',
      zoomBehavior: 'fixed' as const,
      layout: { padding: 30, cornerRadius: 24 },
    };
    const region = {
      ...createQuickEditZoomRegion({ id: 'z', at: 0 }),
      perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: spatial, rotateY: 35 },
    };
    const layout = computeQuickEditSceneLayout({
      output: canvas,
      source: canvas,
      background,
      camera: quickEditSpatialTargetCamera(region),
    });
    const renderer: ReviewSpatialRenderer = {
      validateSizes: vi.fn(),
      surface: () => ({ canvas, context }),
      draw: vi.fn(),
      dispose: vi.fn(),
    };
    drawReviewSceneOverlays({
      canvas,
      context,
      renderer,
      spotlightScratch: null,
      regions: [{ ...region, spotlight: createQuickEditSpotlight() }],
      globalResultTime: 1,
      cameraScale: region.transform.scale,
      sourceWidth: canvas.width,
      scene: { canvas, layout, background, image: null, sample: { draw: vi.fn() } },
    });
    const clip = vi.mocked(drawSceneSpotlights).mock.calls.at(-1)![3][0]!.clip!;
    const window = computeQuickEditSpatialWindow(layout, background);
    expect(clip.rect).toEqual(window);
    expect(clip.radius).toBeCloseTo((24 * window.width) / layout.windowRect.width);
    if (spatial) expect(clip.radius).toBeGreaterThan(24);
    expect(context.save).toHaveBeenCalledTimes(spatial ? 0 : 1);
    expect(context.restore).toHaveBeenCalledTimes(spatial ? 0 : 1);
  }
);

it('forwards managed resources and uses canonical spatial content before viewport comments', async () => {
  const { drawSceneBorders } = await import('../../features/video/composition/draw/border');
  const { drawReviewSceneComments } = await import('./scene-frame');
  const { createCanvasComment } = await import('../../features/video/review/comments');
  const canonical = { width: 1200, height: 800 };
  const canvas = { width: 300, height: 200 } as HTMLCanvasElement;
  const background = { enabled: false as const };
  const region = {
    ...createQuickEditZoomRegion({ id: 'canonical-spatial', at: 0 }),
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 35 },
  };
  const camera = quickEditSpatialTargetCamera(region);
  const layout = computeQuickEditSceneLayout({
    output: canvas,
    source: canonical,
    background,
    camera,
  });
  const canonicalLayout = computeQuickEditSceneLayout({
    output: canonical,
    source: canonical,
    background,
    camera,
  });
  const context = {} as CanvasRenderingContext2D;
  const overlayContext = {
    save: vi.fn(),
    restore: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const resources = { canvas: vi.fn(), bytes: vi.fn() };
  const renderer = {
    validateSizes: vi.fn(),
    surface: () => ({ canvas, context: overlayContext }),
    draw: vi.fn(),
    dispose: vi.fn(),
  };
  const comment = { ...createCanvasComment({ id: 'comment', at: 0 }), resolvedText: 'Same layout' };
  const comments = [
    { ...comment, attachment: 'content' as const },
    { ...comment, id: 'viewport', attachment: 'viewport' as const },
  ];
  vi.mocked(drawReviewSceneComments).mockClear();
  drawReviewSceneOverlays({
    canvas,
    context,
    renderer,
    spotlightScratch: null,
    regions: [{ ...region, spotlight: createQuickEditSpotlight() }],
    globalResultTime: 1,
    cameraScale: 1,
    sourceWidth: 1200,
    scene: {
      canvas,
      layout,
      background,
      comments,
      image: null,
      sample: { draw: vi.fn() },
      resources,
      commentSpace: { canvas: canonical, layout: canonicalLayout, background },
    },
  });
  expect(vi.mocked(drawSceneSpotlights).mock.calls.at(-1)![4]).toBe(resources);
  expect(vi.mocked(drawSceneBorders).mock.calls.at(-1)![4]).toBe(resources);
  const [content, viewport] = vi.mocked(drawReviewSceneComments).mock.calls;
  expect(content![0]).toBe(overlayContext);
  expect(content![1].commentSpace?.canvas).toEqual(canonical);
  expect(content![1].commentSpace?.layout.spatial).toBeUndefined();
  expect(content![1].comments).toEqual([comments[0]]);
  expect(viewport![0]).toBe(context);
  expect(viewport![1].commentSpace?.layout).toBe(canonicalLayout);
  expect(viewport![1].comments).toEqual([comments[1]]);
  const calls = vi.mocked(drawReviewSceneComments).mock.invocationCallOrder;
  expect(calls[0]).toBeLessThan(renderer.draw.mock.invocationCallOrder[0]!);
  expect(calls[1]).toBeGreaterThan(renderer.draw.mock.invocationCallOrder[0]!);
  expect(overlayContext.save).toHaveBeenCalledOnce();
  expect(overlayContext.restore).toHaveBeenCalledOnce();
});

it.each(['absent', 'hidden', 'outside-time', 'not-exported'] as const)(
  'skips an empty spatial projection with %s content while preserving spotlight and viewport comments',
  async (condition) => {
    const { createCanvasComment } = await import('../../features/video/review/comments');
    const { drawReviewSceneComments } = await import('./scene-frame');
    const canvas = { width: 1280, height: 720 } as HTMLCanvasElement;
    const context = {} as CanvasRenderingContext2D;
    const background = { enabled: false as const };
    const region = {
      ...createQuickEditZoomRegion({ id: 'spatial', at: 0 }),
      perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 35 },
    };
    const layout = computeQuickEditSceneLayout({
      output: canvas,
      source: canvas,
      background,
      camera: quickEditSpatialTargetCamera(region),
    });
    const viewport = {
      ...createCanvasComment({ id: 'viewport', at: 0 }),
      attachment: 'viewport' as const,
      renderToVideo: true,
      resolvedText: 'Viewport',
    };
    const content = {
      ...viewport,
      id: 'content',
      attachment: 'content' as const,
      ...(condition === 'hidden' ? { visible: false } : {}),
      ...(condition === 'outside-time' ? { start: 10 } : {}),
      ...(condition === 'not-exported' ? { renderToVideo: false } : {}),
    };
    const renderer = {
      validateSizes: vi.fn(),
      surface: vi.fn(() => ({ canvas, context })),
      draw: vi.fn(),
      dispose: vi.fn(),
    };
    vi.mocked(drawReviewSceneComments).mockClear();
    vi.mocked(drawSceneSpotlights).mockClear();
    drawReviewSceneOverlays({
      canvas,
      context,
      renderer,
      spotlightScratch: null,
      regions: [{ ...region, spotlight: createQuickEditSpotlight() }],
      globalResultTime: 1,
      cameraScale: 1,
      sourceWidth: canvas.width,
      scene: {
        canvas,
        layout,
        background,
        image: null,
        sample: { draw: vi.fn() },
        sourceTime: 1,
        comments: condition === 'absent' ? [viewport] : [content, viewport],
      },
    });
    expect(renderer.surface).not.toHaveBeenCalled();
    expect(renderer.draw).not.toHaveBeenCalled();
    expect(drawSceneSpotlights).toHaveBeenCalledOnce();
    expect(drawReviewSceneComments).toHaveBeenCalledWith(
      context,
      expect.objectContaining({ comments: [viewport] })
    );
  }
);

it('keeps magnifier artwork outside canonical bounds until the final spatial projection', () => {
  const context = {
    save: vi.fn(),
    restore: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    translate: vi.fn(),
    scale: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
  const canvas = { width: 800, height: 450 } as HTMLCanvasElement;
  const background = { enabled: false as const };
  const region = {
    ...createQuickEditZoomRegion({ id: 'overflow', at: 0, duration: 4 }),
    transform: { scale: 1, centerX: 0.5, centerY: 0.5 },
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateZ: 25 },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
  };
  const layout = computeQuickEditSceneLayout({
    output: canvas,
    source: canvas,
    background,
    camera: quickEditSpatialTargetCamera(region),
  });
  const renderer: ReviewSpatialRenderer = {
    validateSizes: vi.fn(),
    surface: vi.fn((_kind, width, height) => ({
      canvas: { width, height } as HTMLCanvasElement,
      context,
    })),
    draw: vi.fn(),
    dispose: vi.fn(),
  };
  drawReviewSceneOverlays({
    scene: { canvas, layout, background, image: null, sample: { draw: vi.fn() } },
    renderer,
    context,
    canvas,
    spotlightScratch: null,
    regions: [region],
    globalResultTime: 1,
    cameraScale: 1,
    sourceWidth: 800,
    clicks: [
      {
        point: { x: 0.01, y: 0.01 },
        anchor: 0.8,
        start: 0.8,
        end: 1.5,
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify', magnification: 2 },
      },
    ],
  });
  const request = vi.mocked(renderer.draw).mock.calls[0]![1];
  expect(request.sourceRect.x).toBeLessThan(0);
  expect(request.sourceRect.y).toBeLessThan(0);
  expect(request.sourceRect.width).toBeGreaterThan(canvas.width);
  expect(request.sourceRect.height).toBeGreaterThan(canvas.height);
  expect(context.translate).toHaveBeenCalledWith(-request.sourceRect.x, -request.sourceRect.y);
});

it('draws active recorded track cursor overlays and replaces them with authored clips without double cursors', () => {
  const fakeCanvas = { width: 256, height: 256 } as HTMLCanvasElement;
  const projectSpy = vi
    .spyOn(cursorPaint, 'projectCursorArtwork')
    .mockImplementation((evaluated, video) =>
      evaluated
        ? {
            canvas: fakeCanvas,
            hotspot: [0, 0],
            rect: {
              x: video.x + evaluated.x * video.width,
              y: video.y + evaluated.y * video.height,
              width: evaluated.style.size,
              height: evaluated.style.size,
            },
          }
        : null
    );
  try {
    const context = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      roundRect: vi.fn(),
      clip: vi.fn(),
      drawImage: vi.fn(),
    } as unknown as CanvasRenderingContext2D;
    const canvas = { width: 800, height: 450 } as HTMLCanvasElement;
    const background = { enabled: false as const };
    const layout = computeQuickEditSceneLayout({
      output: canvas,
      source: canvas,
      background,
      camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
    });
    const recordedCursor = {
      cursorTrack: {
        captureMode: 'separate' as const,
        skin: {
          animationPreset: 'NONE' as const,
          color: '#000000',
          hidden: false,
          preset: 'ARROW' as const,
          scale: 1,
          shadow: true,
        },
        samples: [
          {
            id: 's1',
            time: 0,
            x: 200,
            y: 112.5,
            visible: true,
            recordingPoint: { x: 0.25, y: 0.25 },
            captureSegment: 1,
            observation: 'observed' as const,
          },
          {
            id: 's2',
            time: 2,
            x: 600,
            y: 337.5,
            visible: true,
            recordingPoint: { x: 0.75, y: 0.75 },
            captureSegment: 1,
            observation: 'observed' as const,
          },
        ],
      },
      actionEvents: [],
      signals: [],
    };
    const appearance = {
      mode: 'fixed' as const,
      set: 'apple' as const,
      shape: 'pointer' as const,
      size: 40,
      color: '#111111',
      outline: '#ffffff',
      shadow: true,
    };

    // Inherit mode renders no cursor overlay.
    drawReviewSceneOverlays({
      scene: {
        canvas,
        layout,
        background,
        image: null,
        sample: { draw: vi.fn() },
        sourceTime: 1,
        cursorAppearance: { ...appearance, mode: 'inherit' },
        recordedCursor,
      },
      context,
      canvas,
      spotlightScratch: null,
      regions: [],
      globalResultTime: 1,
      cameraScale: 1,
      sourceWidth: 800,
    });
    expect(context.drawImage).not.toHaveBeenCalled();

    // Fixed mode draws recorded cursor at interpolated source coordinates.
    drawReviewSceneOverlays({
      scene: {
        canvas,
        layout,
        background,
        image: null,
        sample: { draw: vi.fn() },
        sourceTime: 1,
        cursorAppearance: appearance,
        recordedCursor,
      },
      context,
      canvas,
      spotlightScratch: null,
      regions: [],
      globalResultTime: 1,
      cameraScale: 1,
      sourceWidth: 800,
    });
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    expect(context.drawImage).toHaveBeenLastCalledWith(fakeCanvas, 400, 225, 40, 40);

    // Active authored clip replaces the recorded overlay (still a single drawImage call).
    vi.mocked(context.drawImage).mockClear();
    drawReviewSceneOverlays({
      scene: {
        canvas,
        layout,
        background,
        image: null,
        sample: { draw: vi.fn() },
        sourceTime: 1,
        cursorAppearance: appearance,
        recordedCursor,
        cursorMotions: [
          {
            id: 'authored',
            start: 0,
            end: 2,
            timeDomain: 'result',
            enabled: true,
            inherit: { appearance: true },
            shape: 'arrow',
            size: 64,
            color: '#000000',
            outline: '#ffffff',
            shadow: false,
            easing: 'linear',
            points: [
              { id: 'a', at: 0, x: 0.1, y: 0.2 },
              { id: 'b', at: 1, x: 0.1, y: 0.2 },
            ],
          },
        ],
      },
      context,
      canvas,
      spotlightScratch: null,
      regions: [],
      globalResultTime: 1,
      cameraScale: 1,
      sourceWidth: 800,
    });
    expect(context.drawImage).toHaveBeenCalledTimes(1);
    expect(context.drawImage).toHaveBeenLastCalledWith(fakeCanvas, 80, 90, 40, 40);
  } finally {
    projectSpy.mockRestore();
  }
});
