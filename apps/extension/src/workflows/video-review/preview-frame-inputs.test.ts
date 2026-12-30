import { expect, it } from 'vitest';
import { createQuickEditZoomRegion } from '../../features/video/review/advanced/zoom';
import {
  createQuickEditBorder,
  createQuickEditSpotlight,
} from '../../features/video/project/scene/focus-appearance';
import { REVIEW_CLICK_DEFAULT } from '../../features/video/review/advanced/click-animation';
import { createQuickEditWebcam } from '../../features/video/review/advanced/webcam';
import { buildReviewCameraTimeMap, buildReviewTimeMap } from '../../features/video/review/timeline';
import { projectReviewWebcam } from '../../features/video/review/timeline-placement';
import {
  planReviewPreviewFrameInputs,
  planReviewPreviewConfiguration,
  planReviewFixedRangeUse,
  planReviewSceneResourceUses,
} from './preview-frame-inputs';

import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { createSourceImageFilter } from '../../features/image-filters/contract';
import {
  createGlTransitionSelection,
  resolveGlTransition,
} from '../../features/video/project/transition/gl-catalog';
import {
  createQuickEditSourceStyle,
  projectQuickEditSourceStyles,
} from '../../features/video/review/advanced/source-style';
import { anchorReviewVisualSource } from '../../features/video/review/visual-anchor';
import type { PreviewScene } from './preview-scene';
import type { ReviewCutTransitionPlan } from '../../features/video/review/cuts';

const planReviewGpuProgramUses = (...args: Parameters<typeof planReviewSceneResourceUses>) =>
  planReviewSceneResourceUses(...args).gpuPrograms;

const size = { width: 1280, height: 720 };

it.each([true, false])(
  'declares camera samples for a recording hold with shiftCamera=%s',
  (shiftCamera) => {
    const webcam = createQuickEditWebcam('camera', size, size);
    webcam.offsetSeconds = 0.75;
    const segments = buildReviewCameraTimeMap(20, [
      {
        kind: 'freeze',
        id: 'hold',
        start: 5,
        end: 5,
        requestedStart: 5,
        requestedEnd: 5,
        frameTime: 5,
        frameDuration: 1 / 30,
        duration: 1.5,
        shiftCamera,
      },
    ]);
    const settings = projectReviewWebcam(webcam, segments)!;
    const first = planReviewPreviewFrameInputs(5, 5.2, { settings, duration: 20 }, null);
    const later = planReviewPreviewFrameInputs(5, 5.7, { settings, duration: 20 }, null);

    expect([first.sourceTime, later.sourceTime]).toEqual([5, 5]);
    expect([first.resultTime, later.resultTime]).toEqual([5.2, 5.7]);
    expect(first.camera).toMatchObject({
      kind: 'sample',
      assetId: 'camera',
      sample: { time: shiftCamera ? 4.25 : 4.45 },
    });
    expect(later.camera).toMatchObject({
      kind: 'sample',
      assetId: 'camera',
      sample: { time: shiftCamera ? 4.25 : 4.95 },
    });
  }
);

it('distinguishes unresolved camera metadata from an authored hidden phase', () => {
  const settings = createQuickEditWebcam('camera', size, size);
  settings.hiddenRanges = [{ id: 'hidden', start: 0, end: 2 }];
  expect(
    planReviewPreviewFrameInputs(1, 1, { settings, duration: undefined }, null).camera
  ).toEqual({ kind: 'metadata', assetId: 'camera' });
  expect(planReviewPreviewFrameInputs(1, 1, { settings, duration: 20 }, null).camera).toBeNull();
  expect(planReviewPreviewFrameInputs(3, 3, { settings, duration: 20 }, null).camera).toMatchObject(
    { kind: 'sample', assetId: 'camera', sample: { time: 3 } }
  );
});

