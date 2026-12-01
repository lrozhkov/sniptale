import { resolveReviewCursorOrientation } from './cursor-focus-path';
import {
  createCursorOrientationPlan,
  evaluateCursorOrientation,
} from '../../composition/motion/cursor-orientation';
import type { CursorFocusPath } from '../../project/cursor-focus-path/types';
import {
  createQuickEditSpotlight,
  createQuickEditBorder,
} from '../../project/scene/focus-appearance';
import { describe, expect, it } from 'vitest';
import { computeQuickEditSceneCamera, evaluateQuickEditCameraAtTime } from './scene';
import { createQuickEditZoomRegion, updateQuickEditZoomRegion } from './zoom';
import {
  quickEditSpatialSpan,
  quickEditSpatialTargetCamera,
  quickEditRegionNeedsSpatialRenderer,
} from './spatial';
import {
  DEFAULT_CAMERA_PERSPECTIVE as DEFAULT_QUICK_EDIT_PERSPECTIVE,
  DEFAULT_CAMERA_DEPTH as DEFAULT_QUICK_EDIT_DEPTH,
  parseCameraPerspective as parseQuickEditPerspective,
  parseCameraDepth as parseQuickEditDepth,
  interpolateCameraSpatial as interpolateQuickEditSpatial,
} from '../../project/motion/spatial';
import { loadQuickEditAdvancedState } from './validation';
import { createQuickEditAdvancedState } from './defaults';
import { resolveQuickEditEffectiveState } from './effective';
import { buildReviewTimeMap } from '../timeline';
import type { QuickEditZoomRegion } from './types';

const a = {
  ...createQuickEditZoomRegion({ id: 'a', at: 0, duration: 2 }),
  perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 40 },
  linkTo: 'b',
  linkEasing: 'linear' as const,
};
const b = {
  ...createQuickEditZoomRegion({ id: 'b', at: 4, duration: 2 }),
  transform: { scale: 2, centerX: 0.3, centerY: 0.4 },
};

describe('spatial zoom contract', () => {
  it('keeps a neutral enabled perspective on the ordinary camera path', () => {
    const neutral = { ...a, perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true } };
    expect(quickEditSpatialTargetCamera(neutral)).toEqual(neutral.transform);
    for (const time of [0, 0.15, 1, 2, 3, 4, 5.85]) {
      expect(quickEditSpatialSpan([neutral, b], time)).toBe(false);
      expect(evaluateQuickEditCameraAtTime([neutral, b], time).spatial).toBeUndefined();
    }
    const depth = { ...neutral, depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true } };
    const frame = quickEditSpatialTargetCamera(depth).spatial!;
    expect(frame.focus).toHaveLength(1);
    expect(frame.windowMotion).toBe(0);
    expect(frame.lockBackground).toBe(false);
    expect(interpolateQuickEditSpatial(neutral, b, 0.5).perspective).toBe(0);
    expect(
      quickEditSpatialTargetCamera({
        ...neutral,
        perspective: { ...neutral.perspective, rotateZ: 12 },
      }).spatial
    ).toBeDefined();
  });
  it('interpolates perspective to ordinary zoom without resetting scale or accumulating rotation', () => {
    const start = evaluateQuickEditCameraAtTime([a, b], 2);
    const middle = evaluateQuickEditCameraAtTime([a, b], 3);
    const end = evaluateQuickEditCameraAtTime([a, b], 4);
    expect(start.spatial?.rotation[1]).toBeCloseTo(Math.sin((20 * Math.PI) / 180));
    expect(middle.spatial?.rotation[1]).toBeCloseTo(Math.sin((10 * Math.PI) / 180));
    expect(middle.scale).toBe(1.75);
    expect(end.spatial?.rotation).toEqual([0, 0, 0, 1]);
    expect(end.scale).toBe(2);
    expect(quickEditSpatialSpan([a, b], 5.9)).toBe(true);
    expect(quickEditSpatialSpan([a, b], 6)).toBe(false);
  });
  it('takes the short rotation path and crossfades blur modes', () => {
    const left = {
      ...a,
      perspective: { ...a.perspective, rotateZ: 170 },
      depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true },
    };
    const right = {
      ...b,
      perspective: { ...a.perspective, rotateZ: -170 },
      depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true, mode: 'area' as const },
    };
    const frame = evaluateQuickEditCameraAtTime([left, right], 3).spatial!;
    expect(Math.abs(frame.rotation[2])).toBeGreaterThan(0.9);
    expect(frame.focus.map((f) => f.weight)).toEqual([0.5, 0.5]);
    expect(frame.focus.map((f) => f.settings.mode)).toEqual(['depth', 'area']);
  });
  it('preserves settings through workspace parsing and ignores disabled and non-zoom settings', () => {
    const state = createQuickEditAdvancedState();
    state.zoom.regions = [a, b];
    expect(loadQuickEditAdvancedState(state)?.zoom.regions[0]?.perspective).toEqual(a.perspective);
    const disabled = { ...a, perspective: { ...a.perspective, enabled: false } };
    expect(evaluateQuickEditCameraAtTime([disabled, b], 1).spatial).toBeUndefined();
    expect(parseQuickEditPerspective({ ...a.perspective, rotateX: Infinity })).toBeNull();
    expect(parseQuickEditDepth({ ...DEFAULT_QUICK_EDIT_DEPTH, softness: 0 })).toBeNull();
    expect(
      updateQuickEditZoomRegion([a], 'a', { perspective: { ...a.perspective, rotateY: 100 } })
    ).toEqual([a]);
  });
  it('uses exact half-open bounds and does not invent a removed link', () => {
    expect(evaluateQuickEditCameraAtTime([a], 3).spatial).toBeUndefined();
    expect(evaluateQuickEditCameraAtTime([a, b], 6).spatial).toBeUndefined();
    const touching = { ...b, start: 2 };
    expect(evaluateQuickEditCameraAtTime([a, touching], 2).scale).toBe(1);
  });
});

