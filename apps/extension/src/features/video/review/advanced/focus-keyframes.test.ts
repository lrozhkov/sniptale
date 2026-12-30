import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CAMERA_DEPTH,
  DEFAULT_CAMERA_PERSPECTIVE,
  DEFAULT_CURSOR_COMPOSITION,
  cameraSpatialMotionPose,
} from '../../project/motion/spatial';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../project/scene/focus-appearance';
import { SpeedRamp } from '../speed-ramp';
import { quickEditMotionBlurKeyRanges } from './motion-blur';
import { buildReviewTimeMap } from '../timeline';
import { projectReviewFocus } from '../focus-edits';
import { anchorReviewVisual, anchorReviewVisualSource } from '../visual-anchor';
import { createQuickEditZoomRegion } from './zoom';
import {
  MAX_QUICK_EDIT_FOCUS_KEYS,
  MIN_FOCUS_KEY_GAP,
  authorQuickEditFocusKeyAtPhase,
  cameraTranslation,
  canAuthorQuickEditFocusKeyAtPhase,
  cloneQuickEditFocusKeys,
  createQuickEditFocusKeyAtPhase,
  deleteQuickEditFocusKey,
  evaluateQuickEditBorderKeyAtPhase,
  evaluateQuickEditFocusPhase,
  evaluateQuickEditSpatialKeyAtPhase,
  evaluateQuickEditSpotlightKeyAtPhase,
  evaluateQuickEditZoomKeyAtPhase,
  insertQuickEditFocusKey,
  materializeLegacySpatialMotionKeys,
  moveQuickEditFocusKey,
  parseQuickEditFocusKeys,
  recoverUnreachableFocusKey,
  resolveQuickEditFocusKeyPresentedTime,
  resolveQuickEditFocusPhaseAtResultTime,
  updateQuickEditFocusKey,
  type QuickEditBorderFocusKey,
  type QuickEditLensFocusKey,
  type QuickEditSpatialFocusKey,
  type QuickEditSpotlightFocusKey,
  type QuickEditZoomFocusKey,
} from './focus-keyframes';

const zoomKey = (
  id: string,
  at: number,
  scale: number,
  centerX = 0.5,
  centerY = 0.5,
  transition?: QuickEditZoomFocusKey['transition']
): QuickEditZoomFocusKey => ({
  id,
  at,
  family: 'zoom',
  ...(transition ? { transition } : {}),
  transform: { scale, centerX, centerY },
});

