// @vitest-environment jsdom
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import * as presentationSession from './preview-presentation-session';
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { graphicDraft } from './graphic-gesture';
import { createGraphicMovement } from './graphic-movement';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import {
  resolvePresentationDescription,
  canCoalescePresentationInteraction,
} from './preview-presentation-state';
import type { ReviewAnnotationEffect } from '../../features/video/review/annotation-effects/types';
import { act, createRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  useReviewPreviewPresentation,
  isReviewPreviewManual,
  type ReviewPreviewPresentationInput,
} from './use-preview-presentation';
import { DEFAULT_QUICK_PREVIEW_PREFERENCES } from '../../features/video/preview/quick-preferences';
import { createCanvasComment } from '../../features/video/review/comments';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { REVIEW_KEY_DEFAULT } from '../../features/video/project/action-feedback/key-animation';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { createQuickEditWatermark } from '../../features/video/project/scene/watermark';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import { ReviewStagePresentationFeedback } from './stage-presentation';
import { ReviewStage } from './stage';
import { reviewPresentedGeometry } from '../../workflows/video-review/gpu-preview-geometry';

const io = vi.hoisted(() => ({
  factory: vi.fn(),
  prepare: vi.fn(),
  prepareGraphicsMove: vi.fn(),
  render: vi.fn(),
  dispose: vi.fn(),
  cut: vi.fn<(time: number) => unknown>(() => null),
  cutRetry: vi.fn(),
  provider: vi.fn(),
  graph: vi.fn(),
  limits: vi.fn(),
  bytes: vi.fn(),
  ledgerDispose: vi.fn(),
  camera: vi.fn(),
}));
vi.mock('../../workflows/video-review/render-preview', () => ({
  createReviewPreviewRenderer: io.factory,
}));
vi.mock('../../workflows/video-review/preview-render-resources', async (original) => ({
  ...(await original<typeof import('../../workflows/video-review/preview-render-resources')>()),
  createPreviewRenderResources: () => ({
    replaceLimits: io.limits,
    bytes: io.bytes,
    canvas: vi.fn(),
    dispose: io.ledgerDispose,
  }),
}));
vi.mock('../../workflows/video-review/preview-render-allocation', () => ({
  resolvePreviewRenderAllocation: io.graph,
  calculatePreviewRenderAllocation: (graph: unknown) => graph,
}));
vi.mock('./cut-transition-preview', async (original) => ({
  ...(await original<typeof import('./cut-transition-preview')>()),
  useReviewCutTransitionProvider: (...args: unknown[]) => {
    io.provider(...args);
    return { read: io.cut, retry: io.cutRetry, current: null };
  },
}));
vi.mock('./webcam-preview', () => ({ createReviewWebcamPreviewSource: io.camera }));
let root: Root;
let host: HTMLDivElement;
let props: ReviewPreviewPresentationInput;
let result: ReturnType<typeof useReviewPreviewPresentation>;
let time: number;
let nextTick: number;
let ticks: Map<number, FrameRequestCallback>;
let closed: ReturnType<typeof vi.fn>;
let preparedRelease: ReturnType<typeof vi.fn>;
let releases: ReturnType<typeof vi.fn>[];
let hookRenders: number;
let showReadout: boolean;
const assets = {
  headerBitmap: null,
  backgroundBitmap: null,
  watermark: null,
  previousWatermarkCache: null,
};

beforeEach(() => {
  // The mocked compositor exercises the fallback presentation contract.
  vi.stubEnv('VITE_SNIPTALE_GALLERY_PREPARED_PREVIEW', '0');
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  time = 0;
  nextTick = 0;
  ticks = new Map();
  releases = [];
  hookRenders = 0;
  showReadout = false;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    ticks.set(++nextTick, callback);
    return nextTick;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => ticks.delete(id));
  vi.spyOn(performance, 'now').mockImplementation(() => time);
  closed = vi.fn();
  class Frame {
    timestamp = 765432;
    allocationSize() {
      return 1234;
    }
    close = closed;
  }
  vi.stubGlobal('VideoFrame', Frame);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const video = createRef<HTMLVideoElement>();
  video.current = document.createElement('video');
  Object.defineProperty(video.current, 'readyState', { configurable: true, value: 2 });
  video.current.currentTime = 1.234567;
  const output = createRef<HTMLDivElement>();
  output.current = document.createElement('div');
  host.append(output.current);
  const comment = createCanvasComment({ id: 'comment' });
  props = {
    video,
    host: output,
    sourceIdentity: 'source',
    canonical: { width: 200, height: 100 },
    css: { width: 200, height: 100 },
    scene: {
      source: { width: 100, height: 50 },
      background: { enabled: false },
      zoomRegions: [],
      comments: [{ ...comment, renderToVideo: false, resolvedText: 'Live' }],
      keys: [],
      clicks: [],
    },
    preferences: { ...DEFAULT_QUICK_PREVIEW_PREFERENCES, rasterPreset: '360p', frameRate: '30' },
    playing: false,
    pausedSourceTime: 1.234567,
    pausedResultTime: 0.987654,
    sourceToResult: (value) => value - 0.25,
  };
  preparedRelease = vi.fn();
  io.prepare.mockResolvedValue({
    generation: 1,
    watermarkBounds: null,
    allocationAssets: assets,
    release: preparedRelease,
  });
  io.render.mockImplementation((_prepared, frame) => {
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 360;
    const release = vi.fn();
    releases.push(release);
    return {
      canvas,
      outputKind: 'canvas2d',
      context: { save: vi.fn(), restore: vi.fn(), setTransform: vi.fn(), drawImage: vi.fn() },
      release,
      generation: frame.generation,
      sourceTime: frame.sourceTime,
    };
  });
  io.factory.mockImplementation(() => ({
    maximumInFlight: () => 2,
    prepare: io.prepare,
    prepareGraphicsMove: io.prepareGraphicsMove,
    renderPresentation: io.render,
    dispose: io.dispose,
  }));
  io.bytes.mockImplementation(() => ({ release: vi.fn() }));
  io.graph.mockImplementation((value) => value);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
function Harness() {
  hookRenders++;
  result = useReviewPreviewPresentation(props);
  return showReadout ? (
    <ReviewStagePresentationFeedback
      presentation={result}
      showFrameRate={props.preferences.showFrameRate}
    />
  ) : null;
}
const render = async () => {
  await act(async () => root.render(<Harness />));
};
const step = async (value: number) => {
  time = value;
  await act(async () => {
    const callbacks = [...ticks.values()];
    ticks.clear();
    callbacks.forEach((callback) => callback(time));
    await vi.runOnlyPendingTimersAsync();
    await Promise.resolve();
    await Promise.resolve();
  });
};

it('keeps the mounted presentation while moving a video window and retires it on media replacement', async () => {
  const unregister = vi.fn();
  const register = vi.fn(() => unregister);
  const media = { read: vi.fn() };
  const draft = sequenceFixture();
  const window = draft.tracks[0]!.position;
  window.layout = { kind: 'window' };
  window.placement = { x: 0.6, y: 0.6, width: 0.24, height: 0.24 };
  props = {
    ...props,
    registerVisualStart: register,
    montage: prepareSequenceExecution(draft, props.canonical, media),
  };
  await render();
  const initial = resolvePresentationDescription(props, {}, null, false, null);
  const moved = structuredClone(draft);
  moved.tracks[0]!.position.placement.x = 0.35;
  props = { ...props, montage: prepareSequenceExecution(moved, props.canonical, media) };
  await render();
  expect(unregister).not.toHaveBeenCalled();
  expect(register).toHaveBeenCalledOnce();
  const updated = resolvePresentationDescription(props, {}, null, false, initial);
  expect(updated.generation).toBe(initial.generation + 1);
  expect(initial.description.montage?.sequence.tracks[0]?.position.placement.x).toBe(0.6);
  expect(updated.description.montage?.sequence.tracks[0]?.position.placement.x).toBe(0.35);
  expect(resolvePresentationDescription(props, {}, null, false, updated)).toBe(updated);
  props = {
    ...props,
    montage: prepareSequenceExecution(moved, props.canonical, { read: vi.fn() }),
  };
  await render();
  expect(unregister).toHaveBeenCalledOnce();
  expect(register).toHaveBeenCalledTimes(2);
});

it('registers one visual start owner and releases it when the mounted presentation changes source', async () => {
  const unregister = vi.fn();
  const register = vi.fn(() => unregister);
  props.registerVisualStart = register;
  await render();
  expect(register).toHaveBeenCalledOnce();
  props = { ...props, preparingPlayback: true };
  await render();
  props = { ...props, preparingPlayback: false, playing: true };
  await render();
  expect(register).toHaveBeenCalledOnce();
  expect(unregister).not.toHaveBeenCalled();
  props = { ...props, sourceIdentity: 'replacement' };
  await render();
  expect(unregister).toHaveBeenCalledOnce();
  expect(register).toHaveBeenCalledTimes(2);
});

it('uses one playing-quality scene generation across visual preparation and running clock', () => {
  const input = {
    ...props,
    registerVisualStart: vi.fn(() => vi.fn()),
    preferences: { ...props.preferences, pausedQuality: 'detailed' as const },
  };
  const paused = resolvePresentationDescription(input, {}, null, false, null);
  const preparing = resolvePresentationDescription(
    { ...input, preparingPlayback: true },
    {},
    null,
    false,
    paused
  );
  const playing = resolvePresentationDescription(
    { ...input, playing: true },
    {},
    null,
    false,
    preparing
  );
  expect(preparing.generation).toBe(paused.generation + 1);
  expect(playing).toBe(preparing);
  expect(playing.description).toBe(preparing.description);
});

it('preserves Current mode and allocates no manual renderer for an FPS readout', async () => {
  props.preferences = {
    ...DEFAULT_QUICK_PREVIEW_PREFERENCES,
    frameRate: 'current',
    showFrameRate: true,
  };
  await render();
  expect(result.active).toBe(false);
  expect(result.status.renderer).toEqual({ backend: 'legacy', fallback: 'unavailable' });
  expect(io.factory).not.toHaveBeenCalled();
  expect(io.prepare).not.toHaveBeenCalled();
  expect(isReviewPreviewManual({ ...props.preferences, pausedQuality: 'detailed' }, false)).toBe(
    true
  );
  expect(isReviewPreviewManual({ ...props.preferences, pausedQuality: 'detailed' }, true)).toBe(
    false
  );
});

it.each(['zoom', 'key', 'click', 'fade'] as const)(
  'composes Current-mode %s animation at the existing legacy frame cadence without React time samples',
  async (effect) => {
    props.preferences = {
      ...DEFAULT_QUICK_PREVIEW_PREFERENCES,
      frameRate: 'current',
      renderer: 'legacy',
    };
    props.sourceFrameRate = 60;
    props.playing = true;
    if (effect === 'zoom')
      props.scene.zoomRegions = [
        createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 4, endMax: 4 }),
      ];
    if (effect === 'key')
      props.scene.keys = [{ label: 'A', settings: REVIEW_KEY_DEFAULT, start: 0, end: 4 }];
    if (effect === 'click')
      props.scene.clicks = [
        { settings: REVIEW_CLICK_DEFAULT, point: { x: 0.5, y: 0.5 }, anchor: 0, start: 0, end: 4 },
      ];
    if (effect === 'fade') {
      const result = planReviewPresentationSequence({
        settings: {
          ...createNeutralPresentationSettings(),
          fadeIn: { enabled: true, duration: 1 },
        },
        mainDuration: 4,
        fragmentOffset: 0,
        includeBookends: true,
        rate: { numerator: 60, denominator: 1 },
      });
      if (!result.ok) throw new Error('Fade fixture was not admitted');
      props.scene.outerFadePlan = result.plan;
    }
    await render();
    expect(result.active).toBe(true);
    await step(0);
    await step(20);
    const before = hookRenders;
    for (const now of [40, 60, 80]) {
      props.video.current!.currentTime = 1.234567 + now / 1000;
      await step(now);
    }
    expect(io.factory).toHaveBeenCalledOnce();
    expect(io.factory.mock.lastCall![0].renderer).toBe('legacy');
    expect(io.render.mock.calls.length).toBeGreaterThanOrEqual(3);
    expect(io.render.mock.lastCall![1].resultTime).toBeCloseTo(1.064567, 6);
    expect(hookRenders).toBe(before);
  }
);

