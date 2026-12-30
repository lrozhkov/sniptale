// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import { createReviewPrivacy, splitReviewRectangle } from '../../review/annotation-effects/shape';
import { buildReviewTimeMap } from '../../review/timeline';
import { reviewGraphicsAt } from './annotation-graphics';
import { privacyRegionsAt, protectRecording } from './privacy';
import type { RenderResources } from '../canvas/render-resources';

it('samples the anchored privacy interval exactly once, including the last active instant', () => {
  const shape = createReviewPrivacy(2, 3, 0, 'blur');
  shape.visualAnchor = [{ start: 2, end: 3, rate: 1, offset: 0 }];
  const lane = { enabled: true, instances: [], shapeClips: [shape] };
  const map = buildReviewTimeMap(5, [
    { kind: 'cut', id: 'leading', start: 0, end: 1, requestedStart: 0, requestedEnd: 1 },
  ]);
  expect([0.999, 1, 1.999, 2].map((t) => privacyRegionsAt(lane, t, map).length)).toEqual([
    0, 1, 1, 0,
  ]);
  expect(reviewGraphicsAt(lane, 1, map)).toEqual([]);
  expect(privacyRegionsAt({ ...lane, enabled: false }, 1, map)).toEqual([]);
  shape.enabled = false;
  expect(privacyRegionsAt(lane, 1, map)).toEqual([]);
});

function surfaces(lost?: string) {
  const events: unknown[][] = [];
  const resources: RenderResources = {
    bytes: vi.fn(),
    canvas(role, size) {
      const context = {
        filter: 'none',
        isContextLost: () => role === lost,
        save() {},
        restore() {},
        clearRect() {},
        beginPath() {},
        clip() {},
        rotate() {},
        translate() {},
        rect(...args: number[]) {
          events.push([role, 'rect', ...args]);
        },
        fill() {
          events.push([role, 'cover']);
        },
        drawImage(image: { role: string }, ...args: number[]) {
          events.push([role, 'draw', image.role, this.filter, ...args]);
        },
      };
      const canvas = { role, ...size, getContext: () => context };
      return {
        canvas: canvas as unknown as HTMLCanvasElement,
        context: context as unknown as CanvasRenderingContext2D,
        release() {
          events.push([role, 'release']);
        },
      };
    },
  };
  return { resources, events };
}

it('samples from the covered crop, largest blur last, and restores opaque edges', () => {
  const { resources, events } = surfaces();
  const blur = createReviewPrivacy(0, 1, 0, 'blur');
  const cover = createReviewPrivacy(0, 1, 1, 'cover');
  const small = createReviewPrivacy(0, 1, 2, 'blur');
  small.privacy!.blurRadius = 4;
  const regions = privacyRegionsAt(
    { enabled: true, instances: [], shapeClips: [blur, cover, small] },
    0
  );
  const surface = protectRecording(
    { draw: vi.fn() },
    { width: 100, height: 100 },
    regions,
    resources,
    { x: 0.3, y: 0.4, width: 0.4, height: 0.2 }
  );
  const passes = events.filter(([role]) => role === 'privacy.source');
  expect(passes.map(([, op]) => op)).toEqual([
    'rect',
    'cover',
    'rect',
    'draw',
    'rect',
    'draw',
    'rect',
    'cover',
  ]);
  expect(passes.filter(([, op]) => op === 'draw').map((e) => e[3])).toEqual([
    'blur(4px)',
    'blur(12px)',
  ]);
  expect(events).toContainEqual([
    'privacy.kernel',
    'draw',
    'privacy.covered',
    'none',
    30,
    40,
    40,
    20,
    0,
    0,
    40,
    20,
  ]);
  surface.release();
  expect(events.filter(([, op]) => op === 'release')).toHaveLength(6);
});

it('aborts on source draw failure and returns the acquired raster', () => {
  const { resources, events } = surfaces();
  expect(() =>
    protectRecording(
      {
        draw() {
          throw Error('decode');
        },
      },
      { width: 50, height: 50 },
      [],
      resources
    )
  ).toThrow('decode');
  expect(events).toEqual([['privacy.source', 'release']]);
});