describe('parseQuickEditFocusKeys', () => {
  it('retains safe outgoing blur only on nonterminal Zoom keys', () => {
    const first = zoomKey('start', 0, 1.5);
    const middle = zoomKey('middle', 0.5, 2);
    const end = zoomKey('end', 1, 3);
    const motionBlur = { enabled: true, strength: 0.75 };
    const keys = [first, { ...middle, motionBlur }, end];
    expect(parseQuickEditFocusKeys(keys, 'zoom')).toEqual(keys);
    expect(parseQuickEditFocusKeys([first, { ...end, motionBlur }], 'zoom')).toBeNull();
    expect(
      parseQuickEditFocusKeys(
        [first, { ...middle, motionBlur: { enabled: true, strength: 2 } }, end],
        'zoom'
      )
    ).toBeNull();
    expect(
      parseQuickEditFocusKeys(
        [first, { ...middle, motionBlur: { ...motionBlur, unknownOption: true } }, end],
        'zoom'
      )
    ).toBeNull();
    const region = { ...createQuickEditZoomRegion({ id: 'zoom', at: 0 }), keys };
    expect(updateQuickEditFocusKey(region, 'end', { motionBlur })).toBeNull();
    expect(
      updateQuickEditFocusKey(region, 'middle', { motionBlur: { ...motionBlur, enabled: false } })
        ?.keys
    ).toEqual([first, { ...middle, motionBlur: { enabled: false, strength: 0.75 } }, end]);
    expect(updateQuickEditFocusKey(region, 'middle', { motionBlur: null })?.keys).toEqual([
      first,
      middle,
      end,
    ]);
    expect(deleteQuickEditFocusKey(region, 'start')).toBeNull();
    expect(deleteQuickEditFocusKey(region, 'end')).toBeNull();
    expect(deleteQuickEditFocusKey(region, 'middle')).toEqual(
      createQuickEditZoomRegion({ id: 'zoom', at: 0 })
    );

    const spotlight = createQuickEditSpotlight();
    const { area, strength, blur, roundness } = spotlight;
    const spotStart: QuickEditSpotlightFocusKey = {
      id: 'start',
      at: 0,
      family: 'spotlight',
      spotlight: { area, strength, blur, roundness, effect: 'dim' },
    };
    const spotEnd = { ...spotStart, id: 'end', at: 1 };
    const spotRegion = {
      ...region,
      spotlight,
      keys: [{ ...spotStart, transition: 'linear' as const }, spotEnd],
    };
    expect(updateQuickEditFocusKey(spotRegion, 'start', { motionBlur })).toBeNull();
    expect(
      parseQuickEditFocusKeys([{ ...spotStart, motionBlur }, spotEnd], 'spotlight')
    ).toBeNull();
    expect(deleteQuickEditFocusKey(spotRegion, 'end')).toBeNull();
  });

  it('admits valid ordered keys for all five families and enforces key limits', () => {
    const zoomKeys: QuickEditZoomFocusKey[] = [
      zoomKey('z0', 0.1, 1.5, 0.25, 0.25, 'linear'),
      zoomKey('z1', 0.9, 2.5, 0.75, 0.75),
    ];
    expect(parseQuickEditFocusKeys(zoomKeys, 'zoom')).toEqual(zoomKeys);

    const spotlightKeys: QuickEditSpotlightFocusKey[] = [
      {
        id: 's0',
        at: 0,
        family: 'spotlight',
        transition: 'ease-in-out',
        spotlight: {
          area: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
          effect: 'dim',
          strength: 0.5,
          blur: 8,
          roundness: 0.05,
        },
      },
      {
        id: 's1',
        at: 1,
        family: 'spotlight',
        spotlight: {
          area: { x: 0.4, y: 0.4, width: 0.4, height: 0.4 },
          effect: 'blur',
          strength: 0.8,
          blur: 20,
          roundness: 0.2,
        },
      },
    ];
    expect(parseQuickEditFocusKeys(spotlightKeys, 'spotlight')).toEqual(spotlightKeys);

    const lensKeys: QuickEditLensFocusKey[] = [
      {
        id: 'l0',
        at: 0.2,
        family: 'lens',
        transition: 'hold',
        spotlight: {
          area: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
          magnification: 2,
          lensOptics: 'flat',
          lensShape: 'rounded',
          lensEdgeWidth: 8,
          roundness: 0.1,
        },
      },
      {
        id: 'l1',
        at: 0.8,
        family: 'lens',
        spotlight: {
          area: { x: 0.5, y: 0.5, width: 0.3, height: 0.3 },
          magnification: 3,
          lensOptics: 'optical',
          lensShape: 'circle',
          lensEdgeWidth: 16,
          roundness: 0.5,
        },
      },
    ];
    expect(parseQuickEditFocusKeys(lensKeys, 'lens')).toEqual(lensKeys);
    const lensEnd = lensKeys[1]!;
    expect(
      parseQuickEditFocusKeys(
        [lensKeys[0], { ...lensEnd, spotlight: { ...lensEnd.spotlight, effect: 'dim' } }],
        'lens'
      )
    ).toBeNull();

    const borderKeys: QuickEditBorderFocusKey[] = [
      {
        id: 'b0',
        at: 0,
        family: 'border',
        transition: 'linear',
        border: {
          area: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
          color: '#ff0000ff',
          width: 2,
          roundness: 0.05,
          style: 'solid',
        },
      },
      {
        id: 'b1',
        at: 1,
        family: 'border',
        border: {
          area: { x: 0.3, y: 0.3, width: 0.5, height: 0.5 },
          color: '#0000ffff',
          width: 8,
          roundness: 0.2,
          style: 'dashed',
        },
      },
    ];
    expect(parseQuickEditFocusKeys(borderKeys, 'border')).toEqual(borderKeys);

    const spatialKeys: QuickEditSpatialFocusKey[] = [
      {
        id: 'p0',
        at: 0,
        family: '3d',
        transition: 'linear',
        perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: 10 },
        depthOfField: { ...DEFAULT_CAMERA_DEPTH, enabled: true, mode: 'area' },
      },
      {
        id: 'p1',
        at: 1,
        family: '3d',
        perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateY: -20 },
      },
    ];
    expect(parseQuickEditFocusKeys(spatialKeys, '3d')).toEqual(spatialKeys);

    const atCap = Array.from({ length: MAX_QUICK_EDIT_FOCUS_KEYS }, (_, i) =>
      zoomKey(`k-${i}`, i / (MAX_QUICK_EDIT_FOCUS_KEYS - 1), 1.5)
    );
    expect(parseQuickEditFocusKeys(atCap, 'zoom')).toHaveLength(MAX_QUICK_EDIT_FOCUS_KEYS);
    const overCap = Array.from({ length: MAX_QUICK_EDIT_FOCUS_KEYS + 1 }, (_, i) =>
      zoomKey(`k-${i}`, i / MAX_QUICK_EDIT_FOCUS_KEYS, 1.5)
    );
    expect(parseQuickEditFocusKeys(overCap, 'zoom')).toBeNull();
  });

  it('rejects unknown fields in each nested 3D key setting', () => {
    const key: QuickEditSpatialFocusKey = {
      id: 'key-3d',
      at: 0.5,
      family: '3d',
      perspective: DEFAULT_CAMERA_PERSPECTIVE,
      depthOfField: DEFAULT_CAMERA_DEPTH,
      cursorComposition: DEFAULT_CURSOR_COMPOSITION,
    };
    expect(parseQuickEditFocusKeys([key], '3d')).toEqual([key]);

    expect(
      parseQuickEditFocusKeys([{ ...key, perspective: { ...key.perspective, extra: true } }], '3d')
    ).toBeNull();
    expect(
      parseQuickEditFocusKeys(
        [{ ...key, depthOfField: { ...DEFAULT_CAMERA_DEPTH, extra: true } }],
        '3d'
      )
    ).toBeNull();
    expect(
      parseQuickEditFocusKeys(
        [{ ...key, cursorComposition: { ...DEFAULT_CURSOR_COMPOSITION, extra: true } }],
        '3d'
      )
    ).toBeNull();
  });

  it('rejects empty, duplicate, unordered, terminal-transition, or mismatched keys', () => {
    expect(parseQuickEditFocusKeys([], 'zoom')).toBeNull();
    expect(parseQuickEditFocusKeys([zoomKey('a', 0, 2, 0.5, 0.5, 'linear')], 'zoom')).toBeNull();
    expect(
      parseQuickEditFocusKeys([zoomKey('a', 0.5, 2), zoomKey('a', 0.8, 3)], 'zoom')
    ).toBeNull();
    expect(
      parseQuickEditFocusKeys([zoomKey('a', 0.5, 2), zoomKey('b', 0.5, 3)], 'zoom')
    ).toBeNull();
    expect(
      parseQuickEditFocusKeys([zoomKey('a', 0.7, 2), zoomKey('b', 0.3, 3)], 'zoom')
    ).toBeNull();
    expect(parseQuickEditFocusKeys([zoomKey('a', -0.01, 2)], 'zoom')).toBeNull();
    expect(parseQuickEditFocusKeys([zoomKey('a', 1.01, 2)], 'zoom')).toBeNull();
    expect(parseQuickEditFocusKeys([zoomKey('a', 0.5, 2)], 'border')).toBeNull();
    expect(parseQuickEditFocusKeys([{ ...zoomKey('a', 0.5, 2), extra: true }], 'zoom')).toBeNull();
    expect(
      parseQuickEditFocusKeys(
        [
          {
            id: 'a',
            at: 0.5,
            family: 'zoom',
            transform: { scale: 2, centerX: 0.5, centerY: 0.5, spatial: {} },
          },
        ],
        'zoom'
      )
    ).toBeNull();
    expect(
      parseQuickEditFocusKeys(
        [
          {
            id: 's0',
            at: 0.5,
            family: 'spotlight',
            spotlight: {
              area: { x: 0.1, y: 0.1, width: 0.3, height: 0.3 },
              effect: 'magnify',
              strength: 0.5,
              blur: 8,
              roundness: 0.05,
            },
          },
        ],
        'spotlight'
      )
    ).toBeNull();
  });
});