it('declares configuration from a reusable source separately from program and media preparation', () => {
  const boundaries = [
    { kind: 'gl', time: 2.1 },
    { kind: 'speed-exit', time: 2.2 },
    { kind: 'effect-entry', time: 2.3 },
    { kind: 'cut', time: 2.4 },
  ] as const;
  expect(planReviewPreviewConfiguration(boundaries, {}, 2, 30, 1, () => false)).toEqual({
    key: boundaries[2],
    firstUse: 2.3,
    resultTime: 2.3 + 0.5 / 30,
  });
  expect(
    planReviewPreviewConfiguration(boundaries, {}, 2, 30, 1, (key) => key === boundaries[2])
  ).toMatchObject({ key: boundaries[3], firstUse: 2.4 });
});

function filterStyle(start: number, end: number, type?: 'dissolve' | 'fade-black') {
  return createQuickEditSourceStyle({
    id: 'filter-style',
    placement: { start, end, visualAnchor: anchorReviewVisualSource({ start, end }) },
    inherit: { background: true, windowHeader: true },
    appearance: {
      sourceFilters: { version: 1, filters: [createSourceImageFilter('bloom', 'bloom')] },
    },
    ...(type ? { enter: { type, duration: 1 } } : {}),
  })!;
}
const sourceScene = (style = filterStyle(2, 4)): PreviewScene => ({
  source: size,
  background: { enabled: false },
  sourceStyles: projectQuickEditSourceStyles([style], buildReviewTimeMap(10, [])),
  zoomRegions: [],
  comments: [],
  keys: [],
  clicks: [],
});

it.each([
  ['dissolve', 2],
  ['fade-black', 2.5],
] as const)(
  'declares the first required source-filter program at the actual %s style phase',
  (type, firstUse) => {
    const uses = planReviewGpuProgramUses(sourceScene(filterStyle(2, 4, type)), []);
    expect(uses).toEqual([
      { kind: 'source-filter', key: expect.any(Object), includeBloom: true, firstUse },
    ]);
  }
);

it('warms a montage filter at the incoming join and ignores disabled stacks', () => {
  const scene: PreviewScene = { ...sourceScene(), sourceStyles: [] };
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  const clip = track.clips[0]!;
  const bloom = createSourceImageFilter('bloom', 'bloom');
  const sourceFilters = { version: 1 as const, filters: [bloom] };
  const uses = planReviewGpuProgramUses(scene, [], {
    ...sequence,
    tracks: [
      {
        ...track,
        appearance: {
          ...track.appearance,
          sourceFilters: { ...sourceFilters, filters: [{ ...bloom, enabled: false }] },
        },
        clips: [
          { ...clip, sourceEnd: 4 },
          { ...clip, id: 'b', start: 4, sourceStart: 4, appearance: { sourceFilters } },
        ],
        joins: [
          { leftId: clip.id, rightId: 'b', settings: { type: 'dissolve', before: 1, after: 1 } },
        ],
      },
    ],
  });
  expect(uses).toEqual([
    {
      kind: 'source-filter',
      key: expect.any(Object),
      includeBloom: true,
      firstUse: 3,
      playbackPlane: true,
    },
  ]);
});

it('uses the earlier fixed cut endpoint rather than the local style start, including video scope', () => {
  const scene = sourceScene(filterStyle(5, 7));
  const join = {
    id: 'join',
    type: 'dissolve',
    seam: 5,
    before: 1,
    after: 0.5,
    left: { start: 0, end: 5 },
    right: { start: 7, end: 10 },
  } satisfies ReviewCutTransitionPlan;
  for (const plan of [join, { ...join, scope: 'video' as const }]) {
    const uses = planReviewGpuProgramUses(scene, [plan]);
    expect(uses).toEqual([
      { kind: 'source-filter', key: expect.any(Object), includeBloom: true, firstUse: 4 },
    ]);
  }
});

it('declares a new first use on returning to the base appearance after a custom neutral style', () => {
  const clean = createQuickEditSourceStyle({
    id: 'off',
    placement: { start: 1, end: 4, visualAnchor: anchorReviewVisualSource({ start: 1, end: 4 }) },
    inherit: { background: true, windowHeader: true },
    appearance: {
      sourceFilters: { version: 1, filters: [createSourceImageFilter('color', 'neutral')] },
    },
  })!;
  const scene = {
    ...sourceScene(clean),
    sourceFilters: { version: 1 as const, filters: [createSourceImageFilter('sepia', 'sepia')] },
  };
  const uses = planReviewGpuProgramUses(scene, []);
  expect(
    uses
      .filter((use) => use.kind === 'source-filter')
      .map(({ firstUse, includeBloom }) => ({ firstUse, includeBloom }))
  ).toEqual([
    { firstUse: 0, includeBloom: false },
    { firstUse: 4, includeBloom: false },
  ]);
  expect(uses[0]!.key).toBe(uses[1]!.key);
});