it('uses the manual owner at source cadence and releases disabled annotations', async () => {
  props.preferences = { ...DEFAULT_QUICK_PREVIEW_PREFERENCES, frameRate: 'current' };
  props.sourceFrameRate = 24;
  props.scene.annotationEffects = {
    lane: {
      enabled: true,
      instances: [
        {
          id: 'frame',
          snapshotId: 'effect:frame',
          enabled: true,
          start: 0,
          end: 2,
          attachment: 'content',
          transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
          controls: {},
          order: 0,
        },
      ],
    },
    snapshots: [],
    segments: [],
  };
  const readAsset = vi.fn(async () => new Blob(['private image']));
  props.readAsset = readAsset;
  await render();
  expect(result.active).toBe(true);
  expect(io.factory.mock.lastCall![0].readAsset).toBe(readAsset);
  await step(0);
  expect(io.prepare.mock.calls[0]![0].annotationEffects).toEqual(props.scene.annotationEffects);
  expect(io.render.mock.calls[0]![1].fps).toBe(24);
  expect(props.host.current!.querySelectorAll('canvas[data-preview-front="true"]')).toHaveLength(1);
  props.scene.annotationEffects.lane.enabled = false;
  await render();
  expect(result.active).toBe(false);
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBeNull();
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(releases[0]).toHaveBeenCalledOnce();
  props.scene.annotationEffects.lane.enabled = true;
  props.scene.annotationEffects.lane.instances[0]!.enabled = false;
  await render();
  expect(result.active).toBe(false);
  expect(io.factory).toHaveBeenCalledOnce();
});

it('publishes a complete manual frame at exact paused clocks and retains only its front lease', async () => {
  const pause = vi.spyOn(props.video.current!, 'pause').mockImplementation(() => {});
  await render();
  await step(0);
  expect(io.prepare.mock.calls[0]![0].comments[0].renderToVideo).toBe(false);
  expect(io.prepare.mock.calls[0]![0].showEditorComments).toBe(true);
  expect(props.scene.comments[0]!.renderToVideo).toBe(false);
  const frame = io.render.mock.calls[0]![1];
  expect(frame.sourceTime).toBe(1.234567);
  expect(frame.resultTime).toBe(0.987654);
  expect(frame.source.timestamp).toBe(0.765432);
  expect(io.bytes).toHaveBeenCalledWith('preview-source-frame', 1234);
  expect(closed).toHaveBeenCalledOnce();
  expect(preparedRelease).toHaveBeenCalledOnce();
  expect(releases[0]).not.toHaveBeenCalled();
  expect(props.host.current!.querySelectorAll('canvas[data-preview-front="true"]')).toHaveLength(1);
  expect(result.status).toMatchObject({
    phase: 'ready',
    actualRaster: { width: 720, height: 360 },
  });
  expect(pause).not.toHaveBeenCalled();
  props = { ...props, pausedSourceTime: 2, pausedResultTime: 1.75, seekRevision: 1 };
  await render();
  await step(50);
  expect(releases[0]).toHaveBeenCalledOnce();
  expect(releases[1]).not.toHaveBeenCalled();
  expect(result.frameStatistics.read().presentedFPS).toBeNull();
});