it('retains optional settings while changing focus type and duplicating projected source slices', async () => {
  const { projectReviewFocus } = await import('../focus-edits');
  const changed = updateQuickEditZoomRegion([a], 'a', {
    depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true },
  });
  const anchored = { ...changed[0]!, sourceAnchor: { start: 0, end: 2 } };
  const slices = projectReviewFocus(
    [anchored],
    [
      { kind: 'keep', sourceStart: 0, sourceEnd: 1, resultStart: 0, resultEnd: 1, rate: 1 },
      { kind: 'keep', sourceStart: 1, sourceEnd: 2, resultStart: 1, resultEnd: 1.5, rate: 2 },
    ]
  );
  expect(slices.length).toBeGreaterThan(0);
  expect(slices.every((r) => r.perspective?.rotateY === 40 && r.depthOfField?.enabled)).toBe(true);
});

it('keeps a mixed three-zoom chain fixed and interpolates ordinary to perspective only once', () => {
  const middle = { ...b, linkTo: 'c', linkEasing: 'linear' as const };
  const { linkTo: _link, ...unlinked } = a;
  const last = {
    ...unlinked,
    id: 'c',
    start: 8,
    end: 10,
    perspective: { ...a.perspective, rotateY: -40 },
  };
  const chain = [a, middle, last];
  expect(quickEditSpatialSpan(chain, 7)).toBe(true);
  const pose = evaluateQuickEditCameraAtTime(chain, 7);
  expect(pose.spatial?.rotation[1]).toBeCloseTo(Math.sin((-10 * Math.PI) / 180));
  expect(pose.scale).toBe(1.75);
  expect(pose.spatial?.windowMotion).toBe(0.5);
  expect(evaluateQuickEditCameraAtTime(chain, 10).spatial).toBeUndefined();
  expect(quickEditSpatialSpan([middle, last], 3)).toBe(false);
});

