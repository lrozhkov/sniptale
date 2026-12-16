import { expect, it } from 'vitest';
import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
} from '../../features/video/composition/canvas/gpu-preview-types';
import type { QuickEditHomography } from '../../features/video/composition/motion/spatial-geometry';
import { prepareReviewMotionMaterial } from './prepared-motion-material';

const size = { width: 1920, height: 1080 };
const dimensions = { canonical: size, backing: size };
const full = { x: 0, y: 0, ...size };
const identity: QuickEditHomography = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const material: GpuPreviewGroup = { kind: 'group', logical: size, output: size, layers: [] };
const settings = {
  enabled: true,
  mode: 'area' as const,
  x: 0.4,
  y: 0.5,
  width: 0.2,
  softness: 0.3,
  strength: 0.5,
};

function exposures(step = 0.2, focusStep = 0.001): GpuPreviewLayer[] {
  return [1, 2, 3, 2, 1].map((weight, i) => ({
    rect: full,
    opacity: weight / 9,
    blend: 'add',
    inverse: [1, 0, (i - 2) * 4, 0, 1, 0, 0, 0, 1],
    depth: {
      window: full,
      frame: {
        rotation: [0, 0, 0, 1],
        perspective: 0.7,
        windowMotion: 0.5,
        lockBackground: true,
        focus: [{ settings, weight: 0.5 + (i - 2) * focusStep }],
      },
    },
    source: {
      kind: 'group',
      logical: size,
      output: size,
      layers: [{ source: material, inverse: identity, rect: { ...full, x: (i - 2) * step } }],
    },
  }));
}

it('shades one local plane and preserves all five exposure poses and weights', () => {
  const phases = exposures();
  const projected = prepareReviewMotionMaterial(phases, dimensions);
  expect(new Set(projected.map((layer) => layer.source)).size).toBe(1);
  expect(projected.map((layer) => [layer.inverse, layer.opacity, layer.blend])).toEqual(
    phases.map((layer) => [layer.inverse, layer.opacity, layer.blend])
  );
  expect(projected[0]!.source).toMatchObject({
    logical: size,
    output: size,
    layers: [{ source: phases[2]!.source, depth: phases[2]!.depth, inverse: identity }],
  });
  expect(projected.every((layer) => !layer.depth)).toBe(true);
});

it('retains each optical projection when a selected paused surface samples the canonical raster', () => {
  const phases = exposures(0);
  const selected = { canonical: size, backing: { width: 1754, height: 987 } };
  const projected = prepareReviewMotionMaterial(phases, selected);
  expect(new Set(projected.map((phase) => phase.source)).size).toBe(1);
  expect(projected[0]!.source).toBe(phases[2]!.source);
  expect(projected.map((phase) => [phase.inverse, phase.opacity, phase.depth])).toEqual(
    phases.map((phase) => [phase.inverse, phase.opacity, phase.depth])
  );
  const moving = exposures(0.2);
  const sampled = prepareReviewMotionMaterial(moving, selected);
  expect(new Set(sampled.map((phase) => phase.source)).size).toBe(1);
  expect(sampled.map((phase) => phase.depth)).toEqual(moving.map((phase) => phase.depth));
  const shifted = exposures(0.6);
  const magnified = exposures(0.4);
  magnified[0] = { ...magnified[0]!, inverse: [0.5, 0, 0, 0, 0.5, 0, 0, 0, 1] };
  for (const candidate of [shifted, magnified])
    expect(prepareReviewMotionMaterial(candidate, selected)).toBe(candidate);
  const changed = phases[0]!;
  if (!('kind' in changed.source) || changed.source.kind !== 'group')
    throw new Error('Expected local window');
  changed.source = { ...changed.source, output: selected.backing };
  expect(prepareReviewMotionMaterial(phases, selected)).toBe(phases);
});

it('keeps individual shading when source placement, focus radius or projection exceeds the pixel budget', () => {
  const placed = exposures(0.8),
    changingFocus = exposures(0.2, 0.05),
    far = exposures();
  far[1] = { ...far[1]!, inverse: [3, 0, 0, 0, 3, 0, 0, 0, 1] };
  const horizon = exposures();
  horizon[1] = { ...horizon[1]!, inverse: [1, 0, 0, 0, 1, 0, 0.002, 0, 1] };
  for (const candidate of [placed, changingFocus, far, horizon])
    expect(prepareReviewMotionMaterial(candidate, dimensions)).toBe(candidate);
});

it('shares an identical fractional window from a decorated Gallery project', () => {
  const phases = exposures();
  const window = { x: 14.222222222222285, y: 8, width: 1891.5555555555554, height: 1166 };
  for (const phase of phases) phase.depth = { ...phase.depth!, window };
  expect(
    new Set(prepareReviewMotionMaterial(phases, dimensions).map((layer) => layer.source)).size
  ).toBe(1);
  const changed = phases[0]!;
  changed.depth = { ...changed.depth!, window: { ...window, x: window.x + 2 } };
  expect(prepareReviewMotionMaterial(phases, dimensions)).toBe(phases);
});

it('samples the shared window directly while the area focus fits within its base texel', () => {
  for (const [weight, filtered] of [
    [0.08, false],
    [0.09, true],
  ] as const) {
    const phases = exposures(0.2, 0);
    for (const phase of phases) {
      const { frame, window } = phase.depth!;
      phase.depth = { window, frame: { ...frame, focus: [{ settings, weight }] } };
    }
    const projected = prepareReviewMotionMaterial(phases, dimensions);
    expect(new Set(projected.map((phase) => phase.source)).size).toBe(1);
    expect(projected[0]!.source === phases[2]!.source).toBe(!filtered);
    expect(projected.map((phase) => phase.inverse)).toEqual(phases.map((phase) => phase.inverse));
  }
});

