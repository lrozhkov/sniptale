// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import {
  createGpuPreviewRenderer,
  type GpuPreviewLayer,
  type GpuPreviewRenderer,
} from './gpu-preview';
import { createSourceImageFilter } from '../../../image-filters/contract';
import {
  computePassOccluders,
  conservativeOpaqueLayerRect,
  createGpuPreviewDrawBounds,
  subtractOpaqueRect,
} from './gpu-preview-bounds';
import { graphics } from './gpu-preview.test-support';

let renderer: GpuPreviewRenderer | null = null;
afterEach(() => {
  renderer?.dispose();
  renderer = null;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('restricts a small annotation and its parent group to their visible area', async () => {
  const g = graphics();
  renderer = await createGpuPreviewRenderer();
  expect(renderer).not.toBeNull();
  const pixels = document.createElement('canvas');
  pixels.width = 32;
  pixels.height = 18;
  const annotation: GpuPreviewLayer = {
    source: pixels,
    rect: { x: 100, y: 80, width: 32, height: 18 },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  };
  const size = { width: 640, height: 360 };
  await renderer!.render({
    output: size,
    logical: size,
    signal: new AbortController().signal,
    layers: [
      {
        source: { kind: 'group', output: size, logical: size, layers: [annotation] },
        rect: { x: 0, y: 0, ...size },
        inverse: annotation.inverse,
        clip: { rect: { x: 0, y: 0, ...size }, radius: 0 },
      },
    ],
  });
  expect(g.pass.setScissorRect).toHaveBeenCalledTimes(2);
  for (const [x, y, width, height] of g.pass.setScissorRect.mock.calls) {
    expect(x).toBeLessThanOrEqual(100);
    expect(y).toBeLessThanOrEqual(80);
    expect(x + width).toBeGreaterThanOrEqual(132);
    expect(y + height).toBeGreaterThanOrEqual(98);
    expect(width * height).toBeLessThan((size.width * size.height) / 100);
  }
});

function smallLayer(): GpuPreviewLayer {
  return {
    source: { width: 32, height: 18 } as HTMLCanvasElement,
    rect: { x: 100, y: 80, width: 32, height: 18 },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
  };
}

it('retains destination-wide coverage for masks and filtering operations', () => {
  const bounds = createGpuPreviewDrawBounds();
  const size = { width: 640, height: 360 };
  for (const change of [{ blend: 'mask' as const }, { blur: 2 }, { cssFilter: { blur: 4 } }])
    expect(bounds({ ...smallLayer(), ...change }, size, size)).toEqual([0, 0, 640, 360]);
});

it('preserves rotated footprints and falls back at a projective horizon', () => {
  const bounds = createGpuPreviewDrawBounds();
  const size = { width: 640, height: 360 };
  const rotated: GpuPreviewLayer = {
    ...smallLayer(),
    rect: { x: 0, y: 0, width: 32, height: 18 },
    inverse: [0, 1, -80, -1, 0, 132, 0, 0, 1],
  };
  const [x, y, width, height] = bounds(rotated, size, size);
  expect(x).toBeLessThanOrEqual(114);
  expect(y).toBeLessThanOrEqual(80);
  expect(x + width).toBeGreaterThanOrEqual(132);
  expect(y + height).toBeGreaterThanOrEqual(112);
  expect(width * height).toBeLessThan(2000);
  expect(bounds({ ...smallLayer(), inverse: [1, 0, 0, 0, 1, 0, 0.01, 0, -1] }, size, size)).toEqual(
    [0, 0, 640, 360]
  );
});

it('clips offscreen work and keeps nested sampling edges at a different output density', () => {
  const bounds = createGpuPreviewDrawBounds();
  const size = { width: 640, height: 360 };
  const output = { width: 1280, height: 720 };
  const [x, y, width, height] = bounds(smallLayer(), output, size);
  expect(x).toBeLessThanOrEqual(200);
  expect(y).toBeLessThanOrEqual(160);
  expect(x + width).toBeGreaterThanOrEqual(264);
  expect(y + height).toBeGreaterThanOrEqual(196);
  expect(
    bounds({ ...smallLayer(), rect: { x: 700, y: 400, width: 30, height: 20 } }, output, size)
  ).toEqual([1280, 720, 0, 0]);
});

it('retains full coverage when a group changes texture orientation', () => {
  const bounds = createGpuPreviewDrawBounds();
  const size = { width: 640, height: 360 };
  const source = { kind: 'group' as const, output: size, logical: size, layers: [smallLayer()] };
  expect(
    bounds({ ...smallLayer(), source, orientation: { rotation: 90, flip: true } }, size, size)
  ).toEqual([0, 0, 640, 360]);
});

it('limits a destination-in draw to prior content while clearing beyond the mask footprint', async () => {
  const g = graphics();
  renderer = await createGpuPreviewRenderer();
  const size = { width: 640, height: 360 };
  const annotation = { ...smallLayer(), source: document.createElement('canvas') };
  const mask: GpuPreviewLayer = {
    ...annotation,
    rect: { x: 110, y: 84, width: 2, height: 2 },
    blend: 'mask',
  };
  await renderer!.render({
    output: size,
    logical: size,
    signal: new AbortController().signal,
    layers: [
      {
        source: { kind: 'group', output: size, logical: size, layers: [annotation, mask] },
        rect: { x: 0, y: 0, ...size },
        inverse: annotation.inverse,
        clip: { rect: { x: 0, y: 0, ...size }, radius: 0 },
      },
    ],
  });
  const [paint, masking, parent] = g.pass.setScissorRect.mock.calls;
  expect(masking).toEqual(paint);
  expect(masking![0]).toBeLessThan(mask.rect.x);
  expect(masking![0] + masking![2]).toBeGreaterThan(mask.rect.x + mask.rect.width);
  expect(parent![2] * parent![3]).toBeLessThan((size.width * size.height) / 100);
});

it.each(['mask', 'erase', 'atop'] as const)(
  'does not expand parent content bounds for %s',
  (blend) => {
    const size = { width: 640, height: 360 };
    const child = smallLayer();
    const bounds = createGpuPreviewDrawBounds();
    const result = bounds(
      {
        ...child,
        source: {
          kind: 'group',
          logical: size,
          output: size,
          layers: [
            child,
            {
              ...child,
              rect: { x: 400, y: 200, width: 200, height: 100 },
              blend,
            },
          ],
        },
        rect: { x: 0, y: 0, ...size },
      },
      size,
      size
    );
    expect(result[0]).toBeLessThanOrEqual(100);
    expect(result[1]).toBeLessThanOrEqual(80);
    expect(result[0] + result[2]).toBeGreaterThanOrEqual(132);
    expect(result[1] + result[3]).toBeGreaterThanOrEqual(98);
    expect(result[2] * result[3]).toBeLessThan((size.width * size.height) / 100);
  }
);

function filteredGroup(): GpuPreviewLayer {
  const size = { width: 1904, height: 1072 };
  return {
    source: { kind: 'group', output: size, logical: size, layers: [smallLayer()] },
    rect: { x: 0, y: 0, ...size },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    depth: {
      window: { x: 0, y: 0, ...size },
      frame: {
        rotation: [0, 0, 0, 1],
        perspective: 0.5,
        windowMotion: 0,
        lockBackground: false,
        focus: [
          {
            settings: {
              enabled: true,
              mode: 'area',
              x: 0.5,
              y: 0.5,
              width: 0.2,
              softness: 0.5,
              strength: 0.5,
            },
            weight: 1,
          },
        ],
      },
    },
  };
}

it.each(['depth', 'blur'] as const)(
  'bounds a sparse %s group with conservative filter support instead of the full viewport',
  (kind) => {
    const size = { width: 1904, height: 1072 };
    const layer = filteredGroup();
    if (kind === 'blur') {
      delete layer.depth;
      layer.blur = 12;
    }
    const [x, y, width, height] = createGpuPreviewDrawBounds()(layer, size, size);
    expect(x).toBeLessThanOrEqual(100);
    expect(y).toBeLessThanOrEqual(80);
    expect(x + width).toBeGreaterThanOrEqual(132);
    expect(y + height).toBeGreaterThanOrEqual(98);
    expect(width * height).toBeLessThan((size.width * size.height) / 4);
  }
);

it('scales filtered content bounds across odd raster dimensions and nested masks', () => {
  const logical = { width: 640, height: 360 };
  const output = { width: 1919, height: 1079 };
  const child = smallLayer();
  const layer: GpuPreviewLayer = {
    ...filteredGroup(),
    source: {
      kind: 'group',
      logical,
      output,
      layers: [child, { ...child, blend: 'mask', rect: { x: 110, y: 84, width: 2, height: 2 } }],
    },
    rect: { x: 0, y: 0, ...logical },
  };
  const [x, y, width, height] = createGpuPreviewDrawBounds()(layer, output, logical);
  expect(x).toBeLessThanOrEqual((100 * output.width) / logical.width);
  expect(y).toBeLessThanOrEqual((80 * output.height) / logical.height);
  expect(x + width).toBeGreaterThanOrEqual((132 * output.width) / logical.width);
  expect(y + height).toBeGreaterThanOrEqual((98 * output.height) / logical.height);
  expect(width * height).toBeLessThan((output.width * output.height) / 3);
});

it('retains prior full coverage for filtered projective horizons and changed orientation', () => {
  const size = { width: 1904, height: 1072 };
  const layer = filteredGroup();
  for (const change of [
    { inverse: [1, 0, 0, 0, 1, 0, 0.01, 0, -1] as const },
    { inverse: [0, 0, 0, 0, 0, 0, 0, 0, 0] as const },
    { orientation: { rotation: 90 as const, flip: true } },
    { cssFilter: { blur: 10 } },
  ])
    expect(createGpuPreviewDrawBounds()({ ...layer, ...change }, size, size)).toEqual([
      0, 0, 1904, 1072,
    ]);
});

it('includes both weighted focus slots even when a persisted enabled flag is false', () => {
  const size = { width: 1904, height: 1072 };
  const layer = filteredGroup();
  const depth = layer.depth!;
  const focus = depth.frame.focus[0]!;
  const bounds = createGpuPreviewDrawBounds();
  const first = bounds(layer, size, size);
  const second = bounds(
    {
      ...layer,
      depth: {
        ...depth,
        frame: {
          ...depth.frame,
          focus: [
            focus,
            { settings: { ...focus.settings, enabled: false, strength: 1 }, weight: 1 },
          ],
        },
      },
    },
    size,
    size
  );
  expect(second[0]).toBeLessThanOrEqual(first[0]);
  expect(second[1]).toBeLessThanOrEqual(first[1]);
  expect(second[2] * second[3]).toBeGreaterThan(first[2] * first[3]);
});

function stubVideoFrame(
  format: string | null | undefined,
  displayWidth = 1904,
  displayHeight = 984
): VideoFrame {
  class MockVideoFrame {
    format = format;
    displayWidth = displayWidth;
    displayHeight = displayHeight;
    codedWidth = displayWidth;
    codedHeight = displayHeight;
    close = vi.fn();
  }
  if (typeof VideoFrame === 'undefined') vi.stubGlobal('VideoFrame', MockVideoFrame);
  return Object.assign(new (globalThis.VideoFrame as unknown as new () => VideoFrame)(), {
    format,
    displayWidth,
    displayHeight,
    codedWidth: displayWidth,
    codedHeight: displayHeight,
  });
}

function opaqueVideoLayer(overrides: Partial<GpuPreviewLayer> = {}): GpuPreviewLayer {
  return {
    source: stubVideoFrame('I420', 1904, 984),
    rect: { x: 77.4, y: 128, width: 1749.2, height: 904 },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    clip: { rect: { x: 77.4, y: 40, width: 1749.2, height: 992 }, radius: 12 },
    ...overrides,
  };
}

function assertDisjointPartition(
  scissor: readonly [number, number, number, number],
  occluder: readonly [number, number, number, number],
  strips: readonly (readonly [number, number, number, number])[]
) {
  const [sx, sy, sw, sh] = scissor;
  const [ox, oy, ow, oh] = occluder;
  const ix0 = Math.max(sx, ox);
  const iy0 = Math.max(sy, oy);
  const ix1 = Math.min(sx + sw, ox + ow);
  const iy1 = Math.min(sy + sh, oy + oh);
  const culledArea = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0);
  let stripArea = 0;
  for (let i = 0; i < strips.length; i++) {
    const [ax, ay, aw, ah] = strips[i]!;
    expect(aw).toBeGreaterThan(0);
    expect(ah).toBeGreaterThan(0);
    expect(ax).toBeGreaterThanOrEqual(sx);
    expect(ay).toBeGreaterThanOrEqual(sy);
    expect(ax + aw).toBeLessThanOrEqual(sx + sw);
    expect(ay + ah).toBeLessThanOrEqual(sy + sh);
    // Disjoint from occluder
    expect(
      Math.min(ax + aw, ox + ow) <= Math.max(ax, ox) ||
        Math.min(ay + ah, oy + oh) <= Math.max(ay, oy)
    ).toBe(true);
    // Pairwise disjoint from other strips
    for (let j = i + 1; j < strips.length; j++) {
      const [bx, by, bw, bh] = strips[j]!;
      expect(
        Math.min(ax + aw, bx + bw) <= Math.max(ax, bx) ||
          Math.min(ay + ah, by + bh) <= Math.max(ay, by)
      ).toBe(true);
    }
    stripArea += aw * ah;
  }
  expect(stripArea + culledArea).toBe(sw * sh);
}

it('computes a strictly interior opaque rect for rounded I420/NV12/RGBX video and partitions into 4 strips', () => {
  const size = { width: 1904, height: 1072 };
  for (const format of ['I420', 'NV12', 'I422', 'I444', 'RGBX', 'BGRX'] as const) {
    const layer = opaqueVideoLayer({ source: stubVideoFrame(format, 1904, 984) });
    const occluder = conservativeOpaqueLayerRect(layer, size, size);
    expect(occluder).toEqual([79, 129, 1746, 891]);
    // Every corner fragment center must stay strictly inside rect + rounded clip AA margin.
    const [ox, oy, ow, oh] = occluder!;
    for (const px of [ox, ox + ow - 1]) {
      for (const py of [oy, oy + oh - 1]) {
        const fx = Math.fround(px + 0.5);
        const fy = Math.fround(py + 0.5);
        const u = (fx - layer.rect.x) / layer.rect.width;
        const v = (fy - layer.rect.y) / layer.rect.height;
        expect(u).toBeGreaterThan(0.5 / 1904);
        expect(u).toBeLessThan(1 - 0.5 / 1904);
        expect(v).toBeGreaterThan(0.5 / 984);
        expect(v).toBeLessThan(1 - 0.5 / 984);
        const clip = layer.clip!;
        const dx =
          Math.abs(fx - (clip.rect.x + clip.rect.width * 0.5)) -
          (clip.rect.width * 0.5 - clip.radius);
        const dy =
          Math.abs(fy - (clip.rect.y + clip.rect.height * 0.5)) -
          (clip.rect.height * 0.5 - clip.radius);
        const sdf =
          Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) +
          Math.min(Math.max(dx, dy), 0) -
          clip.radius;
        expect(sdf).toBeLessThanOrEqual(-1.5);
      }
    }
    const strips = subtractOpaqueRect([0, 0, size.width, size.height], occluder);
    expect(strips).toHaveLength(4);
    assertDisjointPartition([0, 0, size.width, size.height], occluder!, strips);
    const drawnPixels = strips.reduce((sum, [, , w, h]) => sum + w * h, 0);
    expect(drawnPixels).toBeLessThan(size.width * size.height * 0.25);
  }
});