it('preserves the visual anchor when switching a projected comment between content and viewport', async () => {
  const { createCanvasComment, switchCanvasCommentAttachment } = await import('../comments');
  const { quickEditPlaneProjection } = await import('../../composition/motion/spatial-geometry');
  const { quickEditSpatialTargetCamera } = await import('./spatial');
  const window = { x: 100, y: 70, width: 600, height: 360 };
  const geometry = {
    output: { width: 800, height: 500 },
    videoTransform: window,
    projection: quickEditPlaneProjection(window, window, quickEditSpatialTargetCamera(a).spatial!),
  };
  const content = { ...createCanvasComment({ id: 'c' }), position: { x: 0.3, y: 0.4 } };
  const projected = switchCanvasCommentAttachment(content, 'viewport', geometry)!;
  const restored = switchCanvasCommentAttachment(
    { ...content, ...projected, attachment: 'viewport' },
    'content',
    geometry
  )!;
  expect(restored.position.x).toBeCloseTo(content.position.x, 6);
  expect(restored.position.y).toBeCloseTo(content.position.y, 6);
});

it('retains explicit cursor composition through strict reads and refuses older-schema claims', () => {
  const state = createQuickEditAdvancedState();
  const cursorComposition = { mode: 'left' as const, amount: 0.7, smoothness: 0.4 };
  state.zoom = {
    enabled: true,
    regions: updateQuickEditZoomRegion([a], a.id, { cursorComposition }),
  };
  expect(
    loadQuickEditAdvancedState(JSON.parse(JSON.stringify(state)))?.zoom.regions[0]
      ?.cursorComposition
  ).toEqual(cursorComposition);
  expect(loadQuickEditAdvancedState({ ...state, schemaVersion: 27 })).toBeNull();
  expect(
    updateQuickEditZoomRegion(state.zoom.regions, a.id, {
      cursorComposition: { ...cursorComposition, smoothness: NaN },
    })
  ).toEqual(state.zoom.regions);
});

it('uses effective cursor spatial activation while retaining legacy and manual settings', () => {
  const region = createQuickEditZoomRegion({ id: 'default-cursor', at: 0 });
  region.cursorFocus = {
    path: {
      version: 1,
      mode: 'follow',
      smoothing: 0.5,
      sensitivity: 0.5,
      gapPolicy: 'hold',
      segments: [],
    },
  };
  expect(region.perspective).toBeUndefined();
  expect(quickEditRegionNeedsSpatialRenderer(region)).toBe(true);
  const manual = {
    ...region,
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 20 },
    depthOfField: { ...DEFAULT_QUICK_EDIT_DEPTH, enabled: true },
  };
  const off = {
    ...manual,
    cursorComposition: { ...region.cursorComposition!, mode: 'off' as const },
  };
  expect(quickEditRegionNeedsSpatialRenderer(off)).toBe(false);
  const { cursorFocus: _cursor, ...manualMode } = off;
  expect(quickEditRegionNeedsSpatialRenderer(manualMode)).toBe(true);
  const { cursorComposition: _composition, ...legacy } = manual;
  expect(quickEditRegionNeedsSpatialRenderer(legacy)).toBe(true);
  expect(quickEditRegionNeedsSpatialRenderer({ ...region, dormant: true })).toBe(false);
  expect(
    quickEditRegionNeedsSpatialRenderer({ ...region, spotlight: createQuickEditSpotlight() })
  ).toBe(false);
  expect(quickEditRegionNeedsSpatialRenderer({ ...region, border: createQuickEditBorder() })).toBe(
    false
  );
});