it('declares the actual source-style GL program after an overlapping physical cut releases precedence', () => {
  const styleSelection = createGlTransitionSelection('BowTie')!;
  const style = createQuickEditSourceStyle({
    id: 'style-gl',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    inherit: { background: true, windowHeader: true, sourceFilters: true },
    enter: { type: 'gl', duration: 1, easing: 'LINEAR', selection: styleSelection },
    exit: { type: 'gl', duration: 1, easing: 'LINEAR', selection: styleSelection },
  })!;
  const cutSelection = createGlTransitionSelection('DefocusBlur')!;
  const cut = {
    id: 'cut',
    type: 'gl',
    easing: 'LINEAR',
    selection: cutSelection,
    seam: 2.3,
    before: 0.5,
    after: 0.3,
    left: { start: 0, end: 2.3 },
    right: { start: 4, end: 10 },
  } satisfies ReviewCutTransitionPlan;
  const uses = planReviewGpuProgramUses(sourceScene(style), [cut]);
  expect(uses).toEqual([
    {
      kind: 'transition',
      key: resolveGlTransition(cutSelection),
      selection: cutSelection,
      firstUse: expect.closeTo(1.8, 10),
    },
    {
      kind: 'transition',
      key: resolveGlTransition(styleSelection),
      selection: styleSelection,
      firstUse: expect.closeTo(2.6, 10),
    },
  ]);
});

it('declares repeated physical GL programs with canonical device identity and actual nonoverlapping first use', () => {
  const a = createGlTransitionSelection('BowTie')!;
  const b = createGlTransitionSelection('BowTie')!;
  const c = createGlTransitionSelection('DefocusBlur')!;
  const first = {
    id: 'a',
    type: 'gl',
    easing: 'LINEAR',
    selection: a,
    seam: 2,
    before: 0.5,
    after: 0.5,
    left: { start: 0, end: 2 },
    right: { start: 3, end: 10 },
  } satisfies ReviewCutTransitionPlan;
  const overlap = { ...first, id: 'b', selection: c, seam: 2.4 };
  const later = { ...first, id: 'c', selection: b, seam: 6 };
  const clean: PreviewScene = { ...sourceScene(), sourceStyles: [] };
  const uses = planReviewGpuProgramUses(clean, [first, overlap, later]);
  expect(uses.map(({ key, firstUse }) => ({ key, firstUse }))).toEqual([
    { key: resolveGlTransition(a), firstUse: 1.5 },
    { key: resolveGlTransition(c), firstUse: 2.5 },
    { key: resolveGlTransition(b), firstUse: 5.5 },
  ]);
  expect(uses[0]!.key).toBe(uses[2]!.key);
});

it('declares decoration when the fixed incoming scene is first visible, not at its local start', () => {
  const scene = sourceScene(filterStyle(5, 7));
  const join = {
    id: 'join',
    type: 'dissolve',
    seam: 5,
    before: 1,
    after: 0.5,
    left: { start: 0, end: 5 },
    right: { start: 7, end: 10 },
  } satisfies ReviewCutTransitionPlan;
  const plan = planReviewSceneResourceUses(scene, [join]);
  expect(plan.styleMaterials).toEqual([{ sliceIndex: 0, firstUse: 4 }]);
  expect(plan.gpuPrograms).toEqual(planReviewGpuProgramUses(scene, [join]));
  expect(planReviewSceneResourceUses(scene, [{ ...join, scope: 'video' }]).styleMaterials).toEqual([
    { sliceIndex: 0, firstUse: 5 },
  ]);
});