it('reduces zoomed rounded video to one strip and fully occluded full-screen video to zero strips', () => {
  const size = { width: 1904, height: 1072 };
  const zoomed = opaqueVideoLayer({
    rect: { x: -539.09, y: 17.32, width: 2623.8, height: 1356 },
    clip: { rect: { x: -539.09, y: -114.68, width: 2623.8, height: 1488 }, radius: 18 },
  });
  const zoomedOccluder = conservativeOpaqueLayerRect(zoomed, size, size);
  expect(zoomedOccluder).not.toBeNull();
  const zoomedStrips = subtractOpaqueRect([0, 0, size.width, size.height], zoomedOccluder);
  expect(zoomedStrips).toHaveLength(1);
  assertDisjointPartition([0, 0, size.width, size.height], zoomedOccluder!, zoomedStrips);
  expect(zoomedStrips[0]![2] * zoomedStrips[0]![3]).toBeLessThan(size.width * size.height * 0.03);

  const fullCover = opaqueVideoLayer({
    rect: { x: -40, y: -40, width: 1984, height: 1152 },
    clip: { rect: { x: -40, y: -40, width: 1984, height: 1152 }, radius: 12 },
  });
  const fullOccluder = conservativeOpaqueLayerRect(fullCover, size, size);
  expect(fullOccluder).toEqual([0, 0, size.width, size.height]);
  expect(subtractOpaqueRect([0, 0, size.width, size.height], fullOccluder)).toEqual([]);
});