it('keeps legacy fixed 3D framing dependent on cursor context in the export renderer', () => {
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.zoom = true;
  const legacy = {
    ...createQuickEditZoomRegion({ id: 'legacy-fixed', at: 0, duration: 4 }),
    effect: '3d' as const,
    cursorComposition: { mode: 'left' as const, amount: 0.5, smoothness: 0.6 },
  };
  const keys = [0, 0.5, 1].map((at) => ({
    id: `legacy-fixed-${at}`,
    at,
    family: '3d' as const,
    transition: 'linear' as const,
    perspective: DEFAULT_QUICK_EDIT_PERSPECTIVE,
  }));
  const camera = (region: QuickEditZoomRegion, time: number) => {
    state.zoom = { enabled: true, regions: [region] };
    const effective = resolveQuickEditEffectiveState(state);
    expect(effective.zoomRegions[0]?.cursorFocus).toBeUndefined();
    return evaluateQuickEditCameraAtTime(effective.zoomRegions, time).spatial;
  };
  expect.soft(camera(legacy, 1)).toBeUndefined();
  expect.soft(quickEditRegionNeedsSpatialRenderer(legacy)).toBe(false);
  expect.soft(camera({ ...legacy, keys }, 1)).toBeUndefined();
  expect.soft(quickEditRegionNeedsSpatialRenderer({ ...legacy, keys })).toBe(false);
  const manualLegacy = {
    ...legacy,
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 20 },
  };
  expect.soft(quickEditRegionNeedsSpatialRenderer(manualLegacy)).toBe(true);
  expect.soft(camera(manualLegacy, 1)?.rotation[1]).toBeCloseTo(Math.sin((10 * Math.PI) / 180), 6);

  const explicitEnd = {
    ...legacy,
    keys: [keys[0]!, keys[1]!, { ...keys[2]!, cursorComposition: { ...legacy.cursorComposition } }],
  };
  expect.soft(quickEditRegionNeedsSpatialRenderer(explicitEnd)).toBe(false);
  expect.soft(camera(explicitEnd, 1)).toBeUndefined();
  expect(camera(explicitEnd, 3)).toBeUndefined();

  const explicitOrbit = {
    ...legacy,
    keys: [
      keys[0]!,
      keys[1]!,
      { ...keys[2]!, cursorComposition: { mode: 'orbit' as const, amount: 0.5, smoothness: 0.6 } },
    ],
  };
  expect.soft(quickEditRegionNeedsSpatialRenderer(explicitOrbit)).toBe(false);
  expect.soft(camera(explicitOrbit, 3)).toBeUndefined();
});

it('keeps manual keyed 3D rotation when saved automatic composition has no cursor data', () => {
  const perspective = { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateZ: 16 };
  const cursorComposition = { mode: 'left', amount: 0.7, smoothness: 0.5 } as const;
  const region: QuickEditZoomRegion = {
    ...createQuickEditZoomRegion({ id: 'manual-3d', at: 0, duration: 4 }),
    effect: '3d',
    cursorComposition,
    keys: [
      { id: 'start', at: 0, family: '3d', perspective, cursorComposition },
      { id: 'end', at: 1, family: '3d', perspective },
    ],
  };
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.zoom = true;
  state.zoom = { enabled: true, regions: [region] };
  const rendered = resolveQuickEditEffectiveState(state).zoomRegions[0]!;
  const manual = { ...region, cursorComposition: { ...cursorComposition, mode: 'off' as const } };
  delete manual.keys;
  manual.perspective = perspective;
  const expected = quickEditSpatialTargetCamera(manual, 2).spatial;
  expect(expected).toBeDefined();
  expect(quickEditSpatialTargetCamera(rendered, 2).spatial).toEqual(expected);
});

it('uses interval composition across keys only when an enabled cursor overlaps the effect', () => {
  const composition = { mode: 'left', amount: 0.5, smoothness: 0.6 } as const;
  const region: QuickEditZoomRegion = {
    ...createQuickEditZoomRegion({ id: 'keyed-composition', at: 1, duration: 3 }),
    effect: '3d',
    enter: { type: 'none', duration: 0 },
    exit: { type: 'none', duration: 0 },
    cursorComposition: composition,
    keys: [0, 0.5, 1].map((at, index) => ({
      id: `key-${index}`,
      at,
      family: '3d',
      perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 20 },
      cursorComposition: { ...composition, mode: 'right' },
    })),
  };
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.zoom = true;
  state.zoom = { enabled: true, regions: [region] };
  const cursor = {
    id: 'cursor',
    start: 2,
    end: 3,
    timeDomain: 'result',
    enabled: true,
    shape: 'pointer',
    size: 32,
    color: '#ffffff',
    outline: '#111111',
    shadow: true,
    easing: 'smooth',
    points: [
      { id: 'start', at: 0, x: 0.25, y: 0.5 },
      { id: 'end', at: 1, x: 0.75, y: 0.5 },
    ],
  } as const;
  const sample = (motion: NonNullable<typeof state.cursorMotions>[number]) => {
    state.cursorMotions = [motion];
    const rendered = resolveQuickEditEffectiveState(state).zoomRegions[0]!;
    const yaw = (time: number) => quickEditSpatialTargetCamera(rendered, time).spatial?.rotation[1];
    return [yaw(1), yaw(2.5), yaw(4)];
  };
  for (const yaw of sample({ ...cursor, points: [...cursor.points] })) {
    expect(yaw).toBeLessThan(-0.1);
  }
  for (const variant of [{ enabled: false }, { start: 0, end: 1 }]) {
    for (const yaw of sample({ ...cursor, ...variant, points: [...cursor.points] })) {
      expect(yaw).toBeCloseTo(Math.sin((10 * Math.PI) / 180), 6);
    }
  }
  state.zoom = {
    enabled: true,
    regions: [{ ...region, sourceAnchor: { start: 2, end: 5 } }],
  };
  state.audio.voiceoverSegments = buildReviewTimeMap(6, [
    { id: 'cut', kind: 'cut', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
  ]);
  const { timeDomain: _resultClock, ...legacyCursor } = cursor;
  for (const yaw of sample({
    ...legacyCursor,
    start: 2.25,
    end: 2.75,
    points: [...cursor.points],
  })) {
    expect(yaw).toBeLessThan(-0.1);
  }
  expect(region.keys?.[1]).toMatchObject({ cursorComposition: { mode: 'right' } });
});