describe('family evaluators and exact two-sided boundaries', () => {
  it('keeps nonzero matching velocity through a smooth intermediate key in every focus family', () => {
    const base = createQuickEditZoomRegion({ id: 'path', at: 0, duration: 8 });
    const times = [0, 0.35, 1];
    const values = [0.2, 0.4, 0.7];
    const area = (x: number) => ({ x, y: 0.2, width: 0.2, height: 0.2 });
    const border = createQuickEditBorder();
    const spot = createQuickEditSpotlight();
    const zoom = { ...base, keys: times.map((at, i) => zoomKey(`z${i}`, at, 2, values[i]!)) };
    const framed = {
      ...base,
      border,
      keys: times.map((at, i): QuickEditBorderFocusKey => ({
        id: `b${i}`,
        at,
        family: 'border',
        border: { ...border, area: area(values[i]!) },
      })),
    };
    const spotlight = {
      ...base,
      spotlight: spot,
      keys: times.map((at, i): QuickEditSpotlightFocusKey => ({
        id: `s${i}`,
        at,
        family: 'spotlight',
        spotlight: {
          area: area(values[i]!),
          effect: 'dim',
          strength: 0.6,
          blur: 8,
          roundness: 0.1,
        },
      })),
    };
    const lens = {
      ...base,
      spotlight: { ...spot, effect: 'magnify' as const },
      keys: times.map((at, i): QuickEditLensFocusKey => ({
        id: `l${i}`,
        at,
        family: 'lens',
        spotlight: { area: area(values[i]!), magnification: 2, roundness: 0.1 },
      })),
    };
    const spatial = {
      ...base,
      effect: '3d' as const,
      keys: times.map((at, i): QuickEditSpatialFocusKey => ({
        id: `p${i}`,
        at,
        family: '3d',
        perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: values[i]! * 30 },
      })),
    };
    const spotX = (region: typeof spotlight | typeof lens, phase: number) => {
      const result = evaluateQuickEditSpotlightKeyAtPhase(region, phase);
      if (result?.kind !== 'single') throw new Error('Expected one focus appearance');
      return result.spotlight.area.x;
    };
    const readers = [
      (u: number) => cameraTranslation(evaluateQuickEditZoomKeyAtPhase(zoom, u)).x,
      (u: number) => evaluateQuickEditBorderKeyAtPhase(framed, u).area.x,
      (u: number) => spotX(spotlight, u),
      (u: number) => spotX(lens, u),
      (u: number) => evaluateQuickEditSpatialKeyAtPhase(spatial, u).perspective!.rotateX!,
    ];
    for (const read of readers) {
      const key = 0.35,
        epsilon = 1e-5;
      const before = (read(key) - read(key - epsilon)) / epsilon;
      const after = (read(key + epsilon) - read(key)) / epsilon;
      expect(before).toBeGreaterThan(0.05);
      expect(after).toBeCloseTo(before, 2);
    }
  });

  it('restarts promptly after a real corner without overshooting the camera boundary', () => {
    const region = {
      ...createQuickEditZoomRegion({ id: 'corner', at: 0, duration: 7.76 }),
      keys: [
        zoomKey('start', 0, 1.5, 0.528, 0.517),
        zoomKey('corner', 0.15245, 1.5, 0.165, 0.073),
        zoomKey('end', 0.84207, 1.5, 0.792, 0.01),
        zoomKey('return', 1, 1.5, 0.528, 0.517),
      ],
    };
    const sample = (u: number) => cameraTranslation(evaluateQuickEditZoomKeyAtPhase(region, u));
    expect(sample(0.15245)).toEqual({ x: 0, y: 0 });
    expect(sample(0.15245 + 0.1 / 7.76).x).toBeGreaterThan(0.002);
    for (let i = 0; i <= 1000; i++) {
      const { x, y } = sample(i / 1000);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(0.5);
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(0.5);
    }
  });

  it('keeps coupled zoom and opening geometry inside the admitted domain', () => {
    const base = createQuickEditZoomRegion({ id: 'bounded', at: 0, duration: 6 });
    const zoom = {
      ...base,
      keys: [
        zoomKey('a', 0, 1.2, 0.75, 0.2),
        zoomKey('b', 0.3, 3, 0.8, 0.8),
        zoomKey('c', 1, 1.4, 0.1, 0.1),
      ],
    };
    const border = createQuickEditBorder();
    const areas = [
      { x: 0.6, y: 0, width: 0.4, height: 0.6 },
      { x: 0.2, y: 0.6, width: 0.8, height: 0.4 },
      { x: 0.1, y: 0.8, width: 0.7, height: 0.2 },
    ];
    const framed = {
      ...base,
      border,
      keys: [0, 0.3, 1].map((at, i): QuickEditBorderFocusKey => ({
        id: `b${i}`,
        at,
        family: 'border',
        border: { ...border, area: areas[i]! },
      })),
    };
    for (let i = 0; i <= 600; i++) {
      const phase = i / 600;
      const camera = evaluateQuickEditZoomKeyAtPhase(zoom, phase);
      const translation = cameraTranslation(camera);
      expect(camera.scale).toBeGreaterThanOrEqual(1.2);
      expect(camera.scale).toBeLessThanOrEqual(3);
      expect(translation.x).toBeGreaterThanOrEqual(0);
      expect(translation.y).toBeGreaterThanOrEqual(0);
      expect(translation.x).toBeLessThanOrEqual(camera.scale - 1);
      expect(translation.y).toBeLessThanOrEqual(camera.scale - 1);
      const area = evaluateQuickEditBorderKeyAtPhase(framed, phase).area;
      expect(area.x).toBeGreaterThanOrEqual(-1e-8);
      expect(area.y).toBeGreaterThanOrEqual(-1e-8);
      expect(area.width).toBeGreaterThanOrEqual(0.01);
      expect(area.height).toBeGreaterThanOrEqual(0.01);
      expect(area.x + area.width).toBeLessThanOrEqual(1.0000001);
      expect(area.y + area.height).toBeLessThanOrEqual(1.0000001);
    }
    for (const key of zoom.keys)
      expect(evaluateQuickEditZoomKeyAtPhase(zoom, key.at)).toEqual(key.transform);
    for (const key of framed.keys)
      expect(evaluateQuickEditBorderKeyAtPhase(framed, key.at).area).toEqual(key.border.area);
  });

  it('continues through the 3D roll seam and moves the depth-of-field area without a stop', () => {
    const region = {
      ...createQuickEditZoomRegion({ id: 'roll', at: 0, duration: 6 }),
      effect: '3d' as const,
      keys: [170, -175, -145].map((rotateZ, i): QuickEditSpatialFocusKey => ({
        id: `r${i}`,
        at: [0, 0.4, 1][i]!,
        family: '3d',
        perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateZ, strength: 0.8 },
        depthOfField: { ...DEFAULT_CAMERA_DEPTH, enabled: true, x: 0.2 + 0.2 * i },
      })),
    };
    const read = (u: number) => evaluateQuickEditSpatialKeyAtPhase(region, u);
    const near = read(0.4 - 1e-5),
      at = read(0.4),
      after = read(0.4 + 1e-5);
    expect(at.perspective!.rotateZ!).toBe(-175);
    expect(near.perspective!.rotateZ!).toBeLessThan(-175);
    expect(after.perspective!.rotateZ!).toBeGreaterThan(-175);
    const first = (at.perspective!.rotateZ! - near.perspective!.rotateZ!) / 1e-5;
    const second = (after.perspective!.rotateZ! - at.perspective!.rotateZ!) / 1e-5;
    expect(first).toBeGreaterThan(1);
    expect(second).toBeCloseTo(first, 2);
    expect(near.depthOfField!.x).toBeLessThan(at.depthOfField!.x);
    expect(after.depthOfField!.x).toBeGreaterThan(at.depthOfField!.x);
  });

  it('authors the visible trajectory pose on retimed and legacy frozen source anchors', () => {
    const base = {
      ...createQuickEditZoomRegion({ id: 'retimed', at: 0, duration: 5 }),
      keys: [zoomKey('a', 0, 2, 0.25), zoomKey('b', 0.5, 2, 0.45), zoomKey('c', 1, 2, 0.65)],
    };
    const speed = buildReviewTimeMap(10, [
      {
        id: 'fast',
        kind: 'speed',
        start: 0,
        end: 10,
        requestedStart: 0,
        requestedEnd: 10,
        rate: 2,
        audio: 'speed',
      },
    ]);
    const freeze = buildReviewTimeMap(10, [
      {
        id: 'held',
        kind: 'freeze',
        start: 2,
        end: 2,
        requestedStart: 2,
        requestedEnd: 2,
        duration: 4,
        frameTime: 2,
        frameDuration: 0.04,
      },
    ]);
    const source = { ...base, sourceAnchor: { start: 0, end: 10 } };
    const visual = { ...base, visualAnchor: anchorReviewVisualSource({ start: 0, end: 10 }) };
    for (const [region, timeMap] of [
      [source, speed],
      [visual, speed],
      [source, freeze],
    ] as const) {
      const phase = 0.025;
      const projected = projectReviewFocus([region], timeMap)[0]!;
      const visible = evaluateQuickEditZoomKeyAtPhase(projected, phase);
      const authored = authorQuickEditFocusKeyAtPhase(region, phase, () => 'new', timeMap)!;
      const key = authored.region.keys!.find((value) => value.id === 'new');
      expect(key?.family).toBe('zoom');
      if (key?.family !== 'zoom') throw new Error('Zoom key was not created');
      expect(key.transform).toEqual(visible);
      expect(authored.region.phaseClock).toBeUndefined();
    }
  });

  it('holds outside the first/last key without extrapolation and respects linear, ease-in-out, and hold', () => {
    const region = {
      ...createQuickEditZoomRegion({ id: 'z', at: 0, duration: 10 }),
      keys: [
        zoomKey('k0', 0.2, 2, 0.25, 0.25, 'hold'),
        zoomKey('k1', 0.5, 3, 0.5, 0.5, 'linear'),
        zoomKey('k2', 0.8, 4, 0.75, 0.75),
      ],
    };
    expect(evaluateQuickEditZoomKeyAtPhase(region, 0)).toEqual({
      scale: 2,
      centerX: 0.25,
      centerY: 0.25,
    });
    expect(evaluateQuickEditZoomKeyAtPhase(region, 0.2)).toEqual({
      scale: 2,
      centerX: 0.25,
      centerY: 0.25,
    });
    expect(evaluateQuickEditZoomKeyAtPhase(region, 0.5 - 1e-9)).toEqual({
      scale: 2,
      centerX: 0.25,
      centerY: 0.25,
    });
    expect(evaluateQuickEditZoomKeyAtPhase(region, 0.5)).toEqual({
      scale: 3,
      centerX: 0.5,
      centerY: 0.5,
    });
    expect(evaluateQuickEditZoomKeyAtPhase(region, 0.65).scale).toBeCloseTo(3.5, 10);
    expect(evaluateQuickEditZoomKeyAtPhase(region, 0.8)).toEqual({
      scale: 4,
      centerX: 0.75,
      centerY: 0.75,
    });
    expect(evaluateQuickEditZoomKeyAtPhase(region, 1)).toEqual({
      scale: 4,
      centerX: 0.75,
      centerY: 0.75,
    });

    const eased = {
      ...region,
      keys: [zoomKey('e0', 0, 2, 0.5, 0.5), zoomKey('e1', 1, 3, 0.5, 0.5)],
    };
    expect(evaluateQuickEditZoomKeyAtPhase(eased, 0.25).scale).toBeCloseTo(2 + 0.15625, 10);
  });

  it('interpolates border RGBA colors and switches discrete border style only at t >= 1', () => {
    const region = {
      ...createQuickEditZoomRegion({ id: 'b', at: 0, duration: 10 }),
      border: createQuickEditBorder(),
      keys: [
        {
          id: 'b0',
          at: 0,
          family: 'border' as const,
          transition: 'linear' as const,
          border: {
            area: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
            color: '#000000ff',
            width: 2,
            roundness: 0.1,
            style: 'solid' as const,
          },
        },
        {
          id: 'b1',
          at: 1,
          family: 'border' as const,
          border: {
            area: { x: 0.3, y: 0.5, width: 0.4, height: 0.4 },
            color: '#ffffffff',
            width: 10,
            roundness: 0.3,
            style: 'dashed' as const,
          },
        },
      ],
    };
    const mid = evaluateQuickEditBorderKeyAtPhase(region, 0.5);
    expect(mid.color).toBe('#808080ff');
    expect(mid.width).toBeCloseTo(6, 10);
    expect(mid.roundness).toBeCloseTo(0.2, 10);
    expect(mid.area).toEqual({
      x: expect.closeTo(0.2, 10),
      y: expect.closeTo(0.3, 10),
      width: expect.closeTo(0.3, 10),
      height: expect.closeTo(0.3, 10),
    });
    expect(mid.style).toBe('solid');
    expect(evaluateQuickEditBorderKeyAtPhase(region, 1 - 1e-9).style).toBe('solid');
    expect(evaluateQuickEditBorderKeyAtPhase(region, 1).style).toBe('dashed');
  });

  it('evaluates spotlight cross-effect blend spans and 3D short-arc roll + legacy A/B materialization', () => {
    const spotlightRegion = {
      ...createQuickEditZoomRegion({ id: 's', at: 0, duration: 10 }),
      spotlight: createQuickEditSpotlight(),
      keys: [
        {
          id: 's0',
          at: 0,
          family: 'spotlight' as const,
          transition: 'linear' as const,
          spotlight: {
            area: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 },
            effect: 'dim' as const,
            strength: 0.6,
            blur: 0,
            roundness: 0.1,
          },
        },
        {
          id: 's1',
          at: 1,
          family: 'spotlight' as const,
          spotlight: {
            area: { x: 0.5, y: 0.5, width: 0.4, height: 0.4 },
            effect: 'blur' as const,
            strength: 0,
            blur: 16,
            roundness: 0.2,
          },
        },
      ],
    };
    expect(evaluateQuickEditSpotlightKeyAtPhase(spotlightRegion, 0)?.kind).toBe('single');
    expect(evaluateQuickEditSpotlightKeyAtPhase(spotlightRegion, 0.5)).toMatchObject({
      kind: 'blend',
      t: 0.5,
    });
    expect(evaluateQuickEditSpotlightKeyAtPhase(spotlightRegion, 1)?.kind).toBe('single');

    const legacy3d = {
      ...createQuickEditZoomRegion({ id: 'd', at: 0, duration: 10 }),
      effect: '3d' as const,
      perspective: {
        ...DEFAULT_CAMERA_PERSPECTIVE,
        enabled: true,
        rotateX: 10,
        rotateY: -10,
        rotateZ: 170,
        strength: 0.4,
      },
      spatialMotion: {
        enabled: true,
        easing: 'ease-in-out' as const,
        end: {
          ...DEFAULT_CAMERA_PERSPECTIVE,
          enabled: true,
          rotateX: -10,
          rotateY: 30,
          rotateZ: -170,
          strength: 0.8,
        },
      },
    };
    let seq = 0;
    const materialized = materializeLegacySpatialMotionKeys(legacy3d, () => `m-${++seq}`);
    expect(materialized).toHaveLength(2);
    expect(materialized[0]?.transition).toBe('ease-in-out');
    expect(materialized[1]?.transition).toBeUndefined();
    const { spatialMotion: _legacyMotion, ...legacy3dBase } = legacy3d;
    const keyframed = { ...legacy3dBase, keys: materialized };
    for (const u of [0, 0.25, 0.5, 0.75, 1]) {
      const evaluated = evaluateQuickEditSpatialKeyAtPhase(keyframed, u).perspective!;
      const legacyPose = cameraSpatialMotionPose(legacy3d, u).perspective!;
      expect(evaluated.rotateX).toBeCloseTo(legacyPose.rotateX, 10);
      expect(evaluated.rotateY).toBeCloseTo(legacyPose.rotateY, 10);
      expect(evaluated.strength).toBeCloseTo(legacyPose.strength, 10);
    }
    // Short-arc roll crosses +/-180 through 180 rather than spinning through 0.
    expect(Math.abs(evaluateQuickEditSpatialKeyAtPhase(keyframed, 0.5).perspective!.rotateZ!)).toBe(
      180
    );
  });
});