it.each(['epoch', 'mapRevision'] as const)(
  'retains the last valid frame when transport %s changes before a pending composition publishes',
  async (field) => {
    let identity = { epoch: 1, mapRevision: 1 };
    props.readPosition = () => ({
      ...identity,
      resultTime: props.pausedResultTime,
      source: {
        kind: 'video',
        sourceTime: props.pausedSourceTime,
        mediaTime: props.pausedSourceTime,
        segmentId: 'source',
      },
      media: { sourceId: props.sourceIdentity, time: props.pausedSourceTime },
    });
    await render();
    await step(0);
    const front = props.host.current!.querySelector('[data-preview-front="true"]');
    expect(front).not.toBeNull();
    const gate = Promise.withResolvers<void>();
    const compose = io.render.getMockImplementation()!;
    io.render.mockImplementationOnce(async (...args) => {
      const completed = compose(...args);
      await gate.promise;
      return completed;
    });
    props.pausedResultTime = 2;
    props.pausedSourceTime = 2.25;
    await render();
    await step(40);
    const pendingRelease = releases.at(-1)!;
    identity = { ...identity, [field]: 2 };
    await act(async () => {
      gate.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(props.host.current!.querySelector('[data-preview-front="true"]')).toBe(front);
    expect(pendingRelease).toHaveBeenCalledOnce();
    expect(releases[0]).not.toHaveBeenCalled();
    await render();
    await step(80);
    expect(props.host.current!.querySelector('[data-preview-front="true"]')).not.toBe(front);
    expect(releases[0]).toHaveBeenCalledOnce();
  }
);

it('captures the atomic result and raster sample instead of mixing native and mapped observations', async () => {
  props.playing = true;
  props.sourceToResult = vi.fn(() => 99);
  props.readPosition = () => ({
    epoch: 3,
    mapRevision: 2,
    resultTime: 6.25,
    source: { kind: 'freeze', sourceTime: 4, mediaTime: 3.98, segmentId: 'hold' },
    media: { sourceId: props.sourceIdentity, time: 3.98 },
  });
  await render();
  await step(0);
  expect(io.render.mock.lastCall![1]).toMatchObject({ sourceTime: 3.98, resultTime: 6.25 });
  expect(props.sourceToResult).not.toHaveBeenCalled();
});

it.each(['commit', 'cancel'] as const)(
  'retains the published frame during inspector drafts and resumes the latest %s scene',
  async (completion) => {
    const geometry = vi.fn();
    props = { ...props, onGeometry: geometry };
    await render();
    await step(0);
    const initialScene = props.scene;
    const front = props.host.current!.querySelector('canvas[data-preview-front="true"]');
    expect(front).not.toBeNull();
    const preparations = io.prepare.mock.calls.length;
    const captures = closed.mock.calls.length;
    geometry.mockClear();
    for (const value of ['draft-first', 'draft-latest']) {
      props = {
        ...props,
        interacting: true,
        deferFrames: true,
        scene: {
          ...initialScene,
          comments: [{ ...initialScene.comments[0]!, resolvedText: value }],
        },
      };
      await render();
      await step(50);
    }
    expect(io.prepare).toHaveBeenCalledTimes(preparations);
    expect(closed).toHaveBeenCalledTimes(captures);
    expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(front);
    expect(releases[0]).not.toHaveBeenCalled();
    expect(geometry).not.toHaveBeenCalled();
    expect(io.dispose).not.toHaveBeenCalled();
    expect(result.status.phase).toBe('ready');
    props = {
      ...props,
      deferFrames: false,
      interacting: false,
      scene: completion === 'cancel' ? initialScene : props.scene,
    };
    await render();
    await step(100);
    expect(io.prepare).toHaveBeenCalledTimes(preparations + 1);
    expect(io.prepare.mock.lastCall![0].comments[0].resolvedText).toBe(
      completion === 'cancel' ? 'Live' : 'draft-latest'
    );
    expect(releases[0]).toHaveBeenCalledOnce();
    expect(result.status.phase).toBe('ready');
  }
);

it('drains an in-flight frame without publishing it when inspector priority starts', async () => {
  await render();
  await step(0);
  const front = props.host.current!.querySelector('canvas[data-preview-front="true"]');
  const draw = io.render.getMockImplementation()!;
  let finish!: () => void;
  io.render.mockImplementationOnce(
    (...args: unknown[]) =>
      new Promise((resolve) => {
        finish = () => resolve(draw(...args));
      })
  );
  props = { ...props, pausedResultTime: 1.1 };
  await render();
  await step(50);
  expect(io.render).toHaveBeenCalledTimes(2);
  const signal = io.render.mock.lastCall![2] as AbortSignal;
  expect(signal.aborted).toBe(false);
  props = { ...props, interacting: true, deferFrames: true, pausedResultTime: 1.2 };
  await render();
  expect(signal.aborted).toBe(true);
  await act(async () => finish());
  expect(releases[1]).toHaveBeenCalledOnce();
  expect(releases[0]).not.toHaveBeenCalled();
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(front);
  props = { ...props, interacting: false, deferFrames: false, pausedResultTime: 1.3 };
  await render();
  await step(100);
  expect(io.render).toHaveBeenCalledTimes(3);
  expect(io.render.mock.lastCall![1].resultTime).toBe(1.3);
  expect(releases[0]).toHaveBeenCalledOnce();
});

it.each(['device-failed', 'unavailable'] as const)(
  'reopens the GPU on the next Play only for a lost device (%s)',
  async (fallback) => {
    const draw = io.render.getMockImplementation()!;
    let failed = fallback === 'unavailable';
    io.render.mockImplementation((...args: unknown[]) => {
      const completed = draw(...args);
      return failed && io.factory.mock.calls.length === 1
        ? { ...completed, renderer: { backend: 'legacy', fallback } }
        : {
            ...completed,
            outputKind: 'gpu-surface',
            renderer: { backend: 'gpu' },
            isRetiredProvider: () => false,
          };
    });
    const front = () => props.host.current!.querySelector('canvas[data-preview-front="true"]');
    props.playing = true;
    await render();
    await step(0);
    expect(result.status.renderer).toEqual(
      failed ? { backend: 'legacy', fallback } : { backend: 'gpu' }
    );

    failed = true;
    for (const now of [40, 80]) {
      props.video.current!.currentTime += 0.04;
      await step(now);
    }
    expect(result.status.renderer).toEqual({ backend: 'legacy', fallback });
    expect(io.factory).toHaveBeenCalledOnce();

    props = { ...props, playing: false, pausedSourceTime: 1.4, pausedResultTime: 1.15 };
    props.video.current!.currentTime = 1.4;
    await render();
    await step(120);
    const fallbackFront = front();
    expect(fallbackFront).not.toBeNull();
    expect(io.dispose).not.toHaveBeenCalled();

    props = { ...props, playing: true };
    await render();
    expect(front()).toBe(fallbackFront);
    props.video.current!.currentTime = 1.44;
    await step(160);
    expect(io.render.mock.lastCall![1].sourceTime).toBeCloseTo(1.44, 6);
    if (fallback === 'device-failed') {
      expect(io.factory).toHaveBeenCalledTimes(2);
      expect(io.dispose).toHaveBeenCalledOnce();
      expect(result.status.renderer).toEqual({ backend: 'gpu' });
    } else {
      expect(io.factory).toHaveBeenCalledOnce();
      expect(io.dispose).not.toHaveBeenCalled();
      expect(result.status.renderer).toEqual({ backend: 'legacy', fallback });
    }
  }
);

it('does not capture stale source pixels after asynchronous preparation finishes for a replaced source', async () => {
  let resolve!: (value: unknown) => void;
  io.prepare.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  await render();
  await step(0);
  props = { ...props, sourceIdentity: 'replacement' };
  await render();
  await act(async () =>
    resolve({
      generation: 1,
      watermarkBounds: null,
      allocationAssets: assets,
      release: preparedRelease,
    })
  );
  expect(io.render).not.toHaveBeenCalled();
  expect(closed).not.toHaveBeenCalled();
  expect(preparedRelease).toHaveBeenCalledOnce();
  expect(io.dispose).toHaveBeenCalledOnce();
  await step(50);
  expect(io.render).toHaveBeenCalledOnce();
});

it('retains visible pixels on seek until atomic replacement without changing transport time', async () => {
  await render();
  await step(0);
  const front = props.host.current!.querySelector('canvas[data-preview-front="true"]');
  Object.defineProperty(props.video.current, 'seeking', { configurable: true, value: true });
  act(() => props.video.current!.dispatchEvent(new Event('seeking')));
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(front);
  expect(releases[0]).not.toHaveBeenCalled();
  await step(50);
  expect(io.render).toHaveBeenCalledOnce();
  expect(result.status.phase).toBe('pending');
  Object.defineProperty(props.video.current, 'seeking', { configurable: true, value: false });
  act(() => props.video.current!.dispatchEvent(new Event('seeked')));
  await step(100);
  expect(io.render).toHaveBeenCalledTimes(2);
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).not.toBe(front);
  expect(releases[0]).toHaveBeenCalledOnce();
  expect(releases[1]).not.toHaveBeenCalled();
  expect(props.video.current!.currentTime).toBe(1.234567);
});

it('reports render failure, closes captures, and retries without changing quality', async () => {
  io.render.mockImplementationOnce(() => {
    throw new Error('GPU unavailable');
  });
  await render();
  await step(0);
  expect(result.status.phase).toBe('failed');
  expect(closed).toHaveBeenCalledOnce();
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBeNull();
  act(() => result.retry());
  await step(50);
  expect(result.status.phase).toBe('ready');
  expect(io.prepare.mock.calls.at(-1)![1].backing).toEqual({ width: 720, height: 360 });
});

it('disposes expensive presentation when hidden and forwards comment drafts only into the next scene', async () => {
  await render();
  await step(0);
  act(() => result.onCommentPreview('comment', { x: 0.2, y: 0.3 }));
  await step(50);
  expect(io.prepare.mock.calls.at(-1)![0].comments[0].position).toEqual({ x: 0.2, y: 0.3 });
  expect(props.scene.comments[0]!.position).not.toEqual({ x: 0.2, y: 0.3 });
  props = { ...props, visible: false };
  await render();
  expect(ticks.size).toBe(0);
  expect(io.dispose).toHaveBeenCalledOnce();
  expect(io.ledgerDispose).toHaveBeenCalledOnce();
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBeNull();
});

it('updates native FPS output without rendering the presentation owner', async () => {
  showReadout = true;
  props.preferences = {
    ...DEFAULT_QUICK_PREVIEW_PREFERENCES,
    frameRate: 'current',
    showFrameRate: true,
  };
  props.playing = true;
  const statistics = vi.fn();
  props.onStatistics = statistics;
  const callbacks: VideoFrameRequestCallback[] = [];
  props.video.current!.requestVideoFrameCallback = vi.fn((callback) => {
    callbacks.push(callback);
    return callbacks.length;
  });
  props.video.current!.cancelVideoFrameCallback = vi.fn();
  const emit = (at: number, frames: number) => {
    time = at;
    act(() =>
      callbacks.at(-1)!(at, {
        expectedDisplayTime: at,
        presentedFrames: frames,
      } as VideoFrameCallbackMetadata)
    );
  };
  await render();
  emit(0, 1);
  const count = hookRenders;
  emit(500, 16);
  expect(host.querySelector('output')?.textContent).toBe('30.0 FPS');
  emit(1000, 26);
  expect(host.querySelector('output')?.textContent).toBe('20.0 FPS');
  expect(hookRenders).toBe(count);
  expect(statistics.mock.calls.map(([value]) => value.nativeVideoFPS)).toEqual([
    null,
    null,
    30,
    20,
  ]);
  const source = result.frameStatistics;
  const accepted = source.read();
  emit(1500, 36);
  expect(source.read()).toBe(accepted);
  expect(hookRenders).toBe(count);
  act(() => props.video.current!.dispatchEvent(new Event('seeking')));
  expect(source.read().nativeVideoFPS).toBeNull();
  expect(host.querySelector('output')?.textContent).toBe('— FPS');
  expect(hookRenders).toBe(count);
  const late = callbacks.at(-1)!;
  props.preferences = { ...props.preferences, showFrameRate: false };
  await render();
  expect(host.querySelector('output')).toBeNull();
  const hiddenRenders = hookRenders;
  act(() =>
    late(2000, { expectedDisplayTime: 2000, presentedFrames: 51 } as VideoFrameCallbackMetadata)
  );
  expect(hookRenders).toBe(hiddenRenders);
  props = { ...props, sourceIdentity: 'replacement' };
  props.preferences = { ...props.preferences, showFrameRate: true };
  await render();
  expect(result.frameStatistics).not.toBe(source);
  expect(source.read().nativeVideoFPS).toBeNull();
  expect(host.querySelector('output')?.textContent).toBe('— FPS');
});

it('keeps new camera frames out of React while the ready status stays the same', async () => {
  const settings = createQuickEditWebcam('camera', { width: 2, height: 2 }, props.canonical);
  const capture = vi.fn();
  io.camera.mockImplementation((_video, _asset, _settings, events) => ({
    captureFrame: capture.mockImplementation(async ({ resultTime }) => {
      events.ready(true);
      return {
        status: 'ready',
        frame: {
          allocationBytes: 16,
          representedMediaTime: resultTime,
          generation: 1,
          source: { width: 2, height: 2 },
          placement: settings.placement,
          drawable: { draw: vi.fn() },
          release: vi.fn(),
        },
      };
    }),
    canOverlapCapture: false,
    prepareHiddenFrame: vi.fn(),
    cancelWarmFrame: vi.fn(),
    dispose: vi.fn(),
  }));
  props.playing = true;
  props.scene.webcam = settings;
  props.webcam = {
    settings,
    disabled: false,
    editor: {
      selection: { kind: 'webcam' },
      placement: settings.placement,
      crop: { zoom: 1, panX: 0, panY: 0 },
      resourceAttempt: 0,
      place: vi.fn(),
      retry: vi.fn(),
      selectVisible: vi.fn(),
      time: 1.25,
      sourceTime: 1.25,
    },
  };
  await render();
  const events = io.camera.mock.lastCall![3];
  await act(async () => events.loaded(10));
  await step(0);
  props.video.current!.currentTime = 1.274567;
  await step(40);
  expect(result.status.phase).toBe('ready');
  expect(result.webcamManual.ready).toBe(true);
  const ownerRenders = hookRenders;
  const captureCount = capture.mock.calls.length;
  const renderCount = io.render.mock.calls.length;
  for (const now of [80, 120, 160]) {
    props.video.current!.currentTime = 1.234567 + now / 1000;
    await step(now);
  }
  expect(capture.mock.calls.length - captureCount).toBe(3);
  expect(io.render.mock.calls.length - renderCount).toBe(3);
  expect(io.render.mock.lastCall![1].camera.representedMediaTime).toBeCloseTo(1.144567, 6);
  expect(hookRenders - ownerRenders).toBe(0);

  await act(async () => events.ready(false));
  expect(result.webcamManual.ready).toBe(false);
  await act(async () => events.ready(true));
  expect(result.webcamManual.ready).toBe(true);
});

it('reports native video cadence separately without a compositor when only the readout is enabled', async () => {
  props.preferences = {
    ...DEFAULT_QUICK_PREVIEW_PREFERENCES,
    frameRate: 'current',
    showFrameRate: true,
  };
  const callbacks: VideoFrameRequestCallback[] = [];
  props.video.current!.requestVideoFrameCallback = vi.fn((callback) => {
    callbacks.push(callback);
    return callbacks.length;
  });
  props.video.current!.cancelVideoFrameCallback = vi.fn();
  await render();
  expect(callbacks).toHaveLength(0);
  props = { ...props, playing: true };
  await render();
  act(() =>
    callbacks.at(-1)!(0, {
      expectedDisplayTime: 0,
      presentedFrames: 1,
    } as VideoFrameCallbackMetadata)
  );
  act(() =>
    callbacks.at(-1)!(500, {
      expectedDisplayTime: 500,
      presentedFrames: 16,
    } as VideoFrameCallbackMetadata)
  );
  expect(result.frameStatistics.read().nativeVideoFPS).toBe(30);
  const late = callbacks.at(-1)!;
  props = { ...props, playing: false };
  await render();
  act(() =>
    late(1000, { expectedDisplayTime: 1000, presentedFrames: 31 } as VideoFrameCallbackMetadata)
  );
  expect(result.frameStatistics.read().nativeVideoFPS).toBeNull();
  expect(result.frameStatistics.read().presentedFPS).toBeNull();
  expect(io.factory).not.toHaveBeenCalled();
});

it.each(['external', 'comment', 'webcam'] as const)(
  'retains detailed-only paused ownership during %s interaction and refines the same timestamp afterward',
  async (gesture) => {
    props.preferences = {
      ...DEFAULT_QUICK_PREVIEW_PREFERENCES,
      frameRate: 'current',
      pausedQuality: 'detailed',
    };
    props.css = { width: 100, height: 50 };
    await render();
    await step(0);
    expect(result.active).toBe(true);
    expect(io.prepare.mock.calls.at(-1)![1].backing).toEqual({ width: 200, height: 100 });
    if (gesture === 'external') {
      props = { ...props, interacting: true };
      await render();
    } else if (gesture === 'comment')
      act(() => result.onCommentPreview('comment', { x: 0.2, y: 0.3 }));
    else act(() => result.onWebcamPreview({ x: 0.2, y: 0.3, width: 0.2, height: 0.2 }));
    await step(50);
    expect(result.active).toBe(true);
    expect(io.factory).toHaveBeenCalledOnce();
    expect(io.dispose).not.toHaveBeenCalled();
    expect(io.prepare.mock.calls.at(-1)![1].backing).toEqual({ width: 100, height: 50 });
    if (gesture === 'external') {
      props = { ...props, interacting: false };
      await render();
    } else if (gesture === 'comment') act(() => result.onCommentPreview('comment', null));
    else act(() => result.onWebcamPreview(null));
    await step(100);
    expect(io.prepare.mock.calls.at(-1)![1].backing).toEqual({ width: 200, height: 100 });
    expect(io.factory).toHaveBeenCalledOnce();
    for (const [, frame] of io.render.mock.calls) {
      expect(frame.sourceTime).toBe(1.234567);
      expect(frame.resultTime).toBe(0.987654);
    }
    props = { ...props, playing: true };
    await render();
    expect(result.active).toBe(false);
    expect(io.dispose).not.toHaveBeenCalled();
  }
);

it('counts a retained cut pair outside the blend without reserving it again for each active frame', async () => {
  await render();
  const admit = io.provider.mock.lastCall![2] as (bytes: readonly [number, number]) => {
    release(): void;
  };
  const retained = admit([300, 400]);
  expect(io.bytes).toHaveBeenCalledWith('preview-transition-endpoints', 700);
  const index = io.bytes.mock.calls.findIndex(([role]) => role === 'preview-transition-endpoints');
  const reservation = io.bytes.mock.results[index]!.value as { release: ReturnType<typeof vi.fn> };
  await step(0);
  expect(io.graph.mock.lastCall![0].transitionBytes).toEqual([300, 400]);
  expect(reservation.release).not.toHaveBeenCalled();
  props = { ...props, pausedResultTime: 1.1 };
  await render();
  await step(50);
  expect(
    io.bytes.mock.calls.filter(([role]) => role === 'preview-transition-endpoints')
  ).toHaveLength(1);
  expect(reservation.release).not.toHaveBeenCalled();
  retained.release();
  expect(reservation.release).toHaveBeenCalledOnce();
  props = { ...props, pausedResultTime: 1.2 };
  await render();
  await step(100);
  expect(io.graph.mock.lastCall![0].transitionBytes).toBeNull();
});

it('retains cut admission until its mounted source lifetime changes', async () => {
  await render();
  const first = io.provider.mock.lastCall![2] as (bytes: readonly [number, number]) => {
    release(): void;
  };
  props = { ...props, pausedResultTime: 1.1 };
  await render();
  expect(io.provider.mock.lastCall![2]).toBe(first);
  props = { ...props, sourceIdentity: 'replacement' };
  await render();
  const replacement = io.provider.mock.lastCall![2] as typeof first;
  expect(replacement).not.toBe(first);
  expect(() => first([100, 200])).toThrow('Preview endpoint owner unavailable');
  const reservation = replacement([100, 200]);
  expect(io.bytes).toHaveBeenCalledWith('preview-transition-endpoints', 300);
  reservation.release();
  props = { ...props, visible: false };
  await render();
  expect(() => replacement([100, 200])).toThrow('Preview endpoint owner unavailable');
});

it.each([false, true])(
  'retries a cut provider with failed=%s without exposing a partial frame',
  async (failed) => {
    io.cut.mockReturnValue({ failed, frames: null, lease: null });
    await render();
    await step(0);
    expect(result.status.phase).toBe(failed ? 'failed' : 'pending');
    expect(io.render).not.toHaveBeenCalled();
    io.cut.mockReturnValue(null);
    act(() =>
      failed ? result.retry() : props.video.current!.dispatchEvent(new Event('timeupdate'))
    );
    await step(50);
    expect(result.status.phase).toBe('ready');
  }
);

it('rechecks cut readiness after preparation and releases the unused prepared lease', async () => {
  io.cut.mockReturnValueOnce(null).mockReturnValue({ failed: false, frames: null, lease: null });
  await render();
  await step(0);
  expect(result.status.phase).toBe('pending');
  expect(preparedRelease).toHaveBeenCalledOnce();
  expect(closed).not.toHaveBeenCalled();
  io.cut.mockReturnValue(null);
  act(() => props.video.current!.dispatchEvent(new Event('timeupdate')));
  await step(50);
  expect(result.status.phase).toBe('ready');
});

it('rolls back source and endpoint admission refusal before an explicit retry', async () => {
  io.bytes.mockImplementationOnce(() => {
    throw new Error('No capacity');
  });
  await render();
  await step(0);
  expect(result.status.phase).toBe('failed');
  expect(closed).toHaveBeenCalledOnce();
  const admit = io.provider.mock.lastCall![2] as (bytes: readonly [number, number]) => {
    release(): void;
  };
  io.bytes.mockImplementationOnce(() => {
    throw new Error('No endpoint capacity');
  });
  expect(() => admit([100, 200])).toThrow('No endpoint capacity');
  const pair = admit([100, 200]);
  io.bytes.mockImplementationOnce(() => {
    throw new Error('No replacement endpoint capacity');
  });
  expect(() => admit([300, 400])).toThrow('No replacement endpoint capacity');
  act(() => result.retry());
  await step(50);
  expect(result.status.phase).toBe('ready');
  expect(io.graph.mock.lastCall![0].transitionBytes).toEqual([100, 200]);

  const replacement = admit([300, 400]);
  props = { ...props, pausedResultTime: 1.1 };
  await render();
  await step(100);
  expect(io.graph.mock.lastCall![0].transitionBytes).toEqual([400, 600]);
  pair.release();
  replacement.release();
  props = { ...props, pausedResultTime: 1.2 };
  await render();
  await step(150);
  expect(io.graph.mock.lastCall![0].transitionBytes).toBeNull();
});

it('releases unpublished raster on host loss and resumes only after readiness', async () => {
  const output = props.host.current;
  await render();
  props.host.current = null;
  await step(0);
  expect(result.status.phase).toBe('pending');
  expect(releases[0]).toHaveBeenCalledOnce();
  props.host.current = output;
  act(() => props.video.current!.dispatchEvent(new Event('timeupdate')));
  await step(50);
  expect(result.status.phase).toBe('ready');
});

it('requires explicit retry after context loss and ignores loss after disposal', async () => {
  await render();
  await step(0);
  const lost = io.factory.mock.lastCall![0].onContextLost as () => void;
  act(lost);
  await step(50);
  expect(result.status.phase).toBe('failed');
  expect(io.render).toHaveBeenCalledOnce();
  act(() => result.retry());
  await step(100);
  expect(result.status.phase).toBe('ready');
  expect(io.factory).toHaveBeenCalledTimes(2);
  props = { ...props, visible: false };
  await render();
  act(lost);
  expect(ticks.size).toBe(0);
  expect(result.status.phase).toBe('inactive');
});

it.each(['dissolve', 'fade-black', 'gl'] as const)(
  'keeps the composed owner for %s projects at Current quality outside the seam',
  async (type) => {
    props.preferences = { ...DEFAULT_QUICK_PREVIEW_PREFERENCES, frameRate: 'current' };
    props.cut = {
      file: new File(['source'], 'source.webm'),
      duration: 10,
      time: 0,
      edits: [
        {
          id: 'cut',
          kind: 'cut',
          start: 2,
          end: 4,
          requestedStart: 2,
          requestedEnd: 4,
          transition:
            type === 'gl'
              ? {
                  type,
                  before: 0.5,
                  after: 0.5,
                  selection: createGlTransitionSelection('BowTie')!,
                  easing: 'LINEAR',
                }
              : { type, before: 0.5, after: 0.5 },
        },
      ],
    };
    await render();
    expect(result.active).toBe(true);
    expect(io.factory).toHaveBeenCalledOnce();
    props = { ...props, playing: true, cut: { ...props.cut, time: 5 } };
    await render();
    expect(result.active).toBe(true);
    expect(io.factory).toHaveBeenCalledOnce();
    expect(io.dispose).not.toHaveBeenCalled();
  }
);

it('waits for attached background publication and resumes the same paused frame automatically', async () => {
  await render();
  await step(0);
  const front = props.host.current!.firstElementChild;
  props = {
    ...props,
    assetsPending: true,
    scene: {
      ...props.scene,
      background: {
        enabled: true,
        type: 'image',
        assetId: 'project-asset:attached',
        imageFit: 'cover',
        layout: { padding: 8, cornerRadius: 4 },
      },
    },
  };
  await render();
  await step(50);
  expect(io.prepare).toHaveBeenCalledOnce();
  expect(result.status.phase).toBe('pending');
  expect(props.host.current!.firstElementChild).toBe(front);
  props = { ...props, assetsPending: false };
  await render();
  await step(100);
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(result.status.phase).toBe('ready');
  expect(props.video.current!.currentTime).toBe(1.234567);
});

it('keeps the paused frame until the watermark image is published and then renders it', async () => {
  showReadout = true;
  const phases: string[] = [];
  let published = false;
  const defaultPrepare = io.prepare.getMockImplementation()!;
  io.prepare.mockImplementation((scene, dimensions, signal) => {
    if (scene.watermark?.mode === 'image' && !published) {
      return Promise.reject(new Error('asset-missing'));
    }
    return defaultPrepare(scene, dimensions, signal);
  });
  props = {
    ...props,
    onStatistics: (status) => phases.push(status.phase),
  };
  await render();
  await step(0);
  const front = props.host.current!.firstElementChild;
  expect(result.status.phase).toBe('ready');

  props = {
    ...props,
    assetsPending: true,
    scene: {
      ...props.scene,
      watermark: {
        ...createQuickEditWatermark(''),
        mode: 'image',
        image: {
          assetId: 'project-asset:watermark-png',
          width: 64,
          height: 64,
          size: 0.2,
          opacity: 1,
        },
      },
    },
  };
  await render();
  await step(50);
  expect(io.prepare).toHaveBeenCalledOnce();
  expect(result.status.phase).toBe('pending');
  expect(props.host.current!.firstElementChild).toBe(front);
  expect(phases).not.toContain('failed');
  expect(host.querySelector('[data-ui="gallery.videoReview.previewFailure"]')).toBeNull();

  published = true;
  props = { ...props, assetsPending: false };
  await render();
  await step(100);
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(result.status.phase).toBe('ready');
  expect(phases).not.toContain('failed');
  expect(host.querySelector('[data-ui="gallery.videoReview.previewFailure"]')).toBeNull();
  expect(props.video.current!.currentTime).toBe(1.234567);
});

it('surfaces terminal watermark asset unavailability when not pending and recovers on explicit retry', async () => {
  showReadout = true;
  let available = false;
  const defaultPrepare = io.prepare.getMockImplementation()!;
  io.prepare.mockImplementation((scene, dimensions, signal) => {
    if (scene.watermark?.mode === 'image' && !available) {
      return Promise.reject(new Error('asset-missing'));
    }
    return defaultPrepare(scene, dimensions, signal);
  });
  await render();
  await step(0);
  expect(result.status.phase).toBe('ready');

  props = {
    ...props,
    assetsPending: false,
    scene: {
      ...props.scene,
      watermark: {
        ...createQuickEditWatermark(''),
        mode: 'image',
        image: {
          assetId: 'project-asset:missing-watermark',
          width: 64,
          height: 64,
          size: 0.2,
          opacity: 1,
        },
      },
    },
  };
  await render();
  await step(50);
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(result.status.phase).toBe('failed');
  expect(host.querySelector('[data-ui="gallery.videoReview.previewFailure"]')).not.toBeNull();

  available = true;
  act(() => result.retry());
  await step(100);
  expect(io.prepare).toHaveBeenCalledTimes(3);
  expect(result.status.phase).toBe('ready');
  expect(host.querySelector('[data-ui="gallery.videoReview.previewFailure"]')).toBeNull();
});

it('does not publish again when persistence only reorders scene properties', async () => {
  props.scene.background = {
    enabled: true,
    type: 'image',
    assetId: 'background',
    imageFit: 'cover',
    layout: { blur: 8, padding: 40, cornerRadius: 12 },
  };
  await render();
  await step(100);
  const front = props.host.current!.firstChild;
  expect(io.render).toHaveBeenCalledOnce();
  props = {
    ...props,
    scene: {
      ...props.scene,
      background: {
        type: 'image',
        enabled: true,
        imageFit: 'cover',
        assetId: 'background',
        layout: { padding: 40, cornerRadius: 12, blur: 8 },
      },
    },
  };
  await render();
  await step(3000);
  expect(io.factory).toHaveBeenCalledOnce();
  expect(io.prepare).toHaveBeenCalledOnce();
  expect(io.render).toHaveBeenCalledOnce();
  expect(props.host.current!.firstChild).toBe(front);
  props = {
    ...props,
    scene: {
      ...props.scene,
      background: {
        enabled: true,
        type: 'image',
        assetId: 'background',
        imageFit: 'cover',
        layout: { padding: 45, cornerRadius: 12, blur: 8 },
      },
    },
  };
  await render();
  await step(3100);
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(io.render).toHaveBeenCalledTimes(2);
  props = { ...props, canonical: { width: 300, height: 150 } };
  await render();
  await step(3200);
  expect(io.render).toHaveBeenCalledTimes(3);
});

it('routes Current mode through the retained compositor when WebGPU is exposed', async () => {
  vi.stubGlobal('navigator', { gpu: {} });
  props.preferences = { ...DEFAULT_QUICK_PREVIEW_PREFERENCES };
  await render();
  expect(result.active).toBe(true);
  await step(0);
  expect(io.render).toHaveBeenCalledOnce();
  expect(io.render.mock.calls[0]![1].source.videoFrame()).toBeDefined();
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).not.toBeNull();
});