it('keeps the entrance continuous through an interior manual 3D pose', () => {
  const region: QuickEditZoomRegion = {
    ...createQuickEditZoomRegion({ id: 'spatial-enter', at: 0, duration: 4 }),
    effect: '3d',
    enter: { type: 'linear', duration: 0.1 },
    exit: { type: 'none', duration: 0 },
    keys: [0, 0.1625, 1].map((at, index) => ({
      id: `enter-${index}`,
      at,
      family: '3d',
      ...(index < 2 ? { transition: 'linear' } : {}),
      perspective: {
        ...DEFAULT_QUICK_EDIT_PERSPECTIVE,
        enabled: true,
        rotateY: index === 0 ? 10 : 24,
      },
    })),
  };
  const yaw = (time: number) => evaluateQuickEditCameraAtTime([region], time).spatial!.rotation[1];
  expect(yaw(0.65)).toBeGreaterThan(0.03);
  expect(yaw(0.65 - 1e-5)).toBeCloseTo(yaw(0.65), 4);
  expect(yaw(0.65 + 1e-5)).toBeCloseTo(yaw(0.65), 4);
});

it.each(['fixed', 'follow-video'] as const)(
  'keeps manual 3D framing and Orbit over Zoom with a %s background',
  (zoomBehavior) => {
    const region = {
      ...createQuickEditZoomRegion({ id: 'spatial-window', at: 0, duration: 4 }),
      effect: '3d' as const,
      enter: { type: 'none' as const, duration: 0 },
      exit: { type: 'none' as const, duration: 0 },
      keys: [0, 0.25, 1].map((at, index) => ({
        id: `window-${index}`,
        at,
        family: '3d' as const,
        ...(index < 2 ? { transition: 'linear' as const } : {}),
        perspective: DEFAULT_QUICK_EDIT_PERSPECTIVE,
        cursorComposition: {
          mode: index === 2 ? ('left' as const) : ('off' as const),
          amount: 0.5,
          smoothness: 0.6,
        },
      })),
    };
    const zoom = {
      ...createQuickEditZoomRegion({ id: 'underlying-zoom', at: 0, duration: 4 }),
      transform: { scale: 2, centerX: 0.5, centerY: 0.5 },
      enter: region.enter,
      exit: region.exit,
    };
    const framing = (time: number, spatialRegion: QuickEditZoomRegion = region) => {
      const camera = evaluateQuickEditCameraAtTime([zoom, spatialRegion], time);
      return computeQuickEditSceneCamera(
        {
          videoRect: { x: 0, y: 0, width: 100, height: 100 },
          videoTransform: { x: -50, y: -50, width: camera.scale * 100, height: camera.scale * 100 },
          ...(camera.spatial ? { spatial: camera.spatial } : {}),
        },
        {
          enabled: true,
          type: 'solid',
          color: '#122132',
          zoomBehavior,
          layout: { padding: 0, cornerRadius: 0 },
        }
      );
    };
    const atKey = framing(1);
    expect(framing(1 - 1e-5).windowClip.width).toBeCloseTo(atKey.windowClip.width, 2);
    expect(framing(1 + 1e-5).windowClip.width).toBeCloseTo(atKey.windowClip.width, 2);
    expect(framing(1 + 1e-5).backgroundScale).toBeCloseTo(atKey.backgroundScale, 4);
    expect(framing(2.5).windowClip.width).toBe(atKey.windowClip.width);

    const legacy = {
      ...region,
      keys: region.keys.map(({ cursorComposition: _composition, ...key }, index) => ({
        ...key,
        perspective:
          index === 2
            ? { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 20 }
            : DEFAULT_QUICK_EDIT_PERSPECTIVE,
      })),
    };
    const oldFlat = framing(0.5, legacy);
    expect(oldFlat.backgroundScale).toBe(zoomBehavior === 'follow-video' ? 2 : 1);
    expect(oldFlat.windowClip.width).toBe(zoomBehavior === 'follow-video' ? 200 : 100);
    expect(framing(2.5, legacy).windowClip.width).toBe(200);

    const opposingTilts = {
      ...region,
      keys: [0, 1].map((at) => ({
        ...region.keys[0]!,
        id: `tilt-${at}`,
        at,
        perspective: {
          ...DEFAULT_QUICK_EDIT_PERSPECTIVE,
          enabled: true,
          rotateY: at === 0 ? -20 : 20,
        },
      })),
    };
    for (const time of [2 - 1e-5, 2, 2 + 1e-5]) {
      expect(framing(time, opposingTilts).windowClip.width).toBeCloseTo(200, 2);
    }
    const midpoint = quickEditSpatialTargetCamera(opposingTilts, 2).spatial;
    expect(midpoint?.rotation[1]).toBeCloseTo(0, 6);
    expect(midpoint?.windowMotion).toBe(1);
    expect(midpoint?.lockBackground).toBe(true);

    const inheritedTilts = {
      ...region,
      keys: [
        ...opposingTilts.keys.map(({ cursorComposition: _composition, ...key }) => ({
          ...key,
          at: key.at / 2,
        })),
        region.keys[2]!,
      ],
    };
    for (const time of [1 - 1e-5, 1, 1 + 1e-5]) {
      expect.soft(framing(time, inheritedTilts).windowClip.width).toBeCloseTo(200, 2);
    }

    const orbitPath: CursorFocusPath = {
      version: 1,
      mode: 'follow',
      smoothing: 0.6,
      sensitivity: 0.5,
      gapPolicy: 'hold',
      segments: [
        {
          id: 'orbit-source',
          binding: { kind: 'project' },
          start: 0,
          end: 2,
          // These observations on opposite sides of the center yield a neutral Orbit at 1.5 s.
          keys: [0.125, 0.9271200981319986].map((y, index) => ({
            id: `orbit-${index}`,
            time: 2 * index,
            x: 0.5,
            y,
            anchor: 'boundary',
            interpolation: 'linear',
          })),
        },
      ],
    };
    const inheritedOrbit = {
      ...legacy,
      cursorComposition: { mode: 'orbit' as const, amount: 0.5, smoothness: 0.6 },
      cursorFocus: { path: orbitPath },
    };
    expect(evaluateCursorOrientation(resolveReviewCursorOrientation(inheritedOrbit), 1.5)).toEqual({
      x: 0,
      y: 0,
    });
    expect(framing(1.5, inheritedOrbit).backgroundScale).toBe(
      zoomBehavior === 'follow-video' ? 2 : 1
    );
    expect(evaluateQuickEditCameraAtTime([zoom, inheritedOrbit], 1.5).spatial).toBeUndefined();
  }
);

