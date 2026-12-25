// @vitest-environment jsdom
import { createQuickEditAdvancedContent } from '../../features/video/review/advanced/defaults';
import { createLiveTool } from './live-region-edit';
import type { QuickEditCanvasSize } from '../../features/video/review/advanced/types';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { act, StrictMode, Fragment } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createGraphicSelection } from './annotation-effects-editor';
import { shapeParent } from '../../features/video/project/motion/shape-parent';
import { createReviewAnnotationTextClip } from '../../features/video/review/annotation-effects/text-animation';
import { createReviewRectangle } from '../../features/video/review/annotation-effects/shape';
import { PreviewMonitorContext, originalView } from './preview-monitor';
import { ReviewStageBinding } from './stage-binding';
import { evaluateQuickEditCameraAtTime } from '../../features/video/review/advanced/scene';
import { evaluateQuickEditSpotlightsAtTime } from '../../features/video/review/advanced/focus';
import { resolveQuickEditFocusKeyPresentedTime } from '../../features/video/review/advanced/focus-keyframes';
import {
  DEFAULT_CAMERA_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE,
} from '../../features/video/project/motion/spatial';
import type { ReviewStage } from './stage';
import { ReviewSequenceContext, useSequenceExecution } from './use-sequence';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { prepareSequenceExecution } from '../../workflows/video-review/sequence-frames';
import { spatialFocus, createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';

import { projectReviewFocus } from '../../features/video/review/focus-edits';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import { buildReviewTimeMap } from '../../features/video/review/timeline';

const backgroundImageCalls: Array<{
  background: Parameters<typeof import('./use-review-background').useReviewBackgroundImage>[0];
  pending: Parameters<typeof import('./use-review-background').useReviewBackgroundImage>[1];
  options: Parameters<typeof import('./use-review-background').useReviewBackgroundImage>[2];
}> = [];
vi.mock('./use-review-background', () => ({
  useReviewBackgroundImage: (
    background: Parameters<typeof import('./use-review-background').useReviewBackgroundImage>[0],
    pending?: boolean,
    options?: { verifyRaster?: boolean }
  ) => {
    backgroundImageCalls.push({ background, pending, options });
    return { url: undefined, failed: false, retry: vi.fn() };
  },
}));

let graphics: Parameters<typeof ReviewStage>[0]['annotationEffects'];
let cursorPath: Parameters<typeof ReviewStage>[0]['cursorPath'];
let reportGeometry: Parameters<typeof ReviewStage>[0]['onAnnotationGeometry'];
let stageEditing: Parameters<typeof ReviewStage>[0]['annotationEditing'];
let outerFadePlan: Parameters<typeof ReviewStage>[0]['outerFadePlan'];
let watermark: Parameters<typeof ReviewStage>[0]['watermark'];
let scene: Parameters<typeof ReviewStage>[0]['scene'];
let zoom: Parameters<typeof ReviewStage>[0]['zoom'];
let capturedExecution: ReturnType<typeof useSequenceExecution>;
vi.mock('./stage', () => ({
  ReviewStage: (props: Parameters<typeof ReviewStage>[0]) => {
    capturedExecution = useSequenceExecution();
    graphics = props.annotationEffects;
    stageEditing = props.annotationEditing;
    cursorPath = props.cursorPath;
    reportGeometry = props.onAnnotationGeometry;
    outerFadePlan = props.outerFadePlan;
    scene = props.scene;
    watermark = props.watermark;
    zoom = props.zoom;
    return props.previewOverlay ?? null;
  },
}));

it('restores only enabled editing tools on an isolated source', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const original = originalView('screen');
  const onGeometry = vi.fn();
  const path = {
    authoredMotion: true,
    path: {
      version: 1 as const,
      mode: 'follow' as const,
      smoothing: 0.5,
      sensitivity: 0.5,
      gapPolicy: 'hold' as const,
      segments: [],
    },
    time: 1,
    onChange: vi.fn(),
    onSeek: vi.fn(),
  };
  const editor = { liveTool: createLiveTool() };
  const binding = {
    editor,
    selectedId: null,
    time: 1,
  } as unknown as Parameters<typeof ReviewStage>[0]['annotationEditing'];
  const render = (view: typeof original) =>
    act(() =>
      root.render(
        <PreviewMonitorContext.Provider
          value={{
            sequence: sequenceFixture(),
            view,
            target: view,
            webcam: false,
            watermark: false,
            select: vi.fn(),
          }}
        >
          <ReviewStageBinding
            url="blob:source"
            source={{ duration: 10, width: 640, height: 360, mimeType: 'video/webm', size: 10 }}
            video={{ current: null }}
            drawing={false}
            region={undefined}
            zoomRegions={[]}
            zoomOverlay={undefined}
            background={{ enabled: false }}
            outputTime={1}
            time={1}
            annotations={[]}
            overlaysVisible
            busy={false}
            onRegion={vi.fn()}
            onReady={vi.fn()}
            onTime={vi.fn()}
            onPlaying={vi.fn()}
            onError={vi.fn()}
            cursorPath={path}
            annotationEditing={binding}
            onAnnotationGeometry={onGeometry}
          />
        </PreviewMonitorContext.Provider>
      )
    );
  try {
    render({ ...original, actions: true });
    expect(cursorPath).toBe(path);
    expect(stageEditing).toBeUndefined();
    render({ ...original, graphics: true });
    expect(cursorPath).toBeUndefined();
    expect(stageEditing).toBe(binding);
    expect(reportGeometry).toBe(onGeometry);
    render(original);
    expect(cursorPath).toBeUndefined();
    expect(stageEditing).toBeUndefined();
    expect(reportGeometry).toBeUndefined();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it.each(['spotlight', 'border', 'zoom'] as const)(
  'preserves camera and selected %s composition across framing and link gaps',
  (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const plan = planReviewPresentationSequence({
      settings: createNewWorkspacePresentationSettings(),
      mainDuration: 10,
      fragmentOffset: 0,
      includeBookends: true,
      rate: { numerator: 60, denominator: 1 },
    });
    if (!plan.ok) throw new Error('Expected plan');
    const overlay = {
      settings: undefined,
      editable: false,
      onPreview: vi.fn(),
      onChange: vi.fn(),
      onError: vi.fn(),
    };
    const host = document.createElement('div');
    const root = createRoot(host);
    const camera = {
      ...createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 10 }),
      transform: { scale: 2, centerX: 0.4, centerY: 0.4 },
      enter: { type: 'none' as const, duration: 0 },
    };
    const selected = {
      ...createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 4 }),
      sourceAnchor: { start: 0, end: 8 },
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      linkTo: 'target',
      linkEasing: 'linear' as const,
      ...(kind === 'border'
        ? { border: createQuickEditBorder() }
        : kind === 'spotlight'
          ? { spotlight: createQuickEditSpotlight() }
          : {}),
    };
    const map = buildReviewTimeMap(10, [
      { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
      {
        id: 'speed',
        kind: 'speed',
        start: 4,
        end: 8,
        requestedStart: 4,
        requestedEnd: 8,
        rate: 2,
        audio: 'speed',
      },
    ]);
    const target = {
      ...selected,
      id: 'target',
      start: 5,
      end: 6,
      sourceAnchor: { start: 9, end: 10 },
      transform: { scale: 4, centerX: 0.5, centerY: 0.5 },
    };
    const projected = projectReviewFocus([selected, target], map);
    const cameraRegions = kind === 'zoom' ? [] : [camera];
    try {
      act(() =>
        root.render(
          <ReviewStageBinding
            outerFadePlan={plan.plan}
            watermark={overlay}
            url="blob:video"
            source={{ width: 320, height: 180, duration: 10, size: 1, mimeType: 'video/webm' }}
            video={{ current: null }}
            drawing={false}
            region={undefined}
            zoomRegions={[...cameraRegions, ...projected]}
            focusTimeMap={map}
            background={{ enabled: false }}
            outputTime={kind === 'zoom' ? 4.5 : 2}
            zoomOverlay={{
              region: selected,
              onPreview: vi.fn(),
              onChange: vi.fn(),
              onInteract: vi.fn(),
            }}
            annotations={[]}
            overlaysVisible
            time={3}
            busy={false}
            onRegion={vi.fn()}
            onReady={vi.fn()}
            onTime={vi.fn()}
            onPlaying={vi.fn()}
            onError={vi.fn()}
          />
        )
      );
      expect(outerFadePlan).toBe(plan.plan);
      expect(watermark).toBe(overlay);
      expect(scene?.camera.scale).toBe(kind === 'zoom' ? 3 : 2);
      expect(scene?.focus?.regions.map((region) => region.id)).toEqual([
        ...cameraRegions.map((region) => region.id),
        ...projected.map((region) => region.id),
      ]);
      expect(zoom?.projectedRegionIds).toEqual(
        projectReviewFocus([selected], map).map(({ id }) => id)
      );
      const selectedTail = scene?.focus?.regions.find((region) => region.id === 'focus:slice:1');
      expect(selectedTail?.enter.type).toBe('none');
      if (kind !== 'border') expect(selectedTail?.linkTo).toBe('target');
      if (kind === 'border') {
        expect(selectedTail?.borderClock?.enter.type).toBe('none');
        expect(selectedTail?.borderClock?.rate).toBe(2);
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);

it.each([false, true])(
  'retains applied camera regions while the transport advances without a selected focus (strict %s)',
  async (strict) => {
    const Wrapper = strict ? StrictMode : Fragment;
    vi.useFakeTimers();
    const ticks = new Map<number, FrameRequestCallback>();
    let tickId = 0;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      ticks.set(++tickId, callback);
      return tickId;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => ticks.delete(id));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const root = createRoot(document.createElement('div'));
    const camera = createQuickEditZoomRegion({ id: 'camera', at: 5, duration: 3 });
    const segments = [
      {
        id: 'path',
        binding: { kind: 'project' as const },
        start: 0,
        end: 10,
        keys: [
          {
            id: 'point',
            time: 0,
            x: 0.5,
            y: 0.5,
            anchor: 'manual' as const,
            interpolation: 'hold' as const,
          },
        ],
      },
    ];
    const readPath = vi.fn(() => segments);
    camera.cursorFocus = {
      path: {
        version: 1,
        mode: 'follow',
        smoothing: 0.5,
        sensitivity: 0.5,
        gapPolicy: 'hold',
        get segments() {
          return readPath();
        },
      },
    };
    const regions = [camera];
    const props: Parameters<typeof ReviewStageBinding>[0] = {
      url: 'blob:source',
      source: { duration: 10, width: 1904, height: 984, mimeType: 'video/mp4', size: 1000 },
      video: { current: null },
      drawing: false,
      region: undefined,
      zoomRegions: regions,
      background: { enabled: false },
      outputTime: 0,
      zoomOverlay: undefined,
      annotations: [],
      overlaysVisible: true,
      time: 0,
      busy: false,
      onRegion: vi.fn(),
      onReady: vi.fn(),
      onTime: vi.fn(),
      onPlaying: vi.fn(),
      onError: vi.fn(),
    };
    try {
      act(() =>
        root.render(
          <Wrapper>
            <ReviewStageBinding {...props} />
          </Wrapper>
        )
      );
      expect(scene?.focus?.regions).toBe(regions);
      expect(readPath).not.toHaveBeenCalled();
      act(() => {
        const current = [...ticks.values()];
        ticks.clear();
        current.forEach((callback) => callback(0));
      });
      expect(readPath).not.toHaveBeenCalled();
      await act(async () => vi.runOnlyPendingTimersAsync());
      expect(readPath).toHaveBeenCalled();
      const reads = readPath.mock.calls.length;
      act(() =>
        root.render(
          <Wrapper>
            <ReviewStageBinding {...props} outputTime={1} time={1} />
          </Wrapper>
        )
      );
      expect(scene?.focus?.regions).toBe(regions);
      expect(scene?.focus?.time).toBe(1);
      expect(readPath).toHaveBeenCalledTimes(reads);
    } finally {
      act(() => root.unmount());
      vi.useRealTimers();
      vi.unstubAllGlobals();
    }
  }
);

it.each(['plain', 'crop', 'spatial', 'spatial-neighbor'] as const)(
  'keeps playback topology unchanged while a paused manual camera is positioned (%s)',
  (variant) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const root = createRoot(document.createElement('div'));
    const selected = createQuickEditZoomRegion({ id: 'manual', at: 0, duration: 4 });
    selected.transform = { scale: 2, centerX: 0.5, centerY: 0.5 };
    const following = createQuickEditZoomRegion({ id: 'following', at: 5, duration: 4 });
    following.followCursor = true;
    if (variant === 'spatial') {
      selected.perspective = { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: 20 };
      selected.depthOfField = { ...DEFAULT_CAMERA_DEPTH, enabled: true };
    }
    if (variant === 'spatial-neighbor') {
      following.start = selected.end;
      following.perspective = { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: 15 };
    }
    const regions = [selected, following];
    const canvas: QuickEditCanvasSize | undefined =
      variant === 'crop'
        ? { width: 640, height: 360, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } }
        : undefined;
    const props: Parameters<typeof ReviewStageBinding>[0] = {
      url: 'blob:source',
      source: { duration: 10, width: 640, height: 360, mimeType: 'video/webm', size: 1000 },
      video: { current: null },
      drawing: false,
      region: undefined,
      zoomRegions: regions,
      zoomOverlay: undefined,
      background: { enabled: false },
      ...(canvas ? { canvas } : {}),
      outputTime: 2,
      time: 2,
      annotations: [],
      overlaysVisible: true,
      busy: false,
      onRegion: vi.fn(),
      onReady: vi.fn(),
      onTime: vi.fn(),
      onPlaying: vi.fn(),
      onError: vi.fn(),
    };
    try {
      if (variant === 'spatial') {
        const base = sequenceFixture();
        const track = base.tracks[0]!;
        const tilt = spatialFocus(selected);
        const execution = prepareSequenceExecution(
          {
            ...base,
            tracks: [
              {
                ...track,
                bindings: [
                  {
                    id: 'bound',
                    kind: 'focus',
                    itemId: selected.id,
                    time: 'project',
                    position: 'layer',
                  },
                ],
              },
              { ...track, id: 'B', clips: [] },
            ],
          },
          props.source,
          { read: vi.fn() },
          { ...createQuickEditAdvancedContent(), zoom: { enabled: true, regions: [tilt] } }
        );
        for (const rotateY of [18, 31]) {
          const draft = { ...tilt, perspective: { ...tilt.perspective!, rotateY } };
          act(() =>
            root.render(
              <ReviewSequenceContext.Provider value={execution}>
                <ReviewStageBinding
                  {...props}
                  zoomRegions={[tilt]}
                  zoomOverlay={{
                    region: draft,
                    onPreview: vi.fn(),
                    onChange: vi.fn(),
                    onInteract: vi.fn(),
                  }}
                />
              </ReviewSequenceContext.Provider>
            )
          );
          expect(capturedExecution?.layerContext?.focusPreview?.perspective?.rotateY).toBe(rotateY);
          expect(capturedExecution?.projection).toBe(execution.projection);
          expect(scene?.focus?.regions ?? []).toHaveLength(0);
        }
        expect(execution.layerContext?.focusPreview).toBeUndefined();
      }
      for (const centerX of [0.4, 0.3, 0.2]) {
        const draft = { ...selected, transform: { ...selected.transform, centerX } };
        act(() =>
          root.render(
            <ReviewStageBinding
              {...props}
              zoomOverlay={{
                region: draft,
                onPreview: vi.fn(),
                onChange: vi.fn(),
                onInteract: vi.fn(),
              }}
            />
          )
        );
        const displayed = [
          {
            ...draft,
            enter: { type: 'none' as const, duration: 0 },
            exit: { type: 'none' as const, duration: 0 },
          },
          following,
        ];
        expect(scene?.camera).toEqual(
          evaluateQuickEditCameraAtTime(displayed, 2, {
            source: props.source,
            canvas: props.canvas,
            background: props.background,
          })
        );
        expect(scene?.focus?.regions[0]!.transform).toBe(selected.transform);
        expect(scene?.focus?.regions[1]).toBe(following);
        expect(regions[0]!.transform.centerX).toBe(0.5);
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);

it.each(['spotlight', 'lens'] as const)(
  'shows full authored %s pose during paused framing inside enter envelope and restores envelope on playback',
  (kind) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const root = createRoot(document.createElement('div'));
    const map = buildReviewTimeMap(10, [
      {
        id: 'speed',
        kind: 'speed',
        start: 0,
        end: 6,
        requestedStart: 0,
        requestedEnd: 6,
        rate: 2,
        audio: 'speed',
      },
    ]);
    const baseSpotlight = createQuickEditSpotlight();
    const selected = {
      ...createQuickEditZoomRegion({ id: 'focus', at: 1, duration: 2 }),
      sourceAnchor: { start: 2, end: 6 },
      enter: { type: 'ease-in-out' as const, duration: 1 },
      exit: { type: 'ease-in-out' as const, duration: 1 },
      spotlight:
        kind === 'lens'
          ? {
              ...baseSpotlight,
              effect: 'magnify' as const,
              magnification: 2.5,
              lensShape: 'circle' as const,
              lensOptics: 'optical' as const,
            }
          : {
              ...baseSpotlight,
              effect: 'dim' as const,
              strength: 0.65,
              reveal: 'contract' as const,
            },
      keys: [
        kind === 'lens'
          ? {
              id: 'k1',
              at: 0.1,
              family: 'lens' as const,
              spotlight: {
                area: { x: 0.25, y: 0.25, width: 0.4, height: 0.4 },
                magnification: 2.5,
                lensShape: 'circle' as const,
                lensOptics: 'optical' as const,
                roundness: 0.04,
              },
            }
          : {
              id: 'k1',
              at: 0.1,
              family: 'spotlight' as const,
              spotlight: {
                area: { x: 0.25, y: 0.25, width: 0.4, height: 0.4 },
                effect: 'dim' as const,
                strength: 0.65,
                blur: 12,
                roundness: 0.04,
              },
            },
      ],
    };
    const projected = projectReviewFocus([selected], map);
    const presentedTime = resolveQuickEditFocusKeyPresentedTime(selected, 0.1, map)!;
    const geometry = {
      output: { width: 320, height: 180 },
      video: { x: 0, y: 0, width: 320, height: 180 },
      scale: 1,
    };
    const normal = evaluateQuickEditSpotlightsAtTime({
      ...geometry,
      regions: projected,
      time: presentedTime,
    })[0]!;
    expect(normal.presence).toBeLessThan(0.9);
    const authored = evaluateQuickEditSpotlightsAtTime({
      ...geometry,
      regions: projected.map((region) => ({
        ...region,
        enter: { type: 'none' as const, duration: 0 },
        exit: { type: 'none' as const, duration: 0 },
        ...(region.phaseClock
          ? {
              phaseClock: {
                ...region.phaseClock,
                enter: { type: 'none' as const, duration: 0 },
                exit: { type: 'none' as const, duration: 0 },
              },
            }
          : {}),
      })),
      time: presentedTime,
    })[0]!;
    expect(authored.presence).toBe(1);
    const baseProps: Parameters<typeof ReviewStageBinding>[0] = {
      url: 'blob:video',
      source: { width: 320, height: 180, duration: 10, size: 1, mimeType: 'video/webm' },
      video: { current: null },
      drawing: false,
      region: undefined,
      zoomRegions: projected,
      focusTimeMap: map,
      background: { enabled: false },
      outputTime: presentedTime,
      time: 2.4,
      zoomOverlay: {
        region: selected,
        onPreview: vi.fn(),
        onChange: vi.fn(),
        onInteract: vi.fn(),
      },
      selectedFocusKeyId: 'k1',
      annotations: [],
      overlaysVisible: true,
      busy: false,
      onRegion: vi.fn(),
      onReady: vi.fn(),
      onTime: vi.fn(),
      onPlaying: vi.fn(),
      onError: vi.fn(),
    };
    try {
      act(() => root.render(<ReviewStageBinding {...baseProps} />));
      const pausedFrame = evaluateQuickEditSpotlightsAtTime({
        ...geometry,
        regions: scene!.focus!.regions,
        time: scene!.focus!.time,
      })[0]!;
      expect(pausedFrame).toEqual(authored);
      expect(scene!.focus!.regions[0]!.phaseClock).toMatchObject({
        offset: projected[0]!.phaseClock!.offset,
        rate: projected[0]!.phaseClock!.rate,
        duration: projected[0]!.phaseClock!.duration,
      });

      const playingPreview = {
        playing: true,
        sourceToResult: (t: number) => t,
      } as NonNullable<Parameters<typeof ReviewStageBinding>[0]['preview']>;
      act(() => root.render(<ReviewStageBinding {...baseProps} preview={playingPreview} />));
      const playingFrame = evaluateQuickEditSpotlightsAtTime({
        ...geometry,
        regions: scene!.focus!.regions,
        time: scene!.focus!.time,
      })[0]!;
      expect(playingFrame).toEqual(normal);
      expect(playingFrame.presence).toBeLessThan(0.9);
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);

it('does not replace normal scene state at the projected midpoint when a Cut-hidden key is selected', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const map = buildReviewTimeMap(10, [
    {
      id: 'cut',
      kind: 'cut',
      start: 4,
      end: 6,
      requestedStart: 4,
      requestedEnd: 6,
    },
  ]);
  const baseSpotlight = createQuickEditSpotlight();
  const selected = {
    ...createQuickEditZoomRegion({ id: 'focus', at: 0, duration: 8 }),
    sourceAnchor: { start: 0, end: 10 },
    enter: { type: 'ease-in-out' as const, duration: 1 },
    exit: { type: 'ease-in-out' as const, duration: 1 },
    spotlight: { ...baseSpotlight, effect: 'dim' as const, strength: 0.25 },
    keys: [
      {
        id: 'kStart',
        at: 0.2,
        family: 'spotlight' as const,
        spotlight: {
          area: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
          effect: 'dim' as const,
          strength: 0.25,
          blur: 12,
          roundness: 0.04,
        },
      },
      {
        id: 'kHidden',
        at: 0.5,
        family: 'spotlight' as const,
        spotlight: {
          area: { x: 0.6, y: 0.6, width: 0.3, height: 0.3 },
          effect: 'dim' as const,
          strength: 0.9,
          blur: 12,
          roundness: 0.04,
        },
      },
      {
        id: 'kMid',
        at: 0.6,
        family: 'spotlight' as const,
        spotlight: {
          area: { x: 0.2, y: 0.2, width: 0.3, height: 0.3 },
          effect: 'dim' as const,
          strength: 0.2,
          blur: 12,
          roundness: 0.04,
        },
      },
    ],
  };
  expect(resolveQuickEditFocusKeyPresentedTime(selected, 0.5, map)).toBeNull();
  const projected = projectReviewFocus([selected], map);
  const projectedMidpoint = (projected[0]!.start + projected.at(-1)!.end) / 2;
  const geometry = {
    output: { width: 320, height: 180 },
    video: { x: 0, y: 0, width: 320, height: 180 },
    scale: 1,
  };
  const normal = evaluateQuickEditSpotlightsAtTime({
    ...geometry,
    regions: projected,
    time: projectedMidpoint,
  })[0]!;
  try {
    act(() =>
      root.render(
        <ReviewStageBinding
          url="blob:video"
          source={{ width: 320, height: 180, duration: 10, size: 1, mimeType: 'video/webm' }}
          video={{ current: null }}
          drawing={false}
          region={undefined}
          zoomRegions={projected}
          focusTimeMap={map}
          background={{ enabled: false }}
          outputTime={projectedMidpoint}
          time={6}
          zoomOverlay={{
            region: selected,
            onPreview: vi.fn(),
            onChange: vi.fn(),
            onInteract: vi.fn(),
          }}
          selectedFocusKeyId="kHidden"
          annotations={[]}
          overlaysVisible
          busy={false}
          onRegion={vi.fn()}
          onReady={vi.fn()}
          onTime={vi.fn()}
          onPlaying={vi.fn()}
          onError={vi.fn()}
        />
      )
    );
    const rendered = evaluateQuickEditSpotlightsAtTime({
      ...geometry,
      regions: scene!.focus!.regions,
      time: scene!.focus!.time,
    })[0]!;
    expect(rendered).toEqual(normal);
    expect(rendered.dim).toBeCloseTo(0.2, 6);
    expect(scene!.focus!.regions.every((region) => region.keys?.length === 3)).toBe(true);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('uses base image loading for inheritance and verifies custom Style backgrounds', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  backgroundImageCalls.length = 0;
  const root = createRoot(document.createElement('div'));
  const segments = buildReviewTimeMap(10, []);
  const baseImageBackground = {
    enabled: true as const,
    type: 'image' as const,
    assetId: 'bg-shared-id',
    imageFit: 'cover' as const,
    layout: { padding: 12, cornerRadius: 8 },
  };
  const distinctCustomBackground = {
    enabled: true as const,
    type: 'image' as const,
    assetId: 'bg-custom-id',
    imageFit: 'cover' as const,
    layout: { padding: 16, cornerRadius: 8 },
  };
  const inheritedStyle = createQuickEditSourceStyle({
    id: 'style-inherit',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    inherit: { background: true, windowHeader: true, sourceFilters: true },
  })!;
  const customDistinctStyle = createQuickEditSourceStyle({
    id: 'style-custom-distinct',
    placement: { start: 5, end: 7, visualAnchor: anchorReviewVisualSource({ start: 5, end: 7 }) },
    appearance: { background: distinctCustomBackground },
  })!;
  const customSharedIdStyle = createQuickEditSourceStyle({
    id: 'style-custom-shared',
    placement: { start: 5, end: 7, visualAnchor: anchorReviewVisualSource({ start: 5, end: 7 }) },
    appearance: { background: { ...baseImageBackground } },
  })!;

  const inheritedSlices = projectQuickEditSourceStyles([inheritedStyle], segments, {
    background: baseImageBackground,
  });
  const distinctCustomSlices = projectQuickEditSourceStyles(
    [inheritedStyle, customDistinctStyle],
    segments,
    { background: baseImageBackground }
  );
  const sharedCustomSlices = projectQuickEditSourceStyles([customSharedIdStyle], segments, {
    background: baseImageBackground,
  });

  const renderAt = (
    outputTime: number,
    sourceStyles: ReturnType<typeof projectQuickEditSourceStyles>
  ) => {
    backgroundImageCalls.length = 0;
    act(() =>
      root.render(
        <ReviewStageBinding
          url="blob:video"
          source={{ width: 320, height: 180, duration: 10, size: 1, mimeType: 'video/webm' }}
          video={{ current: null }}
          drawing={false}
          region={undefined}
          zoomRegions={[]}
          background={baseImageBackground}
          sourceStyles={sourceStyles}
          outputTime={outputTime}
          time={outputTime}
          zoomOverlay={undefined}
          annotations={[]}
          overlaysVisible
          busy={false}
          onRegion={vi.fn()}
          onReady={vi.fn()}
          onTime={vi.fn()}
          onPlaying={vi.fn()}
          onError={vi.fn()}
        />
      )
    );
    return backgroundImageCalls.at(-1)!;
  };

  try {
    // Base outside any Style interval: no forced style raster verification.
    const baseOutside = renderAt(0.5, inheritedSlices);
    expect(baseOutside.background).toEqual(baseImageBackground);
    expect(baseOutside.options).toEqual({ verifyRaster: false });

    // Entering an all-inherited Style interval retains canonical base loading mode (verifyRaster: false).
    const insideInherited = renderAt(3, inheritedSlices);
    expect(insideInherited.background).toEqual(baseImageBackground);
    expect(insideInherited.options).toEqual({ verifyRaster: false });

    // Distinct custom Style image strictly requires raster verification inside its interval,
    // while base & inherited intervals remain unverified.
    expect(renderAt(0.5, distinctCustomSlices).options).toEqual({ verifyRaster: false });
    expect(renderAt(3, distinctCustomSlices).options).toEqual({ verifyRaster: false });
    const insideDistinctCustom = renderAt(6, distinctCustomSlices);
    expect(insideDistinctCustom.background).toEqual(distinctCustomBackground);
    expect(insideDistinctCustom.options).toEqual({ verifyRaster: true });

    // Custom Style sharing the same assetId as base strictly requires raster verification.
    const insideSharedCustom = renderAt(6, sharedCustomSlices);
    expect(insideSharedCustom.background).toEqual(baseImageBackground);
    expect(insideSharedCustom.options).toEqual({ verifyRaster: true });
    const outsideSharedCustom = renderAt(0.5, sharedCustomSlices);
    expect(outsideSharedCustom.background).toEqual(baseImageBackground);
    expect(outsideSharedCustom.options).toEqual({ verifyRaster: true });
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it('shows the original frame for a live sample and restores the result for placement and playback', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const zoom = createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 5 });
  zoom.transform = { scale: 2, centerX: 0.75, centerY: 0.5 };
  const clip = createReviewRectangle(1, 4, 0, true);
  const lane = { enabled: true, instances: [], shapeClips: [clip] };
  const canvas = { width: 640, height: 360, crop: { x: 0.1, y: 0.1, width: 0.8, height: 0.8 } };
  type Props = Parameters<typeof ReviewStageBinding>[0];
  const editing = {
    editor: { previewLane: lane, liveTool: createLiveTool() },
    selectedId: clip.id,
    segments: [],
    time: 2,
  } as unknown as Props['annotationEditing'];
  const hover = { current: null as HTMLDivElement | null };
  const render = (overrides: Partial<Props> = {}) =>
    act(() =>
      root.render(
        <ReviewStageBinding
          url="blob:test"
          source={{ width: 640, height: 360, duration: 10, mimeType: 'video/webm', size: 100 }}
          video={{ current: null }}
          drawing={false}
          region={undefined}
          zoomRegions={[zoom]}
          zoomOverlay={undefined}
          background={{ enabled: false }}
          canvas={canvas}
          outputTime={2}
          time={2}
          annotations={[]}
          overlaysVisible
          busy={false}
          onRegion={vi.fn()}
          onReady={vi.fn()}
          onTime={vi.fn()}
          onPlaying={vi.fn()}
          onError={vi.fn()}
          previewOverlay={<div ref={hover} hidden />}
          annotationEditing={editing}
          {...overrides}
        />
      )
    );
  try {
    render();
    expect(scene?.camera.scale).toBe(1);
    const host = hover.current!;
    expect(host).toBeInstanceOf(HTMLDivElement);
    host.hidden = false;
    expect(scene?.canvas).toEqual(canvas);
    expect(scene?.focus?.regions).toEqual([]);
    act(() => editing!.editor.liveTool.update(clip.id, { place: true }));
    expect(scene?.camera.scale).toBeGreaterThan(1);
    expect(hover.current).toBe(host);
    host.hidden = true;
    act(() => editing!.editor.liveTool.update(clip.id, { place: false }));
    expect(hover.current).toBe(host);
    expect(scene?.camera.scale).toBe(1);
    render({ annotationEditing: undefined });
    expect(scene?.camera.scale).toBeGreaterThan(1);
    render({ annotationEditing: { ...editing!, time: 4 } });
    expect(scene?.camera.scale).toBeGreaterThan(1);
    const card = createReviewRectangle(1, 4, 1);
    const shapes = { lane: { ...lane, shapeClips: [card, clip] }, segments: [], snapshots: [] };
    render({
      annotationEffects: shapes,
      annotationEditing: { ...editing!, editor: { ...editing!.editor, previewLane: shapes.lane } },
    });
    expect(stageEditing?.liveView).toMatchObject({ source: true });
    expect(graphics).toBeUndefined();
    expect(scene?.camera.scale).toBe(1);
    const title = createReviewAnnotationTextClip('title', 'Label', 1, 4, 2);
    title.parent = shapeParent(card.id, card);
    const all = {
      lane: { ...lane, shapeClips: [card, clip], textClips: [title] },
      segments: [],
      snapshots: [],
    };
    const solo = createGraphicSelection<{ id: string }>();
    const isolate = () => ({
      annotationEffects: all,
      annotationEditing: {
        ...editing!,
        selectedId: null,
        editor: { ...editing!.editor, previewLane: all.lane, solo },
      },
    });
    render(isolate());
    expect(graphics).toBe(all);
    let release = () => {};
    act(() => {
      release = solo.show({ id: title.id });
    });
    expect(scene?.sourceFilters?.filters).toMatchObject([
      { kind: 'color', parameters: { contrast: 0 } },
    ]);
    expect(graphics?.lane.shapeClips).toEqual([card]);
    expect(graphics?.lane.textClips).toEqual([title]);
    expect(stageEditing).toBeUndefined();
    act(() => release());
    expect(scene?.sourceFilters).toBeUndefined();
    expect(graphics).toBe(all);
    act(() => {
      solo.show({ id: clip.id });
    });
    expect(graphics?.lane.shapeClips).toEqual([clip]);
    expect(graphics?.lane.textClips).toEqual([]);
    act(() => {
      solo.show({ id: 'deleted' });
    });
    expect(graphics).toBe(all);
    act(() => {
      solo.show({ id: card.id });
    });
    render({ ...isolate(), preview: { playing: true } as Props['preview'] });
    expect(graphics).toBe(all);
    render({ ...isolate(), annotationEditing: undefined });
    expect(graphics).toBe(all);
    const mask = { ...zoom, id: 'mask', spotlight: createQuickEditSpotlight() };
    render({
      zoomRegions: [zoom, mask],
      annotationEffects: all,
      annotationEditing: { ...editing!, editor: { ...editing!.editor, previewLane: all.lane } },
    });
    expect(scene?.camera.scale).toBe(1);
    expect(stageEditing?.liveView?.source).toBe(true);
    expect(graphics).toBeUndefined();
    render();
    expect(scene?.camera.scale).toBe(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