it('publishes geometry only with the matching completed front frame', async () => {
  const geometry = { resultTime: props.pausedResultTime };
  const report = vi.fn();
  props.onGeometry = report;
  const draw = io.render.getMockImplementation()!;
  io.render.mockImplementationOnce((...args: unknown[]) => ({ ...draw(...args), geometry }));
  await render();
  expect(report).not.toHaveBeenCalled();
  await step(0);
  expect(report).toHaveBeenLastCalledWith(
    { ...geometry, generation: 1, sceneGeneration: 1 },
    props.pausedSourceTime,
    props.sourceIdentity
  );
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).not.toBeNull();
  props.visible = false;
  await render();
  expect(report).toHaveBeenLastCalledWith(null, undefined, props.sourceIdentity);
});

it('delivers only the latest queued drag to the mounted paused owner and restores the baseline on cancel', async () => {
  const shape = createReviewRectangle(0, 4, 0);
  const lane = { enabled: true, instances: [], shapeClips: [shape] };
  const movement = createGraphicMovement();
  props.annotationMovement = { graphics: movement, subscribe: () => () => {} };
  props.scene.annotationEffects = { lane, snapshots: [], segments: [] };
  io.prepareGraphicsMove.mockImplementation(() => ({
    generation: 1,
    watermarkBounds: null,
    allocationAssets: assets,
    release: preparedRelease,
  }));
  await render();
  await step(0);
  const count = hookRenders;
  act(() => {
    for (let index = 1; index <= 60; index++) {
      const after = { ...lane, shapeClips: [{ ...shape, x: index / 100 }] };
      expect(movement.preview(lane, after)).toBe(true);
    }
  });
  expect(hookRenders).toBe(count);
  expect(result.status.phase).toBe('ready');
  await step(16);
  expect(io.prepareGraphicsMove).toHaveBeenCalledOnce();
  await step(32);
  expect(io.prepareGraphicsMove).toHaveBeenCalledOnce();
  expect(io.prepareGraphicsMove.mock.lastCall?.[1].annotationEffects.lane.shapeClips[0].x).toBe(
    0.6
  );
  expect(shape.x).not.toBe(0.6);
  act(() => movement.clear());
  await step(48);
  await step(64);
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(io.prepare.mock.lastCall?.[0].annotationEffects.lane.shapeClips[0].x).toBe(shape.x);
  props.pausedResultTime += 1;
  await render();
  act(() => {
    expect(movement.preview(lane, { ...lane, shapeClips: [{ ...shape, x: 0.3 }] })).toBe(true);
  });
  expect(result.status.phase).toBe('pending');
  act(() => movement.clear());
  props.playing = true;
  await render();
  expect(movement.preview(lane, lane)).toBe(false);
});