it('uses raw observed positions outside the crop and shares history across adjacent cursor regions', async () => {
  const path = (x: number): CursorFocusPath => ({
    version: 1,
    mode: 'follow',
    smoothing: 1,
    sensitivity: 0.5,
    gapPolicy: 'hold',
    segments: [
      {
        id: 'capture',
        binding: { kind: 'project' },
        start: 0,
        end: 6,
        keys: [
          { time: 0, x, y: 0.5 },
          { time: 0.2, x: 1 - x, y: 0.5 },
          { time: 6, x: 1 - x, y: 0.5 },
        ].map((point, index) => ({
          ...point,
          id: `key${index}`,
          anchor: 'movement',
          interpolation: 'linear',
        })),
      },
    ],
  });
  const first = createQuickEditZoomRegion({ id: 'first', at: 0, duration: 3 });
  first.cursorFocus = {
    path: path(0.9),
    observed: path(0.1),
    scene: {
      source: { width: 1000, height: 600 },
      background: createQuickEditAdvancedState().background,
      canvas: { width: 500, height: 300, crop: { x: 0.25, y: 0.25, width: 0.5, height: 0.5 } },
    },
  };
  const second = { ...first, id: 'second', start: 3, end: 6 };
  const plan = resolveReviewCursorOrientation(first)!;
  const next = resolveReviewCursorOrientation(second)!;
  expect(next).not.toBe(plan);
  expect(plan.spans[0]!.start).toBe(0);
  expect(plan.spans.at(-1)!.end).toBe(3);
  expect(next.spans[0]!.start).toBe(3);
  expect(next.spans.at(-1)!.end).toBe(6);
  const expected = createCursorOrientationPlan({
    settings: first.cursorComposition!,
    start: 0,
    end: 6,
    observations: [
      { time: 0, x: -0.3, y: 0.5 },
      { time: 0.2, x: 1.3, y: 0.5 },
      { time: 6, x: 1.3, y: 0.5 },
    ],
  });
  for (const time of [0, 0.05, 0.1, 0.3, 1, 3, 5.9]) {
    const actual = evaluateCursorOrientation(time <= 3 ? plan : next, time);
    const reference = evaluateCursorOrientation(expected, time);
    expect(Math.hypot(actual.x - reference.x, actual.y - reference.y)).toBeLessThanOrEqual(0.1);
  }
  expect(evaluateCursorOrientation(plan, 3)).toEqual(evaluateCursorOrientation(next, 3));
  const { evaluateCameraTrajectoryDerivative } =
    await import('../../composition/motion/camera-trajectory');
  for (const order of [1, 2] as const) {
    const left = evaluateCameraTrajectoryDerivative(plan.spans.at(-1)!, 3, order);
    const right = evaluateCameraTrajectoryDerivative(next.spans[0]!, 3, order);
    expect(left.x).toBeCloseTo(right.x, 9);
    expect(left.y).toBeCloseTo(right.y, 9);
  }
  expect(evaluateCursorOrientation(next, 5.9).y).toBeCloseTo(-22, 5);
});