describe('authoring helpers, time mapping, and unreachable key recovery', () => {
  it('inserts, moves without crossing, updates without resetting globals, and deletes cleanly', () => {
    const base = {
      ...createQuickEditZoomRegion({ id: 'z', at: 0, duration: 10 }),
      followCursor: true,
      linkTo: 'next',
    };
    const withFirst = insertQuickEditFocusKey(base, zoomKey('k0', 0.2, 2, 0.2, 0.3, 'linear'))!;
    expect(withFirst.keys).toHaveLength(1);
    expect(withFirst.keys?.[0]?.transition).toBeUndefined();
    expect(withFirst.followCursor).toBe(true);
    expect(withFirst.linkTo).toBe('next');

    // Rejects colliding gap below MIN_FOCUS_KEY_GAP.
    expect(
      insertQuickEditFocusKey(withFirst, zoomKey('k-close', 0.2 + MIN_FOCUS_KEY_GAP / 2, 2.5))
    ).toBeNull();

    const withSecond = insertQuickEditFocusKey(withFirst, zoomKey('k1', 0.8, 3, 0.8, 0.7))!;
    expect(withSecond.keys?.map((k) => k.id)).toEqual(['k0', 'k1']);

    const speed = { start: 1.5, end: 0.5 };
    const custom = updateQuickEditFocusKey(withSecond, 'k0', { speed })!;
    expect(custom.keys?.[0]?.speed).toEqual(speed);
    expect(updateQuickEditFocusKey(custom, 'k1', { speed })).toBeNull();
    expect(
      updateQuickEditFocusKey(custom, 'k0', { transition: 'hold' })?.keys?.[0]?.speed
    ).toBeUndefined();
    expect(deleteQuickEditFocusKey(custom, 'k1')?.keys?.[0]?.speed).toBeUndefined();
    // Cannot set outgoing transition on terminal key.
    expect(updateQuickEditFocusKey(withSecond, 'k1', { transition: 'hold' })).toBeNull();
    const withHold = updateQuickEditFocusKey(withSecond, 'k0', { transition: 'hold' })!;
    expect(withHold.keys?.[0]?.transition).toBe('hold');
    expect(withHold.followCursor).toBe(true);

    // Cannot cross adjacent key when moving.
    expect(moveQuickEditFocusKey(withHold, 'k0', 0.8)).toBeNull();
    expect(moveQuickEditFocusKey(withHold, 'k0', 0.85)).toBeNull();
    const moved = moveQuickEditFocusKey(withHold, 'k0', 0.4)!;
    expect(moved.keys?.[0]?.at).toBe(0.4);

    // Deleting terminal key strips dangling outgoing transition on the new terminal key.
    const afterDelete = deleteQuickEditFocusKey(moved, 'k1')!;
    expect(afterDelete.keys).toHaveLength(1);
    expect(afterDelete.keys?.[0]?.transition).toBeUndefined();

    // Deleting final key omits `keys` canonically.
    const empty = deleteQuickEditFocusKey(afterDelete, 'k0')!;
    expect(empty.keys).toBeUndefined();
    expect(empty.followCursor).toBe(true);
  });

  it('maps visible keys across Speed and Freeze, hides cut keys without deletion, and recovers on demand', () => {
    const authored = {
      ...createQuickEditZoomRegion({ id: 'z', at: 0, duration: 10 }),
      visualAnchor: anchorReviewVisualSource({ start: 0, end: 10 }),
      keys: [
        zoomKey('k0', 0.1, 1.5, 0.5, 0.5, 'linear'),
        zoomKey('k-cut', 0.3, 2.5, 0.5, 0.5, 'linear'),
        zoomKey('k2', 0.7, 3.0, 0.5, 0.5),
      ],
    };
    const segments = buildReviewTimeMap(10, [
      {
        id: 'speed',
        kind: 'speed',
        start: 0,
        end: 2,
        requestedStart: 0,
        requestedEnd: 2,
        rate: 2,
        audio: 'speed',
      },
      { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
    ]);

    // Source 1.0 (at=0.1) is in 2x speed [0,2) -> result time 0.5.
    expect(resolveQuickEditFocusKeyPresentedTime(authored, 0.1, segments)).toBeCloseTo(0.5, 6);
    // Source 3.0 (at=0.3) is inside cut [2,4) -> unreachable (null), authored key stays intact.
    expect(resolveQuickEditFocusKeyPresentedTime(authored, 0.3, segments)).toBeNull();
    // Source 7.0 (at=0.7) is after cut [2,4) + 2x speed [0,2) (1s result) -> result time 1 + (7 - 4) = 4.
    expect(resolveQuickEditFocusKeyPresentedTime(authored, 0.7, segments)).toBeCloseTo(4, 6);
    expect(authored.keys.map((k) => k.id)).toEqual(['k0', 'k-cut', 'k2']);

    const recovered = recoverUnreachableFocusKey(authored, 'k-cut', segments)!;
    expect(recovered).not.toBeNull();
    expect(
      resolveQuickEditFocusKeyPresentedTime(recovered, recovered.keys![1]!.at, segments)
    ).not.toBeNull();

    // Freeze inside a visual-anchored region keeps exact presented result time for keys in the freeze.
    const freezeSegments = buildReviewTimeMap(10, [
      {
        id: 'hold',
        kind: 'freeze',
        start: 2,
        end: 2,
        requestedStart: 2,
        requestedEnd: 2,
        duration: 4,
        frameTime: 2,
        frameDuration: 0.04,
      },
    ]);
    const frozenRegion = anchorReviewVisual(
      {
        ...createQuickEditZoomRegion({ id: 'f', at: 0, duration: 8 }),
        keys: [zoomKey('f0', 0.5, 2, 0.5, 0.5)],
      },
      freezeSegments
    );
    expect(resolveQuickEditFocusKeyPresentedTime(frozenRegion, 0.5, freezeSegments)).toBeCloseTo(
      4,
      6
    );
    expect(
      evaluateQuickEditFocusPhase(
        {
          start: 0,
          end: 8,
          phaseClock: {
            offset: 0,
            rate: 1,
            duration: 8,
            enter: authored.enter,
            exit: authored.exit,
          },
        },
        4
      )
    ).toBeCloseTo(0.5, 10);
  });

  it('inverts result time to authored phase across cuts, variable speed rates, visual anchors, and Freeze', () => {
    const segments = buildReviewTimeMap(10, [
      {
        id: 'speed-fast',
        kind: 'speed',
        start: 0,
        end: 2,
        requestedStart: 0,
        requestedEnd: 2,
        rate: 2,
        audio: 'speed',
      },
      { id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 },
      {
        id: 'speed-slow',
        kind: 'speed',
        start: 4,
        end: 6,
        requestedStart: 4,
        requestedEnd: 6,
        rate: 0.5,
        audio: 'speed',
      },
    ]);
    const visualAnchored = {
      ...createQuickEditZoomRegion({ id: 'va', at: 0, duration: 10 }),
      visualAnchor: anchorReviewVisualSource({ start: 0, end: 10 }),
    };
    const sourceAnchored = {
      ...createQuickEditZoomRegion({ id: 'sa', at: 0, duration: 10 }),
      sourceAnchor: { start: 0, end: 10 },
    };

    for (const region of [visualAnchored, sourceAnchored]) {
      for (const phase of [0, 0.05, 0.1, 0.19, 0.45, 0.55, 0.7, 0.9, 1]) {
        const presented = resolveQuickEditFocusKeyPresentedTime(region, phase, segments);
        expect(presented).not.toBeNull();
        const inverted = resolveQuickEditFocusPhaseAtResultTime(region, presented!, segments);
        expect(inverted).toBeCloseTo(phase, 5);
      }
      // Out-of-bounds result times return null.
      expect(resolveQuickEditFocusPhaseAtResultTime(region, -0.5, segments)).toBeNull();
      expect(resolveQuickEditFocusPhaseAtResultTime(region, 20, segments)).toBeNull();
      // Dormant regions return null.
      expect(
        resolveQuickEditFocusPhaseAtResultTime({ ...region, dormant: true }, 0.5, segments)
      ).toBeNull();
    }

    // Freeze inside a visual-anchored region preserves forward/inverse phase round-trip.
    const freezeSegments = buildReviewTimeMap(10, [
      {
        id: 'hold',
        kind: 'freeze',
        start: 2,
        end: 2,
        requestedStart: 2,
        requestedEnd: 2,
        duration: 4,
        frameTime: 2,
        frameDuration: 0.04,
      },
    ]);
    const frozenRegion = anchorReviewVisual(
      createQuickEditZoomRegion({ id: 'f', at: 0, duration: 8 }),
      freezeSegments
    );
    for (const phase of [0, 0.25, 0.5, 0.75, 1]) {
      const presented = resolveQuickEditFocusKeyPresentedTime(frozenRegion, phase, freezeSegments);
      expect(presented).not.toBeNull();
      expect(
        resolveQuickEditFocusPhaseAtResultTime(frozenRegion, presented!, freezeSegments)
      ).toBeCloseTo(phase, 5);
    }
  });

  it('stores the original Zoom framing at both boundaries when authoring the first key', () => {
    const region = {
      ...createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 10 }),
      transform: { scale: 2.15, centerX: 0.34, centerY: 0.67 },
    };
    let seq = 0;
    const authored = authorQuickEditFocusKeyAtPhase(region, 0.4, () => `zoom-${++seq}`)!;
    expect(authored.region.keys?.map((key) => key.at)).toEqual([0, 0.4, 1]);
    const [start, inner, end] = authored.region.keys!;
    expect(inner?.id).toBe(authored.keyId);
    for (const boundary of [start, end]) {
      expect(boundary).toMatchObject({ family: 'zoom', transform: region.transform });
    }
    const updated = updateQuickEditFocusKey(authored.region, authored.keyId, {
      transform: { scale: 3, centerX: 0.5, centerY: 0.5 },
    });
    expect(updated?.keys?.[0]).toEqual(start);
    expect(updated?.keys?.[2]).toEqual(end);
  });

  it('reserves the minimum distance to first-key boundaries without rewriting older tracks', () => {
    const region = createQuickEditZoomRegion({ id: 'zoom', at: 0, duration: 10 });
    let seq = 0;
    const nextId = () => `key-${++seq}`;
    for (const phase of [MIN_FOCUS_KEY_GAP / 2, 1 - MIN_FOCUS_KEY_GAP / 2]) {
      expect(canAuthorQuickEditFocusKeyAtPhase(region, phase)).toBe(false);
      expect(authorQuickEditFocusKeyAtPhase(region, phase, nextId)).toBeNull();
    }
    for (const phase of [MIN_FOCUS_KEY_GAP, 1 - MIN_FOCUS_KEY_GAP]) {
      expect(canAuthorQuickEditFocusKeyAtPhase(region, phase)).toBe(true);
      expect(
        authorQuickEditFocusKeyAtPhase(region, phase, nextId)?.region.keys?.map(({ at }) => at)
      ).toEqual([0, phase, 1]);
    }
    const oldKeys = { ...region, keys: [zoomKey('legacy', 0.4, 2)] };
    const authored = authorQuickEditFocusKeyAtPhase(oldKeys, 0.8, nextId);
    expect(authored?.region.keys?.map(({ at }) => at)).toEqual([0.4, 0.8]);
  });

  it.each(['spotlight', 'lens', 'border', '3d'] as const)(
    'stores the original %s pose at both boundaries and selects an interior key',
    (family) => {
      const base = createQuickEditZoomRegion({ id: family, at: 0, duration: 10 });
      const region =
        family === 'spotlight'
          ? { ...base, spotlight: { ...createQuickEditSpotlight(), roundness: 0.17 } }
          : family === 'lens'
            ? { ...base, spotlight: { ...createQuickEditSpotlight(), effect: 'magnify' as const } }
            : family === 'border'
              ? { ...base, border: { ...createQuickEditBorder(), width: 9 } }
              : {
                  ...base,
                  effect: '3d' as const,
                  perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: 17 },
                };
      for (const phase of [0, 0.6, 1]) {
        let seq = 0;
        const authored = authorQuickEditFocusKeyAtPhase(region, phase, () => `key-${++seq}`)!;
        const keys = authored.region.keys!;
        const interior = Math.max(MIN_FOCUS_KEY_GAP, Math.min(1 - MIN_FOCUS_KEY_GAP, phase));
        expect(keys.map(({ at }) => at)).toEqual([0, interior, 1]);
        expect(keys[0]).toEqual(createQuickEditFocusKeyAtPhase(region, 0, keys[0]!.id));
        expect(keys.at(-1)).toEqual(createQuickEditFocusKeyAtPhase(region, 1, keys.at(-1)!.id));
        expect(keys[1]).toMatchObject({ id: authored.keyId, at: interior, family });
      }
    }
  );

  it('authors family keys atomically including legacy 3D materialization and clones keys with unique IDs', () => {
    let seq = 0;
    const nextId = () => `k-${++seq}`;
    const legacy3d = {
      ...createQuickEditZoomRegion({ id: 'd', at: 0, duration: 10 }),
      effect: '3d' as const,
      cursorComposition: { mode: 'left' as const, amount: 0.3, smoothness: 0.45 },
      perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: 10, rotateY: 0 },
      spatialMotion: {
        enabled: true,
        easing: 'linear' as const,
        end: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, rotateX: -10, rotateY: 20 },
      },
    };
    const authored = authorQuickEditFocusKeyAtPhase(legacy3d, 0.5, nextId);
    expect(authored).not.toBeNull();
    expect(authored!.region.spatialMotion).toBeUndefined();
    expect(authored!.region.keys?.map((k) => k.at)).toEqual([0, 0.5, 1]);
    expect(new Set(authored!.region.keys?.map((k) => k.id)).size).toBe(3);
    expect(authored!.region.keys?.[1]?.id).toBe(authored!.keyId);
    expect(authored!.region.keys?.[1]?.family).toBe('3d');
    expect(authored!.region.cursorComposition).toEqual(legacy3d.cursorComposition);
    for (const key of authored!.region.keys ?? []) {
      expect(key).not.toHaveProperty('cursorComposition');
    }
    expect(
      parseQuickEditFocusKeys(
        [
          {
            ...authored!.region.keys![2],
            cursorComposition: { ...legacy3d.cursorComposition, amount: 2 },
          },
        ],
        '3d'
      )
    ).toBeNull();
    expect(
      parseQuickEditFocusKeys(
        [{ ...zoomKey('wrong-family', 0, 1.5), cursorComposition: legacy3d.cursorComposition }],
        'zoom'
      )
    ).toBeNull();

    for (const [phase, expectedPerspective] of [
      [0, legacy3d.perspective],
      [1, legacy3d.spatialMotion.end],
    ] as const) {
      expect(canAuthorQuickEditFocusKeyAtPhase(legacy3d, phase)).toBe(true);
      const edge = authorQuickEditFocusKeyAtPhase(legacy3d, phase, nextId)!;
      expect(edge.region.spatialMotion).toBeUndefined();
      const interior = phase === 0 ? MIN_FOCUS_KEY_GAP : 1 - MIN_FOCUS_KEY_GAP;
      expect(edge.region.keys?.map(({ at }) => at)).toEqual([0, interior, 1]);
      expect(edge.region.keys?.[1]).toMatchObject({ id: edge.keyId, at: interior });
      expect(edge.region.keys?.find(({ at }) => at === phase)).toMatchObject({
        perspective: expectedPerspective,
      });
    }

    // Cloned keys receive fresh unique IDs while preserving phase and payloads.
    const cloned = cloneQuickEditFocusKeys(authored!.region.keys, nextId)!;
    expect(cloned).toHaveLength(3);
    for (let i = 0; i < cloned.length; i++) {
      expect(cloned[i]!.id).not.toBe(authored!.region.keys![i]!.id);
      expect(cloned[i]!.at).toBe(authored!.region.keys![i]!.at);
    }
  });
});