it('respects backing scale, odd raster density, axis-aligned zoom, and small-radius/vertical cores', () => {
  const logical = { width: 640, height: 360 };
  for (const output of [
    { width: 1280, height: 720 },
    { width: 1919, height: 1079 },
  ]) {
    const layer = opaqueVideoLayer({
      source: stubVideoFrame('I420', 640, 360),
      rect: { x: 40, y: 30, width: 560, height: 300 },
      inverse: [0.5, 0, 120, 0, 0.5, 60, 0, 0, 1],
      clip: { rect: { x: 40, y: 30, width: 560, height: 300 }, radius: 8 },
    });
    const occluder = conservativeOpaqueLayerRect(layer, output, logical);
    expect(occluder).not.toBeNull();
    const [ox, oy, ow, oh] = occluder!;
    for (const px of [ox, ox + ow - 1]) {
      for (const py of [oy, oy + oh - 1]) {
        const lx = ((px + 0.5) / output.width) * logical.width;
        const ly = ((py + 0.5) / output.height) * logical.height;
        const pointX = 0.5 * lx + 120;
        const pointY = 0.5 * ly + 60;
        expect(pointX).toBeGreaterThan(layer.rect.x + 0.5);
        expect(pointX).toBeLessThan(layer.rect.x + layer.rect.width - 0.5);
        expect(pointY).toBeGreaterThan(layer.rect.y + 0.5);
        expect(pointY).toBeLessThan(layer.rect.y + layer.rect.height - 0.5);
      }
    }
  }

  // Hard-rect clip and small-radius clip where AA margin > radius
  const hardRect = conservativeOpaqueLayerRect(
    opaqueVideoLayer({
      source: stubVideoFrame('I420', 640, 360),
      rect: { x: 20, y: 20, width: 600, height: 320 },
      clip: { rect: { x: 20, y: 20, width: 600, height: 320 }, radius: 0, shape: 'hard-rect' },
    }),
    logical,
    logical
  );
  expect(hardRect).not.toBeNull();

  const smallRadius = conservativeOpaqueLayerRect(
    opaqueVideoLayer({
      source: stubVideoFrame('I420', 640, 360),
      rect: { x: 20, y: 20, width: 600, height: 320 },
      clip: { rect: { x: 20, y: 20, width: 600, height: 320 }, radius: 0.5 },
    }),
    logical,
    logical
  );
  expect(smallRadius).not.toBeNull();
  expect(smallRadius![0]).toBeGreaterThanOrEqual(22);
  expect(smallRadius![1]).toBeGreaterThanOrEqual(22);

  // Rounded clip picks the larger-area inscribed core:
  // tall narrow (W < H) maximizes area with the horizontal core; wide short (W > H) with the vertical core.
  const tallRect = { x: 100, y: 10, width: 100, height: 340 };
  const tall = conservativeOpaqueLayerRect(
    opaqueVideoLayer({
      source: stubVideoFrame('I420', 200, 600),
      rect: tallRect,
      clip: { rect: tallRect, radius: 40 },
    }),
    logical,
    logical
  );
  expect(tall).toEqual([102, 50, 96, 260]);
  expect(tall![2] * tall![3]).toBeGreaterThan(20 * 336);

  const wideRect = { x: 10, y: 100, width: 340, height: 100 };
  const wide = conservativeOpaqueLayerRect(
    opaqueVideoLayer({
      source: stubVideoFrame('I420', 600, 200),
      rect: wideRect,
      clip: { rect: wideRect, radius: 40 },
    }),
    logical,
    logical
  );
  expect(wide).toEqual([50, 102, 260, 96]);
  expect(wide![2] * wide![3]).toBeGreaterThan(336 * 20);

  for (const [box, clipRect] of [
    [tall!, tallRect],
    [wide!, wideRect],
  ] as const) {
    const [ox, oy, ow, oh] = box;
    for (const px of [ox, ox + ow - 1]) {
      for (const py of [oy, oy + oh - 1]) {
        const fx = Math.fround(px + 0.5);
        const fy = Math.fround(py + 0.5);
        const dx = Math.abs(fx - (clipRect.x + clipRect.width * 0.5)) - (clipRect.width * 0.5 - 40);
        const dy =
          Math.abs(fy - (clipRect.y + clipRect.height * 0.5)) - (clipRect.height * 0.5 - 40);
        const sdf =
          Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - 40;
        expect(sdf).toBeLessThanOrEqual(-1.5);
      }
    }
  }
});