it('starts an independent Gallery response at the exact source cut without anticipating the next run', () => {
  const region = createQuickEditZoomRegion({ id: 'cut', at: 0, duration: 4 });
  const path: CursorFocusPath = {
    version: 1,
    mode: 'follow',
    smoothing: 0,
    sensitivity: 0.5,
    gapPolicy: 'hold',
    segments: [
      {
        id: 'before',
        binding: { kind: 'project' },
        start: 0,
        end: 2,
        keys: [0, 2].map((time) => ({
          id: `a${time}`,
          time,
          x: 0,
          y: 0.5,
          anchor: 'boundary',
          interpolation: 'linear',
        })),
      },
      {
        id: 'after',
        binding: { kind: 'project' },
        start: 4,
        end: 6,
        keys: [4, 6].map((time) => ({
          id: `b${time}`,
          time,
          x: 1,
          y: 0.5,
          anchor: 'boundary',
          interpolation: 'linear',
        })),
      },
    ],
  };
  region.cursorFocus = {
    path,
    observed: path,
    timeMap: [
      { kind: 'keep', sourceStart: 0, sourceEnd: 2, resultStart: 0, resultEnd: 2, rate: 1 },
      { kind: 'cut', sourceStart: 2, sourceEnd: 4, resultStart: 2, resultEnd: 2, rate: 1 },
      { kind: 'keep', sourceStart: 4, sourceEnd: 6, resultStart: 2, resultEnd: 4, rate: 1 },
    ],
  };
  const plan = resolveReviewCursorOrientation(region)!;
  expect(evaluateCursorOrientation(plan, 1.99).y).toBeCloseTo(22, 9);
  expect(evaluateCursorOrientation(plan, 2).y).toBeCloseTo(-22, 9);
  expect(evaluateCursorOrientation(plan, 3.99).y).toBeCloseTo(-22, 9);
});

