import { expect, it } from 'vitest';
import { createSourceImageFilter } from './contract';
import { compileSourceImageFilters } from './plan';
const logical = { width: 640, height: 360 };
it('makes neutral stack a true borrowed-source identity with no scratch or passes', () => {
  const plan = compileSourceImageFilters(
    { version: 1, filters: [createSourceImageFilter('color', 'neutral')] },
    logical
  );
  expect(plan).toMatchObject({ result: -1, scratchCount: 0, steps: [] });
});
it('orders filters, holds each original and never aliases a sampled target', () => {
  const stack = {
    version: 1,
    filters: Array.from({ length: 16 }, (_, i) =>
      createSourceImageFilter(i % 2 ? 'bloom' : 'blur', String(i))
    ),
  };
  const before = structuredClone(stack),
    plan = compileSourceImageFilters(stack, logical);
  expect(plan.scratchCount).toBeLessThanOrEqual(3);
  expect(plan.steps.length).toBeGreaterThan(64);
  for (const step of plan.steps) {
    expect(step.output).not.toBe(step.input);
    expect(step.output).not.toBe(step.base);
    expect(Object.isFrozen(step)).toBe(true);
  }
  expect(stack).toEqual(before);
  stack.filters[0]!.intensity = 0;
  expect(plan.steps.length).toBeGreaterThan(64);
});
it('uses upstream four-pass Kawase offsets in source logical pixels and blends intensity only once', () => {
  const blur = { ...createSourceImageFilter('blur', 'blur'), intensity: 0.25 };
  const plan = compileSourceImageFilters({ version: 1, filters: [blur] }, logical);
  expect(plan.steps.map((step) => step.kind)).toEqual([
    'kawase',
    'kawase',
    'kawase',
    'kawase',
    'mix',
  ]);
  expect(plan.steps.slice(0, 4).map((step) => step.values[0])).toEqual([8.5, 6.5, 4.5, 2.5]);
  expect(plan.steps.at(-1)?.values).toEqual([0.25]);
});

it('fuses the fourth Kawase pass with Bloom only for the GPU plan', () => {
  const bloom = createSourceImageFilter('bloom', 'bloom');
  if (bloom.kind !== 'bloom') throw new Error('Expected Bloom.');
  bloom.parameters.radius = 8;
  bloom.intensity = 0.25;
  const stack = { version: 1, filters: [bloom] };
  const reference = compileSourceImageFilters(stack, logical);
  const gpu = compileSourceImageFilters(stack, logical, 0, { fuseBloom: true });

  expect(reference.steps.map((step) => step.kind)).toEqual([
    'threshold',
    'kawase',
    'kawase',
    'kawase',
    'kawase',
    'bloom',
  ]);
  expect(gpu.steps).toHaveLength(5);
  expect(gpu.steps.slice(0, 4)).toEqual(reference.steps.slice(0, 4));
  const fused = gpu.steps.at(-1);
  expect(fused).toMatchObject({
    kind: 'kawase-bloom',
    input: reference.steps[3]?.output,
    base: -1,
    values: [2.5, bloom.parameters.gain, 0.25],
  });
  expect(fused?.input).not.toBe(-1);
  expect(fused?.output).not.toBe(fused?.input);
  expect(fused?.output).not.toBe(fused?.base);
  expect(gpu.result).toBe(fused?.output);
  expect(gpu.scratchCount).toBeLessThanOrEqual(reference.scratchCount);

  bloom.parameters.radius = 0;
  expect(compileSourceImageFilters(stack, logical, 0, { fuseBloom: true })).toEqual(
    compileSourceImageFilters(stack, logical)
  );
  for (const kind of ['blur', 'sharpen'] as const) {
    const other = { version: 1, filters: [createSourceImageFilter(kind, kind)] };
    expect(compileSourceImageFilters(other, logical, 0, { fuseBloom: true })).toEqual(
      compileSourceImageFilters(other, logical)
    );
  }
});

it('keeps GPU Bloom and neighboring filters within the existing scratch budget', () => {
  const kinds = ['bloom', 'blur', 'sharpen'] as const;
  for (const first of kinds) {
    for (const last of kinds) {
      const stack = {
        version: 1,
        filters: [
          createSourceImageFilter(first, 'first'),
          createSourceImageFilter('bloom', 'middle'),
          createSourceImageFilter(last, 'last'),
        ],
      };
      const reference = compileSourceImageFilters(stack, logical);
      const gpu = compileSourceImageFilters(stack, logical, 0, { fuseBloom: true });
      expect(gpu.scratchCount).toBeLessThanOrEqual(reference.scratchCount);
      for (const step of gpu.steps) {
        expect(step.output).not.toBe(step.input);
        expect(step.output).not.toBe(step.base);
        if (step.kind === 'kawase-bloom') expect(step.input).not.toBe(-1);
      }
    }
  }
});
it.each([
  { width: 0, height: 1 },
  { width: Infinity, height: 1 },
  { width: 1, height: NaN },
])('refuses invalid logical coordinates %j', (size) => {
  expect(() => compileSourceImageFilters({ version: 1, filters: [] }, size)).toThrow();
});

it('snapshots all seed and project tick bits without using the source timestamp or a retained counter', () => {
  const grain = createSourceImageFilter('grain', 'grain');
  if (grain.kind !== 'grain') throw new Error('Expected grain');
  grain.parameters.seed = 4294967295;
  const value = { version: 1, filters: [grain] },
    time = 123456.75;
  const first = compileSourceImageFilters(value, logical, time);
  compileSourceImageFilters(value, logical, 99);
  expect(compileSourceImageFilters(value, logical, time)).toEqual(first);
  const step = first.steps[0]!,
    tick = Math.floor(time * 30) >>> 0;
  expect(step.values).toEqual([0.1, 65535, 65535, tick & 65535, tick >>> 16, 1]);
  expect(Object.isFrozen(step.values)).toBe(true);
  grain.parameters.seed = 0;
  expect(step.values.slice(1, 3)).toEqual([65535, 65535]);
});

it('uses the same grain phase for rational and microsecond-encoded frame times', () => {
  const stack = { version: 1, filters: [createSourceImageFilter('grain', 'grain')] };
  for (const fps of [30, 60]) {
    for (let frame = 1; frame <= fps * 10; frame++) {
      const time = frame / fps;
      const encodedTime = Math.round(time * 1e6) / 1e6;
      const exact = compileSourceImageFilters(stack, logical, time);
      expect(compileSourceImageFilters(stack, logical, encodedTime), String(time)).toEqual(exact);
      const tick = Math.floor((frame * 30) / fps);
      expect(exact.steps[0]?.values.slice(3, 5)).toEqual([tick & 65535, tick >>> 16]);
    }
  }
  const before = compileSourceImageFilters(stack, logical, 106 / 30 - 1e-6);
  const after = compileSourceImageFilters(stack, logical, 106 / 30 + 1e-6);
  expect(before.steps[0]?.values.slice(3, 5)).toEqual([105, 0]);
  expect(after.steps[0]?.values.slice(3, 5)).toEqual([106, 0]);
});

it.each([NaN, Infinity, Number.MAX_VALUE])(
  'refuses nonrepresentable project time %s before rendering',
  (time) => {
    expect(() =>
      compileSourceImageFilters(
        { version: 1, filters: [createSourceImageFilter('grain', 'grain')] },
        logical,
        time
      )
    ).toThrow();
  }
);