it('fails closed for non-video, uncertain formats, 3D/rotated, ellipse, alpha, blends, filters, masks', () => {
  const size = { width: 1904, height: 1072 };
  const raster = document.createElement('canvas');
  raster.width = 1904;
  raster.height = 1072;
  const base = opaqueVideoLayer();
  const groupSource = { kind: 'group' as const, output: size, logical: size, layers: [base] };
  const negativeCases: Partial<GpuPreviewLayer>[] = [
    { source: raster },
    { source: groupSource },
    { source: stubVideoFrame('RGBA') },
    { source: stubVideoFrame('BGRA') },
    { source: stubVideoFrame('I420A') },
    { source: stubVideoFrame(null) },
    { source: stubVideoFrame(undefined) },
    { opacity: 0.99 },
    { opacity: 0 },
    { blend: 'add' },
    { blend: 'mask' },
    { blend: 'erase' },
    { blend: 'screen' },
    { blend: 'atop' },
    { clip: { rect: base.rect, radius: 12, shape: 'ellipse' } },
    { inverse: [0, 1, 0, -1, 0, 1072, 0, 0, 1] },
    { inverse: [1, 0, 0, 0, 1, 0, 0.001, 0, 1] },
    { inverse: [-1, 0, 1904, 0, 1, 0, 0, 0, 1] },
    { blur: 1 },
    { depth: filteredGroup().depth! },
    { lens: { bounds: base.rect, scale: 1.5, optics: 'flat', edgeWidth: 10, corner: 0 } },
    { cssFilter: { blur: 4 } },
    {
      imageFilters: {
        stack: { version: 1, filters: [createSourceImageFilter('sepia', 'f1')] },
        logical: size,
      },
    },
    {
      imageFilters: {
        stack: {
          version: 1,
          filters: [{ id: 'u1', kind: 'unknown', enabled: true, intensity: 1, parameters: {} }],
        } as never,
        logical: size,
      },
    },
    { tint: [1, 0.5, 0.5, 1] },
    { alphaMask: { source: raster, rect: base.rect } },
    { operationClip: { source: raster } },
    { orientation: { rotation: 90, flip: false } },
    { orientation: { rotation: 0, flip: true } },
    { backgroundWave: { time: 0, amount: 0.5, rasterHeight: 1072 } },
    {
      border: {
        bounds: base.rect,
        width: 2,
        radius: 4,
        start: 0,
        end: 1,
        style: 'solid',
        dashOffset: 0,
        perimeter: 500,
        windowClip: { rect: base.rect, radius: 4 },
      },
    },
  ];
  for (const overrides of negativeCases) {
    expect(conservativeOpaqueLayerRect({ ...base, ...overrides }, size, size)).toBeNull();
  }
});