it('keeps every 30 FPS sample through a split, overlap and the exclusive end of both areas', () => {
  const segments = buildReviewTimeMap(6, []);
  const cover = createReviewPrivacy(1, 4, 0, 'cover');
  const blur = { ...createReviewPrivacy(2, 5, 1, 'blur'), x: cover.x + cover.width / 2 };
  const { lane } = splitReviewRectangle(
    { enabled: true, instances: [], shapeClips: [cover, blur] },
    cover.id,
    3,
    segments
  );
  for (let frame = 0; frame < 180; frame++) {
    const active = privacyRegionsAt(lane, frame / 30, segments);
    expect(
      active.filter((r) => r.mode === 'cover'),
      String(frame)
    ).toHaveLength(frame >= 30 && frame < 120 ? 1 : 0);
    expect(
      active.filter((r) => r.mode === 'blur'),
      String(frame)
    ).toHaveLength(frame >= 60 && frame < 150 ? 1 : 0);
  }
});

it('removes all glyph-dependent pixels before resampling and keeps the top opaque color', () => {
  const size = { width: 160, height: 90 };
  const resources: RenderResources = {
    canvas(_, dimensions) {
      const canvas = Object.assign(document.createElement('canvas'), dimensions);
      return { canvas, context: canvas.getContext('2d')!, release() {} };
    },
    bytes: vi.fn(),
  };
  const first = {
    ...createReviewPrivacy(0, 1, 1, 'cover'),
    x: 0.231,
    y: 0.38,
    width: 0.52,
    height: 0.24,
  };
  const top = { ...first, order: 2, id: 'upper', x: 0.48, fill: '#720a22ff' };
  const lane = { enabled: true, instances: [], shapeClips: [top, first] };
  const render = (glyph: string, time: number) => {
    const lease = protectRecording(
      {
        draw(ctx) {
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, size.width, size.height);
          ctx.fillStyle = '#000';
          ctx.fillText(glyph, 54, 48);
          ctx.fillRect(6, 6, 5, 5);
        },
      },
      size,
      privacyRegionsAt(lane, time),
      resources
    );
    const copy = resources.canvas('zoom', { width: 320, height: 180 });
    copy.context.drawImage(lease.canvas, 0, 0, 320, 180);
    const pixels = copy.context.getImageData(0, 0, 320, 180).data;
    lease.release();
    copy.release();
    return pixels;
  };
  const pixel = (buffer: Uint8ClampedArray, x: number, y: number) => {
    const offset = (y * 320 + x) * 4;
    return Array.from(buffer.subarray(offset, offset + 4));
  };
  const image = render('XX', 0);
  expect(pixel(image, 120, 90)).toEqual([23, 25, 31, 255]);
  expect(pixel(image, 160, 90)).toEqual([114, 10, 34, 255]);
  expect(pixel(image, 16, 16)).toEqual([0, 0, 0, 255]);
  const other = render('OO', 0);
  expect(image.every((value, i) => value === other[i])).toBe(true);
  const a = render('XX', 1);
  const b = render('OO', 1);
  expect(a.some((value, i) => value !== b[i])).toBe(true);
});

it('refuses lost blur surfaces and releases the rotated kernel and output on both paths', () => {
  const shape = { ...createReviewPrivacy(0, 1, 0, 'blur'), rotation: 30 };
  shape.privacy!.blurRadius = 40;
  const regions = privacyRegionsAt({ enabled: true, instances: [], shapeClips: [shape] }, 0);
  for (const lost of ['privacy.kernel', 'privacy.source']) {
    const { resources, events } = surfaces(lost);
    expect(() =>
      protectRecording({ draw: vi.fn() }, { width: 160, height: 90 }, regions, resources)
    ).toThrow(/Privacy (blur|source) unavailable/);
    expect(events).toContainEqual(['privacy.kernel', 'release']);
    expect(events.at(-1)).toEqual(['privacy.source', 'release']);
    if (lost === 'privacy.source') {
      expect(events).toContainEqual([
        'privacy.kernel',
        'draw',
        'privacy.source',
        'none',
        0,
        0,
        160,
        90,
        0,
        0,
        160,
        90,
      ]);
    }
  }
});