it('keeps focus keys on the authored clock after cutting off the tail', () => {
  const region = {
    ...createQuickEditZoomRegion({ id: 'camera', at: 0, duration: 10 }),
    start: 0,
    end: 10,
    visualAnchor: [{ start: 0, end: 6, rate: 1, offset: 0 }],
  };
  const map = buildReviewTimeMap(6, []);
  expect(resolveQuickEditFocusKeyPresentedTime(region, 0.4, map)).toBeCloseTo(4);
  expect(resolveQuickEditFocusKeyPresentedTime(region, 0.8, map)).toBeNull();
  expect(resolveQuickEditFocusPhaseAtResultTime(region, 4, map)).toBeCloseTo(0.4);
  expect(projectReviewFocus([region], map)[0]?.phaseClock?.duration).toBe(10);
});

it('retains the captured smooth phase for camera keys and blur after removing a ramp', () => {
  const ramp = SpeedRamp.create(
    { sourceStart: 0, sourceEnd: 3, curve: 'smooth', inSeconds: 1, outSeconds: 0 },
    { mode: 'speed', rate: 2 }
  );
  const accelerated = buildReviewTimeMap(3, [
    {
      id: 'speed',
      kind: 'speed',
      start: 0,
      end: 3,
      requestedStart: 0,
      requestedEnd: 3,
      audio: 'speed',
      rate: 2,
      ramp: ramp.store(),
    },
  ]);
  const region = anchorReviewVisual(
    {
      ...createQuickEditZoomRegion({ id: 'shot', at: 0, duration: 1 }),
      enter: { type: 'none' as const, duration: 0 },
      exit: { type: 'none' as const, duration: 0 },
      keys: [
        { ...zoomKey('first', 0, 2), motionBlur: { enabled: true, strength: 0.6 } },
        zoomKey('second', 0.5, 3),
        zoomKey('last', 1, 2),
      ],
    },
    accelerated
  );
  const normal = buildReviewTimeMap(3, []);
  expect(resolveQuickEditFocusKeyPresentedTime(region, 0.5, accelerated)).toBe(0.5);
  expect(resolveQuickEditFocusKeyPresentedTime(region, 0.5, normal)).toBe(0.59375);
  expect(resolveQuickEditFocusPhaseAtResultTime(region, 0.59375, normal)).toBe(0.5);
  const projected = projectReviewFocus([region], normal);
  expect(evaluateQuickEditFocusPhase(projected[0]!, 0.59375)).toBe(0.5);
  expect(resolveQuickEditFocusKeyPresentedTime(projected[0]!, 0.5)).toBe(0.59375);
  expect(quickEditMotionBlurKeyRanges(projected)).toEqual([{ start: 0, end: 0.59375 }]);
});