it('composes independent 3D over zoom framing and suppresses a later overlapping spatial region', async () => {
  const { resolveQuickEditActiveFocusRegions } = await import('./focus-layout');
  const zoom = createQuickEditZoomRegion({ id: 'framing', at: 0, duration: 8 });
  const spatial = {
    ...createQuickEditZoomRegion({ id: 'spatial', at: 1, duration: 5 }),
    effect: '3d' as const,
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 25 },
  };
  const duplicate = {
    ...spatial,
    id: 'duplicate',
    start: 2,
    end: 7,
    perspective: { ...spatial.perspective, rotateY: -40 },
  };
  const regions = [zoom, spatial, duplicate];
  expect(resolveQuickEditActiveFocusRegions(regions).map((r) => r.id)).toEqual([
    'framing',
    'spatial',
  ]);
  const frame = evaluateQuickEditCameraAtTime(regions, 3);
  expect(frame.scale).toBe(evaluateQuickEditCameraAtTime([zoom], 3).scale);
  expect(frame.spatial?.rotation).toEqual(
    evaluateQuickEditCameraAtTime([spatial], 3).spatial?.rotation
  );
  expect(evaluateQuickEditCameraAtTime(regions, 6.5).spatial).toBeUndefined();
  expect(regions[2]).toBe(duplicate);
});

it('links spatial poses through a simultaneous zoom and preserves the drift clock', () => {
  const a = {
    ...createQuickEditZoomRegion({ id: '3d-a', at: 0, duration: 2 }),
    effect: '3d' as const,
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 30 },
    spatialMotion: {
      enabled: true,
      easing: 'linear' as const,
      end: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 10 },
    },
    linkTo: '3d-b',
  };
  const { linkTo: _link, spatialMotion: _motion, ...retained } = a;
  const b = {
    ...retained,
    id: '3d-b',
    start: 4,
    end: 6,
    perspective: { ...a.perspective, rotateY: -20 },
  };
  const zoom = createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 6 });
  const frame = evaluateQuickEditCameraAtTime([a, zoom, b], 3);
  expect(frame.scale).toBe(zoom.transform.scale);
  expect(frame.spatial).toBeDefined();
  expect(frame.spatial?.rotation).not.toEqual(
    evaluateQuickEditCameraAtTime([a, zoom], 3).spatial?.rotation
  );
});

it('retains the spatial motion clock across source cuts and rate projection', async () => {
  const { projectReviewFocus } = await import('../focus-edits');
  const { cameraSpatialMotionPose } = await import('../../project/motion/spatial');
  const region = {
    ...createQuickEditZoomRegion({ id: 'flight', at: 0, duration: 6 }),
    effect: '3d' as const,
    sourceAnchor: { start: 0, end: 6 },
    perspective: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: 30 },
    spatialMotion: {
      enabled: true,
      easing: 'linear' as const,
      end: { ...DEFAULT_QUICK_EDIT_PERSPECTIVE, enabled: true, rotateY: -30 },
    },
    enter: { type: 'none' as const, duration: 0 },
    exit: { type: 'none' as const, duration: 0 },
  };
  const projected = projectReviewFocus(
    [region],
    [
      { kind: 'keep', sourceStart: 0, sourceEnd: 2, resultStart: 0, resultEnd: 2, rate: 1 },
      { kind: 'cut', sourceStart: 2, sourceEnd: 4, resultStart: 2, resultEnd: 2, rate: 1 },
      { kind: 'speed', sourceStart: 4, sourceEnd: 6, resultStart: 2, resultEnd: 3, rate: 2 },
    ]
  );
  const expected = interpolateQuickEditSpatial(null, cameraSpatialMotionPose(region, 5 / 6), 1);
  expect(evaluateQuickEditCameraAtTime(projected, 2.5).spatial?.rotation).toEqual(
    expected.rotation
  );
});