it('coalesces paused graphic poses only within their captured scene and keeps copies on the binding path', () => {
  const shape = createReviewRectangle(0, 3, 0);
  const lane = { enabled: true, instances: [], shapeClips: [shape] };
  props.scene.annotationEffects = { lane, snapshots: [], segments: [] };
  const base = resolvePresentationDescription(props, {}, null, false, null).description;
  const moved = (x: number) => ({ ...lane, shapeClips: [{ ...shape, x }] });
  const a = graphicDraft(base, lane, moved(0.22))!;
  const b = graphicDraft(base, lane, moved(0.35))!;
  expect(a.scene.annotationEffects?.lane.shapeClips?.[0]?.x).toBe(0.22);
  expect(base.scene.annotationEffects?.lane.shapeClips?.[0]?.x).toBe(shape.x);
  expect(canCoalescePresentationInteraction(a, b)).toBe(true);
  expect(canCoalescePresentationInteraction(a, base)).toBe(false);
  const seek = resolvePresentationDescription(
    { ...props, pausedResultTime: 2 },
    {},
    null,
    false,
    null
  );
  expect(
    canCoalescePresentationInteraction(a, graphicDraft(seek.description, lane, moved(0.4))!)
  ).toBe(false);
  expect(
    graphicDraft(base, lane, { ...lane, shapeClips: [shape, { ...shape, id: 'copy' }] })
  ).toBeNull();
});