it('falls back to original scissor on tiny multi-strip overlap and blocks culling across intervening barriers', () => {
  const size = { width: 1904, height: 1072 };
  // Tiny corner overlap (<10% area, 2 strips) preserves original scissor
  expect(subtractOpaqueRect([0, 0, 100, 100], [95, 95, 10, 10])).toEqual([[0, 0, 100, 100]]);
  // Disjoint occluder preserves original scissor
  expect(subtractOpaqueRect([0, 0, 100, 100], [200, 200, 50, 50])).toEqual([[0, 0, 100, 100]]);

  const bg: GpuPreviewLayer = {
    source: { width: 1904, height: 1072 } as HTMLCanvasElement,
    rect: { x: 0, y: 0, ...size },
    inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    backgroundWave: { time: 1, amount: 0.5, rasterHeight: 1072 },
  };
  const video = opaqueVideoLayer();
  const raster = document.createElement('canvas');
  raster.width = 64;
  raster.height = 64;

  for (const barrier of [
    { ...smallLayer(), blend: 'mask' as const },
    { ...smallLayer(), blend: 'erase' as const },
    { ...smallLayer(), blend: 'atop' as const },
    { ...smallLayer(), blend: 'add' as const },
    { ...smallLayer(), blend: 'screen' as const },
    { ...smallLayer(), operationClip: { source: raster } },
    { ...smallLayer(), alphaMask: { source: raster, rect: { x: 0, y: 0, width: 64, height: 64 } } },
  ]) {
    expect(computePassOccluders([bg, barrier, video], size, size)).toEqual([null, null, null]);
  }

  // Non-wave layers (plain raster and border) below an opaque video are never culled
  const borderLayer: GpuPreviewLayer = {
    ...smallLayer(),
    border: {
      bounds: { x: 100, y: 100, width: 200, height: 200 },
      width: 2,
      radius: 4,
      start: 0,
      end: 1,
      style: 'solid',
      dashOffset: 0,
      perimeter: 800,
      windowClip: { rect: { x: 100, y: 100, width: 200, height: 200 }, radius: 4 },
    },
  };
  const occluders = computePassOccluders([bg, smallLayer(), borderLayer, video], size, size);
  expect(occluders[0]).toEqual([79, 129, 1746, 891]);
  expect(occluders[1]).toBeNull();
  expect(occluders[2]).toBeNull();
  expect(occluders[3]).toBeNull();
});