it('preserves independent exposure material for a changing source, a different focus or a non-optical phase', () => {
  const changed = exposures(),
    depth = exposures(),
    absent = exposures();
  const other: GpuPreviewGroup = { ...material };
  changed[0] = {
    ...changed[0]!,
    source: { ...material, layers: [{ source: other, rect: full, inverse: identity }] },
  };
  const phase = depth[0]!.depth!;
  depth[0] = {
    ...depth[0]!,
    depth: {
      ...phase,
      frame: { ...phase.frame, focus: [{ settings: { ...settings, mode: 'depth' }, weight: 0.5 }] },
    },
  };
  const { depth: _depth, ...sharp } = absent[0]!;
  absent[0] = sharp;
  for (const candidate of [changed, depth, absent])
    expect(prepareReviewMotionMaterial(candidate, dimensions)).toBe(candidate);
});

it('reuses one identical sharp plane for clamped phases without changing their projections', () => {
  const phases = exposures(0);
  const selected = { canonical: size, backing: { width: 1754, height: 987 } };
  for (const [index, phase] of phases.entries()) {
    const source = phase.source;
    if (!('kind' in source) || source.kind !== 'group') throw new Error('Expected local window');
    if (index < 3) {
      const { depth: _depth, ...sharp } = phase;
      phases[index] = sharp;
    } else {
      phases[index] = { ...phase, source: { ...source, output: selected.backing } };
    }
  }

  const prepared = prepareReviewMotionMaterial(phases, selected);
  expect(prepared[0]!.source).toBe(phases[0]!.source);
  expect(prepared[1]!.source).toBe(prepared[0]!.source);
  expect(prepared[2]!.source).toBe(prepared[0]!.source);
  expect(prepared[3]!.source).not.toBe(prepared[0]!.source);
  expect(prepared.map(({ source: _source, ...projection }) => projection)).toEqual(
    phases.map(({ source: _source, ...projection }) => projection)
  );
});

it('shares the small area-focus material at the edge of a mixed camera exposure', () => {
  const phases = exposures(0.2, 0);
  const selected = { canonical: size, backing: { width: 1754, height: 987 } };
  const sharpWindow = phases[0]!.source;
  for (const [index, phase] of phases.entries()) {
    const { depth, source, ...projection } = phase;
    if (index < 3) {
      phases[index] = { ...projection, source: sharpWindow };
      continue;
    }
    if (!depth || !('kind' in source) || source.kind !== 'group')
      throw new Error('Expected local focus material');
    phases[index] = {
      ...projection,
      inverse: [1.001, 0, projection.inverse[2], 0, 1.001, projection.inverse[5], 0, 0, 1],
      source: { ...source, output: selected.backing },
      depth: { ...depth, frame: { ...depth.frame, focus: [{ settings, weight: 0.02 }] } },
    };
  }

  const prepared = prepareReviewMotionMaterial(phases, selected);
  expect(new Set(prepared.map((phase) => phase.source)).size).toBe(2);
  expect(prepared.slice(0, 3).map((phase) => phase.source)).toEqual(Array(3).fill(sharpWindow));
  expect(prepared[3]!.source).toBe(prepared[4]!.source);
  expect(prepared.map(({ source: _source, ...projection }) => projection)).toEqual(
    phases.map(({ source: _source, ...projection }) => projection)
  );

  const strong = [...phases];
  const focus = phases[3]!.depth!;
  strong[3] = {
    ...phases[3]!,
    depth: { ...focus, frame: { ...focus.frame, focus: [{ settings, weight: 0.5 }] } },
  };
  expect(prepareReviewMotionMaterial(strong, selected)).toBe(strong);
  const magnified = [...phases];
  magnified[3] = { ...phases[3]!, inverse: [4, 0, 0, 0, 4, 0, 0, 0, 1] };
  expect(prepareReviewMotionMaterial(magnified, selected)).toBe(magnified);

  const subtexel = [...phases];
  subtexel[3] = { ...phases[3]!, inverse: [1.00001, 0, 0, 0, 1.00001, 0, 0, 0, 1] };
  const sampled = prepareReviewMotionMaterial(subtexel, selected);
  expect(sampled[3]).toMatchObject({
    inverse: subtexel[3].inverse,
    opacity: subtexel[3].opacity,
    blend: 'add',
  });
  expect(sampled[3]).not.toHaveProperty('depth');
  expect(sampled[4]!.depth).toBe(subtexel[4]!.depth);
});

it('shares only the underlying preview plane when the area focus moves across five exposures', () => {
  const backing = { width: 839, height: 472 };
  const phases = exposures(0.2, 0.06);
  for (const [index, layer] of phases.entries()) {
    if (!('kind' in layer.source) || layer.source.kind !== 'group') throw Error('Expected plane');
    layer.source = { ...layer.source, output: backing };
    const focus = layer.depth!.frame.focus[0]!;
    focus.settings = { ...settings, x: 0.3 + index * 0.02, width: 0.12 + index * 0.01 };
  }
  const preview = { ...dimensions, backing };
  const projected = prepareReviewMotionMaterial(phases, preview);
  expect(projected).toEqual(phases.map((phase) => ({ ...phase, source: phases[2]!.source })));
  expect(new Set(phases.map((phase) => phase.source)).size).toBe(5);

  const last = phases[4]!;
  for (const incompatible of [
    { ...last, inverse: [0.1, 0, 0, 0, 0.1, 0, 0, 0, 1] as QuickEditHomography },
    { ...last, source: material },
    { ...last, depth: { ...last.depth!, window: { ...full, x: 4 } } },
  ]) {
    const changed = [...phases.slice(0, 4), incompatible];
    expect(prepareReviewMotionMaterial(changed, preview)).toBe(changed);
  }
});