it('coalesces only one annotation draft while retaining every unrelated source and scene invariant', () => {
  const before: ReviewAnnotationEffect = {
    id: 'drag',
    snapshotId: 'source',
    enabled: true,
    start: 0,
    end: 5,
    attachment: 'content',
    order: 0,
    transform: { x: 0.1, y: 0.1, width: 0.2, height: 0.1, rotation: 0 },
    controls: { title: 'Title' },
  };
  props.annotationGesture = before;
  props.scene.annotationEffects = {
    lane: { enabled: true, instances: [before, { ...before, id: 'other' }] },
    snapshots: [],
    segments: [],
  };
  const describe = (input: ReviewPreviewPresentationInput) =>
    resolvePresentationDescription(input, {}, null, true, null).description;
  const first = describe(props);
  const scene = {
    ...props.scene,
    annotationEffects: {
      ...props.scene.annotationEffects,
      lane: {
        enabled: true,
        instances: [
          {
            ...before,
            transform: { ...before.transform, x: 0.3 },
            controls: { title: 'Changed' },
            anchors: { tip: { x: 0.2, y: 0.2 } },
          },
          { ...before, id: 'other' },
        ],
      },
    },
  };
  const next = { ...props, scene };
  expect(canCoalescePresentationInteraction(first, describe(next))).toBe(true);
  for (const changed of [
    { ...next, sourceIdentity: 'another-source' },
    { ...next, pausedSourceTime: 2 },
    { ...next, pausedResultTime: 2 },
    { ...next, css: { width: 600, height: 300 } },
    { ...next, preferences: { ...next.preferences, renderer: 'legacy' as const } },
    { ...next, annotationGesture: undefined },
    { ...next, annotationGesture: { ...before, transform: { ...before.transform, y: 0.3 } } },
    {
      ...next,
      scene: {
        ...scene,
        showEditorComments: false,
        comments: [{ ...createCanvasComment({ id: 'new', at: 1 }), resolvedText: 'Note' }],
      },
    },
    {
      ...next,
      scene: {
        ...scene,
        annotationEffects: {
          ...scene.annotationEffects,
          lane: {
            enabled: true,
            instances: [
              scene.annotationEffects.lane.instances[0]!,
              { ...before, id: 'other', transform: { ...before.transform, x: 0.4 } },
            ],
          },
        },
      },
    },
  ])
    expect(canCoalescePresentationInteraction(first, describe(changed))).toBe(false);
  expect(
    canCoalescePresentationInteraction(
      first,
      resolvePresentationDescription(next, {}, null, false, null).description
    )
  ).toBe(false);
});

it.each(['border', 'spotlight'] as const)(
  'coalesces only the selected %s area during a paused gesture',
  (kind) => {
    const region = createQuickEditZoomRegion({ id: 'moving-area', at: 0, duration: 5 });
    const area =
      kind === 'border'
        ? createQuickEditBorder()
        : { ...createQuickEditSpotlight(), effect: 'magnify' as const };
    const selected = { ...region, [kind]: area };
    const other = { ...selected, id: 'other-area' };
    const input = {
      ...props,
      scene: { ...props.scene, zoomRegions: [selected, other] },
      focusAreaGesture: { id: selected.id, kind, sequence: 1 },
    };
    const describe = (value: ReviewPreviewPresentationInput, interacting = true) =>
      resolvePresentationDescription(value, {}, null, interacting, null).description;
    const first = describe(input);
    const moved = { ...selected, [kind]: { ...area, area: { ...area.area, x: 0.4 } } };
    const next = { ...input, scene: { ...input.scene, zoomRegions: [moved, other] } };
    expect(canCoalescePresentationInteraction(first, describe(next))).toBe(true);
    for (const changed of [
      { ...next, seekRevision: 1 },
      { ...next, pausedResultTime: 2 },
      { ...next, sourceIdentity: 'different recording' },
      { ...next, css: { width: 900, height: 600 } },
      { ...next, focusAreaGesture: { id: other.id, kind, sequence: 1 } },
      { ...next, focusAreaGesture: { id: selected.id, kind, sequence: 2 } },
      { ...next, scene: { ...next.scene, zoomRegions: [{ ...moved, end: 6 }, other] } },
      { ...next, scene: { ...next.scene, zoomRegions: [moved, { ...moved, id: other.id }] } },
    ])
      expect(canCoalescePresentationInteraction(first, describe(changed))).toBe(false);
    expect(canCoalescePresentationInteraction(first, describe(next, false))).toBe(false);
  }
);

it('coalesces the dragged border key across its projected cut slices', () => {
  const border = createQuickEditBorder();
  const base = createQuickEditZoomRegion({ id: 'authored', at: 0, duration: 5 });
  const region = {
    ...base,
    border,
    keys: [
      { id: 'selected', family: 'border' as const, at: 0, border },
      { id: 'following', family: 'border' as const, at: 1, border },
    ],
  };
  const slice = { ...region, id: 'authored:slice:1', start: 2.5 };
  const unrelated = { ...base, id: 'authored:slice:other', border };
  const movedBorder = { ...border, area: { ...border.area, x: 0.4 } };
  const movedKey = { ...region.keys[0]!, border: movedBorder };
  const moved = { ...region, border: movedBorder, keys: [movedKey, region.keys[1]!] };
  const movedSlice = { ...slice, border: movedBorder, keys: moved.keys };
  const gesture = {
    id: region.id,
    projectedRegionIds: [region.id, slice.id],
    keyId: movedKey.id,
    kind: 'border' as const,
    sequence: 1,
  };
  const describe = (
    zoomRegions: ReviewPreviewPresentationInput['scene']['zoomRegions'],
    focusAreaGesture = gesture
  ) =>
    resolvePresentationDescription(
      {
        ...props,
        scene: { ...props.scene, zoomRegions },
        focusAreaGesture,
      },
      {},
      null,
      true,
      null
    ).description;
  const first = describe([region, slice, unrelated]);
  expect(canCoalescePresentationInteraction(first, describe([moved, movedSlice, unrelated]))).toBe(
    true
  );
  for (const changed of [
    describe([moved, movedSlice, { ...unrelated, border: movedBorder }]),
    describe([moved, { ...movedSlice, start: 2.75 }, unrelated]),
    describe([
      { ...moved, keys: [movedKey, { ...region.keys[1]!, border: movedBorder }] },
      movedSlice,
      unrelated,
    ]),
    describe([
      { ...moved, border: { ...border, area: { ...border.area, x: 0.2 } } },
      movedSlice,
      unrelated,
    ]),
    describe([moved, movedSlice, unrelated], { ...gesture, keyId: 'following' }),
  ])
    expect(canCoalescePresentationInteraction(first, changed)).toBe(false);
});

it('refreshes a paused frame when only the transition scope changes', () => {
  const describe = resolvePresentationDescription;
  const range = { id: 'scope', start: 1, end: 3, requestedStart: 1, requestedEnd: 3 };
  const effect = { type: 'fade-black' as const };
  const edit = { ...range, kind: 'transition' as const, split: 2, effect };
  const cut = { file: new File(['video'], 'a.webm'), time: 2, duration: 5, edits: [edit] };
  const first = describe({ ...props, cut }, {}, null, false, null);
  const sourceOnly = { ...edit, effect: { ...effect, scope: 'video' as const } };
  const changed = describe(
    { ...props, cut: { ...cut, edits: [sourceOnly] } },
    {},
    null,
    false,
    first
  );
  expect(changed.generation).toBe(first.generation + 1);
  expect(
    describe(
      { ...props, cut: { ...cut, time: 2.1, edits: [sourceOnly] } },
      {},
      null,
      false,
      changed
    )
  ).toBe(changed);
});

it('uses manual preview for separable cursor overrides and native preview for inherit or embedded-fallback', () => {
  function Harness({ input }: { input: ReviewPreviewPresentationInput }) {
    result = useReviewPreviewPresentation(input);
    return null;
  }
  const separateFacts = {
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
          x: 100,
          y: 50,
          visible: true,
          recordingPoint: { x: 0.5, y: 0.5 },
          observation: 'observed' as const,
        },
      ],
    },
    actionEvents: [],
    signals: [],
  };
  const appearance = {
    mode: 'dynamic' as const,
    set: 'apple' as const,
    shape: 'arrow' as const,
    size: 48,
    color: '#000000',
    outline: '#ffffff',
    shadow: true,
  };
  const baseInput: ReviewPreviewPresentationInput = {
    ...props,
    preferences: {
      ...DEFAULT_QUICK_PREVIEW_PREFERENCES,
      frameRate: 'current',
      pausedQuality: 'same',
    },
    scene: { ...props.scene, zoomRegions: [], keys: [], clicks: [], comments: [] },
  };

  act(() => {
    root.render(
      <Harness
        input={{
          ...baseInput,
          scene: {
            ...baseInput.scene,
            cursorAppearance: { ...appearance, mode: 'inherit' },
            recordedCursor: separateFacts,
          },
        }}
      />
    );
  });
  expect(result.active).toBe(false);

  act(() => {
    root.render(
      <Harness
        input={{
          ...baseInput,
          scene: {
            ...baseInput.scene,
            cursorAppearance: appearance,
            recordedCursor: {
              ...separateFacts,
              cursorTrack: { ...separateFacts.cursorTrack, captureMode: 'embedded-fallback' },
            },
          },
        }}
      />
    );
  });
  expect(result.active).toBe(false);

  act(() => {
    root.render(
      <Harness
        input={{
          ...baseInput,
          scene: {
            ...baseInput.scene,
            cursorAppearance: appearance,
            recordedCursor: separateFacts,
          },
        }}
      />
    );
  });
  expect(result.active).toBe(true);
});