it('declares the material at the fade midpoint rather than the start even without a source filter', () => {
  const style = createQuickEditSourceStyle({
    id: 'decoration-only',
    placement: { start: 2, end: 4, visualAnchor: anchorReviewVisualSource({ start: 2, end: 4 }) },
    inherit: { sourceFilters: true, windowHeader: true },
    appearance: { background: { enabled: false } },
    enter: { type: 'fade-black', duration: 1 },
  })!;
  const plan = planReviewSceneResourceUses(sourceScene(style), []);
  expect(plan.gpuPrograms).toEqual([]);
  expect(plan.styleMaterials).toEqual([{ sliceIndex: 0, firstUse: 2.5 }]);
});

it('declares immutable raster program uses at authored result intervals with canonical identities', () => {
  const region = (id: string, at: number) => createQuickEditZoomRegion({ id, at, duration: 1 });
  const border = createQuickEditBorder();
  const authored = {
    ...sourceScene(),
    sourceStyles: [],
    zoomRegions: [
      { ...region('border', 2), border },
      { ...region('dots', 2.5), border: { ...border, style: 'dotted' as const } },
      {
        ...region('lens', 3),
        spotlight: { ...createQuickEditSpotlight(), effect: 'magnify' as const },
      },
      { ...region('border-again', 5), border },
      { ...region('disabled', 7), border, dormant: true },
    ],
    clicks: [
      {
        settings: { ...REVIEW_CLICK_DEFAULT, effect: 'magnify' as const, magnification: 1.6 },
        point: { x: 0.5, y: 0.5 },
        anchor: 4.2,
        start: 4,
        end: 4.8,
      },
    ],
  };
  const programs = planReviewSceneResourceUses(authored, []).gpuPrograms;
  expect(
    programs.map(({ firstUse, ...program }) => [
      firstUse,
      program.kind,
      'variant' in program ? program.variant : null,
    ])
  ).toEqual([
    [2, 'raster-pipeline', 'border'],
    [3, 'raster-pipeline', 'masked-raster-effects'],
    [4, 'raster-pipeline', 'raster-effects'],
    [5, 'raster-pipeline', 'border'],
  ]);
  expect(programs[0]!.key).toBe(programs[3]!.key);
  expect(programs[0]!.key).not.toBe(programs[1]!.key);
});

it('declares the camera program only for the exact unmirrored accepted sample', () => {
  const settings = createQuickEditWebcam('camera', size, size);
  const sample = planReviewPreviewFrameInputs(4, 5, { settings, duration: 20 }, null).camera;
  expect(sample).toMatchObject({
    kind: 'sample',
    program: {
      kind: 'raster-pipeline',
      variant: 'masked-video',
      firstUse: 5,
      key: expect.any(Object),
    },
  });
  expect(
    planReviewPreviewFrameInputs(
      4,
      5,
      { settings: { ...settings, mirrored: true }, duration: 20 },
      null
    ).camera
  ).not.toHaveProperty('program');
  expect(
    planReviewPreviewFrameInputs(4, 5, { settings, duration: undefined }, null).camera
  ).not.toHaveProperty('program');
});

it('declares the fixed-quality optional composition range with its authored first use', () => {
  const selection = createGlTransitionSelection('Accordion')!;
  const transition = {
    id: 'join',
    type: 'gl',
    selection,
    easing: 'LINEAR',
    seam: 5,
    before: 0.5,
    after: 0.5,
    left: { start: 0, end: 5 },
    right: { start: 7, end: 10 },
  } satisfies ReviewCutTransitionPlan;
  const scene = sourceScene(filterStyle(2, 4));
  const args = {
    scene,
    cuts: [transition],
    rasterPreset: '1080p' as const,
    pausedResultTime: 2,
    interactiveCamera: false,
  };
  expect(planReviewFixedRangeUse(args)).toEqual({ transition, firstUse: 4.5 });
  expect(planReviewFixedRangeUse({ ...args, rasterPreset: 'current' })).toBeUndefined();
  expect(planReviewFixedRangeUse({ ...args, pausedResultTime: 0 })).toBeUndefined();
  expect(planReviewFixedRangeUse({ ...args, pausedResultTime: 5.5 })).toBeUndefined();
  expect(planReviewFixedRangeUse({ ...args, interactiveCamera: true })).toBeUndefined();
});