it('settles a paused frame stopped inside a cut instead of keeping preview updating indefinitely', async () => {
  showReadout = true;
  let position: ReturnType<NonNullable<ReviewPreviewPresentationInput['readPosition']>> = {
    epoch: 1,
    mapRevision: 1,
    resultTime: props.pausedResultTime,
    source: {
      kind: 'video',
      sourceTime: props.pausedSourceTime,
      mediaTime: props.pausedSourceTime,
      segmentId: 'video:0',
    },
    media: { sourceId: props.sourceIdentity, time: props.pausedSourceTime },
  };
  props.readPosition = () => position;

  await render();
  await step(0);
  expect(result.status.phase).toBe('ready');
  expect(io.render).toHaveBeenCalledOnce();
  expect(host.querySelector('[data-ui="gallery.videoReview.previewWaiting"]')).toBeNull();

  position = {
    epoch: 2,
    mapRevision: 1,
    resultTime: null,
    source: null,
    media: { sourceId: props.sourceIdentity, time: 3 },
  };
  props.video.current!.currentTime = 3;
  props = {
    ...props,
    playing: false,
    pausedSourceTime: 3,
    pausedResultTime: 2,
    seekRevision: 1,
    sourceToResult: () => null,
    readPosition: () => position,
  };
  await render();
  await step(50);
  act(() => {
    props.video.current!.dispatchEvent(new Event('seeked'));
    props.video.current!.dispatchEvent(new Event('timeupdate'));
  });
  await step(100);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(1100);
  });

  expect(result.status.phase).toBe('ready');
  expect(io.render).toHaveBeenCalledTimes(2);
  expect(io.render.mock.lastCall![1]).toMatchObject({ sourceTime: 3, resultTime: 2 });
  expect(host.querySelector('[data-ui="gallery.videoReview.previewWaiting"]')).toBeNull();
  expect(ticks.size).toBe(0);

  act(() => {
    props.video.current!.dispatchEvent(new Event('timeupdate'));
  });
  await step(1250);
  expect(result.status.phase).toBe('ready');
  expect(io.render).toHaveBeenCalledTimes(2);
  expect(ticks.size).toBe(0);
});

it('coalesces paused radius gestures on the interactive raster and settles detailed on release', async () => {
  const baseline: ReviewAnnotationEffect = {
    id: 'radius-callout',
    snapshotId: 'effect:callout',
    enabled: true,
    start: 0,
    end: 4,
    attachment: 'content',
    order: 0,
    transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
    controls: { radius: 8 },
  };
  const withRadius = (radius: number) => ({
    ...props.scene,
    annotationEffects: {
      lane: {
        enabled: true,
        instances: [{ ...baseline, controls: { radius } }],
      },
      snapshots: [],
      segments: [],
    },
  });
  const phases: string[] = [];
  props = {
    ...props,
    preferences: { ...DEFAULT_QUICK_PREVIEW_PREFERENCES, pausedQuality: 'detailed' },
    css: { width: 100, height: 50 },
    interacting: false,
    scene: withRadius(8),
    onStatistics: (status) => phases.push(status.phase),
  };

  await render();
  await step(0);
  expect(result.status.phase).toBe('ready');
  expect(io.prepare).toHaveBeenCalledTimes(1);
  expect(io.prepare.mock.calls[0]![1].backing).toEqual({ width: 200, height: 100 });
  expect(io.prepare.mock.calls[0]![0].annotationEffects.lane.instances[0].controls.radius).toBe(8);
  const initialFront = props.host.current!.querySelector('canvas[data-preview-front="true"]');
  expect(initialFront).not.toBeNull();

  props = {
    ...props,
    annotationGesture: baseline,
    scene: withRadius(10),
  };
  await render();
  await step(50);
  expect(result.status.phase).toBe('ready');
  expect(io.prepare).toHaveBeenCalledTimes(2);
  expect(io.prepare.mock.calls[1]![1].backing).toEqual({ width: 100, height: 50 });
  expect(io.prepare.mock.calls[1]![0].annotationEffects.lane.instances[0].controls.radius).toBe(10);
  const gestureFront = props.host.current!.querySelector('canvas[data-preview-front="true"]');
  expect(gestureFront).not.toBeNull();
  expect(gestureFront).not.toBe(initialFront);
  expect(releases[0]).toHaveBeenCalledOnce();
  expect(releases[1]).not.toHaveBeenCalled();

  const compose = io.render.getMockImplementation()!;
  const firstStepGate = Promise.withResolvers<void>();
  io.render.mockImplementationOnce(async (...args) => {
    const completed = compose(...args);
    await firstStepGate.promise;
    return completed;
  });

  phases.length = 0;
  const rendersBeforeSteps = hookRenders;

  props = { ...props, scene: withRadius(12) };
  await render();
  expect(result.status.phase).toBe('ready');
  expect(phases).not.toContain('pending');
  expect(hookRenders).toBe(rendersBeforeSteps + 1);
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(gestureFront);

  await step(100);
  expect(io.prepare).toHaveBeenCalledTimes(3);
  expect(io.prepare.mock.calls[2]![1].backing).toEqual({ width: 100, height: 50 });
  expect(io.prepare.mock.calls[2]![0].annotationEffects.lane.instances[0].controls.radius).toBe(12);
  expect(io.render).toHaveBeenCalledTimes(3);
  const inFlightSignal = io.render.mock.lastCall![2] as AbortSignal;
  expect(inFlightSignal.aborted).toBe(false);

  props = { ...props, scene: withRadius(16) };
  await render();
  expect(result.status.phase).toBe('ready');
  expect(phases).not.toContain('pending');
  expect(hookRenders).toBe(rendersBeforeSteps + 2);
  expect(inFlightSignal.aborted).toBe(false);

  props = { ...props, scene: withRadius(20) };
  await render();
  expect(result.status.phase).toBe('ready');
  expect(phases).not.toContain('pending');
  expect(hookRenders).toBe(rendersBeforeSteps + 3);
  expect(inFlightSignal.aborted).toBe(false);

  await act(async () => {
    firstStepGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(releases[1]).toHaveBeenCalledOnce();
  expect(releases[2]).not.toHaveBeenCalled();

  const staleGestureGate = Promise.withResolvers<void>();
  io.render.mockImplementationOnce(async (...args) => {
    const completed = compose(...args);
    await staleGestureGate.promise;
    return completed;
  });
  await step(150);
  expect(io.prepare).toHaveBeenCalledTimes(4);
  expect(io.prepare.mock.calls[3]![1].backing).toEqual({ width: 100, height: 50 });
  expect(io.prepare.mock.calls[3]![0].annotationEffects.lane.instances[0].controls.radius).toBe(20);
  const preparedRadii = io.prepare.mock.calls.map(
    ([scene]) => scene.annotationEffects.lane.instances[0].controls.radius
  );
  expect(preparedRadii).toEqual([8, 10, 12, 20]);
  const staleSignal = io.render.mock.lastCall![2] as AbortSignal;
  expect(staleSignal.aborted).toBe(false);
  const staleRelease = releases.at(-1)!;
  const frontBeforeRelease = props.host.current!.querySelector('canvas[data-preview-front="true"]');

  props = { ...props, annotationGesture: undefined, scene: withRadius(20) };
  await render();
  expect(staleSignal.aborted).toBe(true);
  await act(async () => {
    staleGestureGate.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
  expect(staleRelease).toHaveBeenCalledOnce();
  expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(
    frontBeforeRelease
  );

  await step(200);
  expect(io.prepare).toHaveBeenCalledTimes(5);
  expect(io.prepare.mock.calls[4]![1].backing).toEqual({ width: 200, height: 100 });
  expect(io.prepare.mock.calls[4]![0].annotationEffects.lane.instances[0].controls.radius).toBe(20);
  expect(result.status.phase).toBe('ready');
  expect(releases[2]).toHaveBeenCalledOnce();
  expect(releases.at(-1)).not.toHaveBeenCalled();
  expect(io.factory).toHaveBeenCalledOnce();
  expect(io.dispose).not.toHaveBeenCalled();
});

it.each(['seek', 'play'] as const)(
  'bypasses paused annotation gesture coalescing on %s and releases stale gesture work',
  async (interrupt) => {
    const baseline: ReviewAnnotationEffect = {
      id: 'radius-callout',
      snapshotId: 'effect:callout',
      enabled: true,
      start: 0,
      end: 4,
      attachment: 'content',
      order: 0,
      transform: { x: 0.1, y: 0.1, width: 0.3, height: 0.2, rotation: 0 },
      controls: { radius: 8 },
    };
    const withRadius = (radius: number) => ({
      ...props.scene,
      annotationEffects: {
        lane: {
          enabled: true,
          instances: [{ ...baseline, controls: { radius } }],
        },
        snapshots: [],
        segments: [],
      },
    });
    props = {
      ...props,
      preferences: { ...DEFAULT_QUICK_PREVIEW_PREFERENCES, pausedQuality: 'detailed' },
      css: { width: 100, height: 50 },
      interacting: false,
      scene: withRadius(8),
    };

    await render();
    await step(0);
    expect(result.status.phase).toBe('ready');

    props = {
      ...props,
      annotationGesture: baseline,
      scene: withRadius(10),
    };
    await render();
    await step(50);
    expect(result.status.phase).toBe('ready');
    expect(io.prepare.mock.calls[1]![1].backing).toEqual({ width: 100, height: 50 });

    const compose = io.render.getMockImplementation()!;
    const staleGate = Promise.withResolvers<void>();
    io.render.mockImplementationOnce(async (...args) => {
      const completed = compose(...args);
      await staleGate.promise;
      return completed;
    });
    props = { ...props, scene: withRadius(12) };
    await render();
    await step(100);
    const staleSignal = io.render.mock.lastCall![2] as AbortSignal;
    const staleRelease = releases.at(-1)!;
    const frontBeforeInterrupt = props.host.current!.querySelector(
      'canvas[data-preview-front="true"]'
    );
    expect(staleSignal.aborted).toBe(false);

    if (interrupt === 'seek') {
      props = {
        ...props,
        seekRevision: 1,
        pausedSourceTime: 2.25,
        pausedResultTime: 2,
        scene: withRadius(14),
      };
    } else {
      props.video.current!.currentTime = 2.25;
      props = {
        ...props,
        playing: true,
        scene: withRadius(14),
      };
    }
    await render();
    expect(staleSignal.aborted).toBe(true);
    expect(result.status.phase).toBe('pending');

    await act(async () => {
      staleGate.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(staleRelease).toHaveBeenCalledOnce();
    expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).toBe(
      frontBeforeInterrupt
    );

    await step(150);
    expect(result.status.phase).toBe('ready');
    expect(io.prepare.mock.lastCall![0].annotationEffects.lane.instances[0].controls.radius).toBe(
      14
    );
    expect(io.render.mock.lastCall![1]).toMatchObject({ sourceTime: 2.25, resultTime: 2 });
    expect(props.host.current!.querySelector('canvas[data-preview-front="true"]')).not.toBe(
      frontBeforeInterrupt
    );
    expect(releases[1]).toHaveBeenCalledOnce();
    expect(releases.at(-1)).not.toHaveBeenCalled();
  }
);

it('ignores batched stale same-source failure on stage and reports current scene failure', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800);
  const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(450);
  const video = createRef<HTMLVideoElement>();
  const source = { width: 640, height: 360, duration: 10, mimeType: 'video/webm', size: 1 };
  const background = { enabled: false as const };
  const onPresentedTime = vi.fn();
  const onPresentationStatus = vi.fn();
  const preferences = {
    ...DEFAULT_QUICK_PREVIEW_PREFERENCES,
    pausedQuality: 'detailed' as const,
  };
  let positionTime = 1;
  const readPosition = () => ({
    epoch: 1,
    mapRevision: 1,
    resultTime: positionTime,
    source: {
      kind: 'video' as const,
      sourceTime: positionTime,
      mediaTime: positionTime,
      segmentId: 'source',
    },
    media: { sourceId: 'blob:source', time: positionTime },
  });
  const baseRender = io.render.getMockImplementation()!;
  io.render.mockImplementation((prepared, frame) => ({
    ...baseRender(prepared, frame),
    geometry: reviewPresentedGeometry(
      { source, background, zoomRegions: [], comments: [], keys: [], clicks: [] },
      { canonical: source, backing: { width: 720, height: 360 } },
      frame.resultTime,
      { scale: 1, centerX: 0.5, centerY: 0.5 }
    ),
  }));
  const renderStage = (resultTime: number, seekRevision: number) =>
    root.render(
      <ReviewStage
        source={source}
        url="blob:source"
        video={video}
        drawing={false}
        region={undefined}
        scene={{
          background,
          camera: { scale: 1, centerX: 0.5, centerY: 0.5 },
          focus: { regions: [], time: resultTime },
        }}
        preview={{
          playing: false,
          preferences,
          readPosition,
          seekRevision,
          sourceToResult: (value) => value,
          onPresentedTime,
          onPresentationStatus,
        }}
        onRegion={vi.fn()}
        onReady={vi.fn()}
        onTime={vi.fn()}
        onPlaying={vi.fn()}
        onError={vi.fn()}
      />
    );
  try {
    await act(async () => {
      renderStage(1, 0);
    });
    Object.defineProperty(video.current!, 'readyState', { configurable: true, value: 2 });
    video.current!.currentTime = 1;
    await act(async () => {
      renderStage(1, 0);
    });
    await step(0);
    expect(io.prepare).toHaveBeenCalledTimes(1);
    expect(onPresentedTime).toHaveBeenCalledOnce();
    const initialGeneration = onPresentedTime.mock.calls[0]![2].generation as number;
    expect(initialGeneration).toBeGreaterThan(0);
    expect(onPresentationStatus).not.toHaveBeenCalled();

    const staleGate = Promise.withResolvers<Awaited<ReturnType<typeof io.prepare>>>();
    io.prepare.mockImplementationOnce(() => staleGate.promise);
    positionTime = 2;
    video.current!.currentTime = 2;
    await act(async () => {
      renderStage(2, 1);
    });
    await step(50);
    expect(io.prepare).toHaveBeenCalledTimes(2);
    expect(onPresentationStatus).not.toHaveBeenCalled();

    const currentGate = Promise.withResolvers<Awaited<ReturnType<typeof io.prepare>>>();
    io.prepare.mockImplementationOnce(() => currentGate.promise);
    await act(async () => {
      staleGate.reject(new Error('old scene failure'));
      for (let index = 0; index < 6; index++) await Promise.resolve();
      positionTime = 3;
      video.current!.currentTime = 3;
      renderStage(3, 2);
    });
    expect(onPresentationStatus).not.toHaveBeenCalled();
    expect(host.querySelector('[data-ui="gallery.videoReview.previewFailure"]')).toBeNull();

    await step(100);
    expect(io.prepare).toHaveBeenCalledTimes(3);
    expect(onPresentationStatus).not.toHaveBeenCalled();

    await act(async () => {
      currentGate.reject(new Error('current scene failure'));
      for (let index = 0; index < 6; index++) await Promise.resolve();
    });
    expect(onPresentationStatus).toHaveBeenCalledExactlyOnceWith('blob:source', {
      phase: 'failed',
      generation: initialGeneration + 2,
      currentScene: true,
    });
    expect(host.querySelector('[data-ui="gallery.videoReview.previewFailure"]')).not.toBeNull();
  } finally {
    width.mockRestore();
    height.mockRestore();
  }
});

it('applies click position preview drafts to point clicks without altering gesture cues and clears on null', () => {
  const pointCue = {
    id: 'click-point',
    settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' as const },
    point: { x: 0.2, y: 0.3 },
    anchor: 1,
    start: 0.8,
    end: 1.4,
  };
  const gestureCue = {
    id: 'click-gesture',
    settings: { ...REVIEW_CLICK_DEFAULT, effect: 'ripple' as const },
    point: { x: 0.4, y: 0.4 },
    anchor: 1,
    start: 0.8,
    end: 1.4,
    gesture: { path: [{ time: 1, x: 0.4, y: 0.4 }] },
  };
  const input: ReviewPreviewPresentationInput = {
    ...props,
    scene: {
      ...props.scene,
      clicks: [pointCue, gestureCue],
    },
  };
  const base = resolvePresentationDescription(input, {}, null, false, null);
  expect(base.description.scene.clicks[0]!.point).toEqual({ x: 0.2, y: 0.3 });

  const drafted = resolvePresentationDescription(input, {}, null, true, base, {
    'click-point': { x: 0.75, y: 0.65 },
    'click-gesture': { x: 0.9, y: 0.9 },
  });
  expect(drafted.generation).toBe(base.generation + 1);
  expect(drafted.description.scene.clicks[0]!.point).toEqual({ x: 0.75, y: 0.65 });
  expect(drafted.description.scene.clicks[1]!.point).toEqual({ x: 0.4, y: 0.4 });

  const cleared = resolvePresentationDescription(input, {}, null, false, drafted, {});
  expect(cleared.description.scene.clicks[0]!.point).toEqual({ x: 0.2, y: 0.3 });
});

it('updates the layer during a single handle drag and restores its projection on cancel', async () => {
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  track.position.layout = { kind: 'window' };
  const title = createReviewAnnotationTextClip('title', 'R7 TEST 42', 0, 3, 0);
  const local = createReviewRectangle(0, 3, 1, true);
  const canvas = createReviewRectangle(0, 3, 2);
  const before = { enabled: true, instances: [], textClips: [title], shapeClips: [local, canvas] };
  track.bindings = [
    { kind: 'label', id: 'label', itemId: title.id, position: 'layer', time: 'project' },
    { kind: 'shape', id: 'shape', itemId: local.id, position: 'layer', time: 'project' },
  ];
  const montage = prepareSequenceExecution(
    sequence,
    props.canonical,
    { read: vi.fn() },
    { ...createQuickEditAdvancedContent(), annotationEffects: before }
  );
  props.montage = montage;
  props.scene.annotationEffects = { lane: before, snapshots: [], segments: [] };
  const create = presentationSession.createManualPresentationOwner;
  const descriptions: Parameters<ReturnType<typeof create>['update']>[0][] = [];
  vi.spyOn(presentationSession, 'createManualPresentationOwner').mockImplementation((...args) => {
    const owner = create(...args);
    const update = owner.update.bind(owner);
    vi.spyOn(owner, 'update').mockImplementation((...values) => {
      descriptions.push(values[0]);
      return update(...values);
    });
    return owner;
  });
  await render();
  const baseline = descriptions.at(-1)!;
  const sample = () => descriptions.at(-1)!.montage!.projection.frameAt(1).layers[0]!.bindings;
  for (const rotation of [0.3, -0.6]) {
    const after = {
      ...before,
      textClips: [{ ...title, transform: { ...title.transform, rotation } }],
    };
    props.graphicGesture = { before, after };
    props.scene.annotationEffects = { ...props.scene.annotationEffects, lane: after };
    await render();
    expect(sample().find((item) => item.binding.kind === 'label')?.owner).toMatchObject({
      transform: { rotation },
    });
    const presented = descriptions.at(-1)!;
    expect(presented.graphicsBase).toBe(baseline);
    expect(presented.scene.annotationEffects?.lane.textClips).toEqual([]);
    expect(presented.scene.annotationEffects?.lane.shapeClips).toEqual([canvas]);
    expect(presented.montage?.media).toBe(montage.media);
  }
  const resized = { ...local, x: 0.25, width: 0.5 };
  const after = { ...before, shapeClips: [resized, canvas] };
  props.graphicGesture = { before, after };
  props.scene.annotationEffects = { ...props.scene.annotationEffects, lane: after };
  await render();
  expect(sample().find((item) => item.binding.kind === 'shape')?.owner).toMatchObject(resized);
  props.graphicGesture = undefined;
  props.scene.annotationEffects = { ...props.scene.annotationEffects, lane: before };
  await render();
  expect(descriptions.at(-1)).toBe(baseline);
  expect(sample().find((item) => item.binding.kind === 'label')?.owner).toMatchObject(title);
  expect(sample().find((item) => item.binding.kind === 'shape')?.owner).toMatchObject(local);
});

it('uses the frame scheduler at Current quality until the last speed edge is removed', async () => {
  props.preferences = { ...DEFAULT_QUICK_PREVIEW_PREFERENCES, frameRate: 'current' };
  const speed = {
    id: 'speed',
    kind: 'speed' as const,
    start: 0,
    end: 3,
    requestedStart: 0,
    requestedEnd: 3,
    rate: 2,
    audio: 'speed' as const,
  };
  const ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 3, curve: 'smooth', inSeconds: 1, outSeconds: 0 },
    { mode: 'speed', rate: 2 }
  ).store();
  props.cut = {
    file: new File([], 'clip.webm'),
    duration: 3,
    time: 0,
    edits: [{ ...speed, ramp }],
  };
  await render();
  expect(result.active).toBe(true);
  props = { ...props, playing: true };
  await render();
  expect(result.active).toBe(true);
  props = { ...props, cut: { ...props.cut!, edits: [speed] } };
  await render();
  expect(result.active).toBe(false);
});
