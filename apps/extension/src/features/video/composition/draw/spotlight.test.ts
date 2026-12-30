// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createSceneSpotlightGpuDimMaterial,
  createSceneSpotlightMasks,
  drawSceneSpotlights,
} from './spotlight';
import { createSceneSpotlightMaterialOwner } from './spotlight-material';

const { drawLens } = vi.hoisted(() => ({ drawLens: vi.fn() }));
vi.mock('./scene-lens', () => ({ drawSceneLens: drawLens }));

const opening = { x: 20, y: 10, width: 60, height: 40 };
const frame = {
  opening,
  radius: 4,
  dim: 0,
  blur: 0,
  lens: { scale: 2, optics: 'optical' as const },
};
const source = document.createElement('canvas');
source.width = 320;
source.height = 180;

function context() {
  return {
    save: vi.fn(),
    restore: vi.fn(),
    clip: vi.fn(),
    drawImage: vi.fn(),
  } as unknown as CanvasRenderingContext2D;
}

beforeEach(() => {
  vi.stubGlobal(
    'Path2D',
    class {
      moveTo() {}
      lineTo() {}
      closePath() {}
    }
  );
  drawLens.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('paints a single timed lens inside its opening without building a dim mask', () => {
  const target = context();
  drawSceneSpotlights(target, source, null, [frame]);
  expect(drawLens).toHaveBeenCalledWith(target, source, opening, frame.lens, frame.radius);
  expect(target.clip).toHaveBeenCalledOnce();
  expect(target.save).toHaveBeenCalledOnce();
  expect(target.restore).toHaveBeenCalledOnce();
});

it('samples concurrent lenses from one original scene and clips a projected opening', () => {
  const target = context();
  const snapshot = context();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(snapshot);
  const projection = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
  const clip = { rect: { x: 0, y: 0, width: 160, height: 90 }, radius: 5 };
  drawSceneSpotlights(target, source, null, [
    { ...frame, projection, clip },
    { ...frame, opening: { ...opening, x: 90 }, lens: { scale: 3, optics: 'flat' } },
  ]);
  expect(snapshot.drawImage).toHaveBeenCalledWith(source, 0, 0);
  expect(drawLens).toHaveBeenCalledTimes(2);
  expect(drawLens.mock.calls[0]![1]).toBe(drawLens.mock.calls[1]![1]);
  expect(drawLens.mock.calls[0]![2]).toEqual(opening);
  expect(target.clip).toHaveBeenCalledTimes(3);
});

it('skips inactive lens frames without touching scene pixels', () => {
  drawSceneSpotlights(context(), source, null, [
    { ...frame, lens: { scale: 1, optics: 'optical' } },
  ]);
  expect(drawLens).not.toHaveBeenCalled();
});

it('forwards an explicit per-demand sharp painter through the single-mask fast path', () => {
  const target = context();
  const sharpPaint = vi.fn();
  drawSceneSpotlights(target, source, null, [{ ...frame, sharpPaint }]);
  expect(drawLens).toHaveBeenCalledExactlyOnceWith(
    target,
    source,
    opening,
    frame.lens,
    frame.radius,
    sharpPaint
  );
});

function maskContext() {
  const read = vi.fn((_x: number, _y: number, width: number, height: number) => ({
    data: new Uint8ClampedArray(width * height * 4),
    width,
    height,
  }));
  const paint = {
    fillStyle: '',
    globalCompositeOperation: 'source-over',
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    resetTransform: vi.fn(),
    getImageData: read,
    createImageData: vi.fn((width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
      width,
      height,
    })),
    putImageData: vi.fn(),
  };
  return { read, paint };
}

function maskPixels() {
  const ctx = maskContext();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    ctx.paint as unknown as CanvasRenderingContext2D
  );
  return ctx;
}

it('reuses the projected playback opening without reading pixels or freezing the blurred video', () => {
  const owner = createSceneSpotlightMaterialOwner();
  const output = context();
  const surfaces: { role: string; ctx: ReturnType<typeof maskContext>; release: () => void }[] = [];
  const resources = {
    canvas(role: string, size: { width: number; height: number }) {
      const ctx = maskContext();
      const release = vi.fn();
      surfaces.push({ role, ctx, release });
      const canvas = Object.assign(document.createElement('canvas'), size);
      const paint = Object.assign(ctx.paint, { clip: vi.fn(), drawImage: vi.fn() });
      paint.fill.mockImplementation(() => {
        expect(paint.globalCompositeOperation).toBe('destination-out');
        expect(paint.clip).toHaveBeenCalledOnce();
      });
      const target = paint as unknown as CanvasRenderingContext2D;
      vi.spyOn(canvas, 'getContext').mockReturnValue(target);
      return { canvas, context: target, release };
    },
    bytes: vi.fn(() => ({ release: vi.fn() })),
  };
  const draw = (x: number) =>
    drawSceneSpotlights(
      output,
      source,
      null,
      [
        {
          opening: { ...opening, x },
          radius: 4,
          dim: 0.6,
          blur: 12,
          projection: [1, 0, 0, 0, 1, 0, 0.001, 0, 1],
          clip: { rect: { ...opening, x: 25 }, radius: 4 },
        },
      ],
      resources,
      owner.acquirePlayback
    );
  const allocated = (role: string) => surfaces.filter((entry) => entry.role === role);
  try {
    draw(20);
    draw(20);
    expect(allocated('spotlight.paddedBlur')).toHaveLength(2);
    expect(output.drawImage).toHaveBeenCalledTimes(4);
    for (const role of ['spotlight.dim', 'spotlight.blur']) {
      expect(allocated(role)).toHaveLength(1);
      const { ctx, release } = allocated(role)[0]!;
      expect(ctx.paint.fill).toHaveBeenCalledOnce();
      expect(release).not.toHaveBeenCalled();
    }
    draw(21);
    expect(allocated('spotlight.blur')).toHaveLength(2);
    expect(allocated('spotlight.blur')[0]!.release).toHaveBeenCalledOnce();
    for (const { ctx } of surfaces) {
      expect(ctx.read).not.toHaveBeenCalled();
      expect(ctx.paint.putImageData).not.toHaveBeenCalled();
    }
  } finally {
    owner.dispose();
  }
  for (const { release } of surfaces) expect(release).toHaveBeenCalledOnce();
});

it('keeps exact coverage separate and reuses an unchanged overlapping playback mask', () => {
  const { read } = maskPixels();
  const owner = createSceneSpotlightMaterialOwner();
  const dim = { opening, radius: 4, dim: 0.6, blur: 0 };
  const blur = { ...dim, opening: { ...opening, x: 45 }, dim: 0, blur: 12 };
  try {
    owner.acquirePlayback(source, [dim]).dispose();
    expect(read).not.toHaveBeenCalled();
    owner.acquire(source, [dim]).dispose();
    expect(read).toHaveBeenCalled();
    read.mockClear();
    owner.acquirePlayback(source, [dim, blur]).dispose();
    expect(read).toHaveBeenCalled();
    read.mockClear();
    owner.acquirePlayback(source, [dim, blur]).dispose();
    expect(read).not.toHaveBeenCalled();
  } finally {
    owner.dispose();
  }
});

it.each([false, true])(
  'prepares blur coverage without reading Canvas tiles (overlapping dim: %s)',
  (overlap) => {
    const { read, paint } = maskPixels();
    const blur = { opening, radius: 4, dim: 0, blur: 12 };
    const dim = {
      opening: { ...opening, x: 55 },
      radius: 4,
      dim: 0.65,
      blur: 0,
      presence: 0.5,
    };
    const material = createSceneSpotlightGpuDimMaterial(
      { width: 320, height: 180 },
      overlap ? [dim, blur] : [blur]
    );
    try {
      expect(read).not.toHaveBeenCalled();
      expect(paint.putImageData).not.toHaveBeenCalled();
      expect(material).toMatchObject({
        kind: 'gpu-masks',
        radius: 12,
        blur: { kind: 'spotlight-dim' },
      });
    } finally {
      material.dispose();
    }
  }
);

it('reads only changing opening coverage while retaining full-size mask surfaces', () => {
  const { read } = maskPixels();
  const masks = createSceneSpotlightMasks({ width: 1280, height: 720 }, [
    { opening: { x: 100, y: 80, width: 40, height: 30 }, radius: 4, dim: 0.7, blur: 12 },
  ]);
  try {
    expect([masks.dim.width, masks.dim.height, masks.blur.width, masks.blur.height]).toEqual([
      1280, 720, 1280, 720,
    ]);
    const pixels = read.mock.calls.reduce((sum, [, , width, height]) => sum + width * height, 0);
    expect(pixels).toBeLessThanOrEqual(44 * 34);
    expect(read).toHaveBeenCalled();
  } finally {
    masks.dispose();
  }
  expect(masks.dim.width).toBe(0);
  expect(masks.blur.width).toBe(0);
});

it('keeps full-tile coverage for a projection with an unsafe denominator', () => {
  const { read } = maskPixels();
  const masks = createSceneSpotlightMasks({ width: 1280, height: 720 }, [
    {
      opening: { x: 100, y: 80, width: 40, height: 30 },
      radius: 4,
      dim: 0.7,
      blur: 12,
      projection: [1, 0, 0, 0, 1, 0, -0.02, 0, 1],
    },
  ]);
  try {
    expect(read.mock.calls.reduce((sum, [, , width, height]) => sum + width * height, 0)).toBe(
      1280 * 720
    );
  } finally {
    masks.dispose();
  }
});

it('does not read coverage for an opening entirely outside the output', () => {
  const { read } = maskPixels();
  const masks = createSceneSpotlightMasks({ width: 1280, height: 720 }, [
    {
      opening: { x: 1400, y: 80, width: 40, height: 30 },
      radius: 4,
      dim: 0.7,
      blur: 12,
    },
  ]);
  try {
    expect(read).not.toHaveBeenCalled();
  } finally {
    masks.dispose();
  }
});

it('releases all exclusive masks and working bytes when opening readback fails', () => {
  const { read, paint } = maskPixels();
  read.mockImplementationOnce(() => {
    throw new Error('Readback failed');
  });
  const releases: ReturnType<typeof vi.fn>[] = [];
  const byteRelease = vi.fn();
  const resources = {
    canvas: (_role: string, size: { width: number; height: number }) => {
      const canvas = Object.assign(document.createElement('canvas'), size);
      const release = vi.fn();
      releases.push(release);
      return { canvas, context: paint as unknown as CanvasRenderingContext2D, release };
    },
    bytes: () => ({ release: byteRelease }),
  };
  expect(() =>
    createSceneSpotlightMasks(
      { width: 1280, height: 720 },
      [
        {
          opening: { x: 100, y: 80, width: 40, height: 30 },
          radius: 4,
          dim: 0.7,
          blur: 12,
        },
      ],
      resources
    )
  ).toThrow('Readback failed');
  expect(releases).toHaveLength(3);
  for (const release of releases) expect(release).toHaveBeenCalledOnce();
  expect(byteRelease).toHaveBeenCalledOnce();
});

it('clears an inactive blur mask once without per-tile blur writes for a single radius-zero spotlight', () => {
  for (const projection of [undefined, [1, 0, 0, 0, 1, 0, 0, 0, 1] as const]) {
    const roles = new Map<string, ReturnType<typeof maskContext>>();
    const releases = new Map<string, ReturnType<typeof vi.fn>>();
    const byteRelease = vi.fn();
    const resources = {
      canvas: (role: string, size: { width: number; height: number }) => {
        const ctx = maskContext();
        const release = vi.fn();
        roles.set(role, ctx);
        releases.set(role, release);
        return {
          canvas: Object.assign(document.createElement('canvas'), size),
          context: ctx.paint as unknown as CanvasRenderingContext2D,
          release,
        };
      },
      bytes: () => ({ release: byteRelease }),
    };
    const masks = createSceneSpotlightMasks(
      { width: 1280, height: 720 },
      [
        {
          opening: { x: 100, y: 80, width: 40, height: 30 },
          radius: 4,
          dim: 0.7,
          blur: 0,
          projection,
        },
      ],
      resources
    );
    try {
      const dim = roles.get('spotlight.dim')!.paint;
      const blur = roles.get('spotlight.blur')!.paint;
      expect(masks.radius).toBe(0);
      expect(blur.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 1280, 720);
      expect(blur.fillStyle).toBe('#00000000');
      expect(blur.globalCompositeOperation).toBe('copy');
      expect(blur.putImageData).not.toHaveBeenCalled();
      expect(blur.createImageData).not.toHaveBeenCalled();
      expect(dim.fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 1280, 720);
      expect(dim.putImageData).toHaveBeenCalled();
      expect(releases.get('spotlight.hole')).toHaveBeenCalledOnce();
      expect(byteRelease).toHaveBeenCalledOnce();
    } finally {
      masks.dispose();
    }
    expect(releases.get('spotlight.dim')).toHaveBeenCalledOnce();
    expect(releases.get('spotlight.blur')).toHaveBeenCalledOnce();
  }
});

it('builds a typed GPU dim aperture without CPU coverage readback for a single radius-zero spotlight', () => {
  const roles = new Map<string, ReturnType<typeof maskContext>>();
  const releases = new Map<string, ReturnType<typeof vi.fn>>();
  const resources = {
    canvas: (role: string, size: { width: number; height: number }) => {
      const ctx = maskContext();
      const release = vi.fn();
      roles.set(role, ctx);
      releases.set(role, release);
      return {
        canvas: Object.assign(document.createElement('canvas'), size),
        context: ctx.paint as unknown as CanvasRenderingContext2D,
        release,
      };
    },
    bytes: vi.fn(() => ({ release: vi.fn() })),
  };
  const material = createSceneSpotlightGpuDimMaterial(
    { width: 1280, height: 720 },
    [
      {
        opening: { x: 100, y: 80, width: 40, height: 30 },
        radius: 4,
        dim: 0.7,
        blur: 0,
        blend: { groupId: 'g', weight: 0.5 },
      },
    ],
    resources
  );
  try {
    expect('kind' in material && material.kind).toBe('gpu-dim');
    if (!('kind' in material) || material.kind !== 'gpu-dim') throw new Error('Expected gpu-dim');
    expect('blur' in material).toBe(false);
    expect(material.radius).toBe(0);
    expect(material.dim.kind).toBe('spotlight-dim');
    expect(material.dim.region).toEqual({ x: 98, y: 78, width: 44, height: 34 });
    expect(material.dim.table.length).toBe(72);
    expect(material.dim.table[0]).toBe(98);
    expect(material.dim.table[1]).toBe(78);
    expect(material.dim.lutBytes[0]).toBe(Math.round(255 * 0.7 * 0.5));
    expect(material.dim.lutBytes[255]).toBe(0);
    expect(material.dim.outside).toBe(material.dim.lutBytes[0]! / 255);
    expect([...roles.keys()]).toEqual(['spotlight.hole']);
    expect(roles.get('spotlight.hole')!.read).not.toHaveBeenCalled();
    expect(roles.get('spotlight.hole')!.paint.putImageData).not.toHaveBeenCalled();
  } finally {
    material.dispose();
  }
  expect(releases.get('spotlight.hole')).toHaveBeenCalledOnce();
});

it('retains the other apertures while an overlapping blur opening contracts', () => {
  const owner = createSceneSpotlightMaterialOwner();
  const releases: ReturnType<typeof vi.fn>[] = [];
  const resources = {
    canvas: vi.fn((role: string, size: { width: number; height: number }) => {
      expect(role).toBe('spotlight.hole');
      const release = vi.fn();
      releases.push(release);
      return {
        canvas: Object.assign(document.createElement('canvas'), size),
        context: maskContext().paint as unknown as CanvasRenderingContext2D,
        release,
      };
    }),
    bytes: vi.fn(() => ({ release: vi.fn() })),
  };
  const dim = { ...frame, dim: 0.6, opening: { ...opening, x: 120 } };
  const blur = { ...frame, blur: 10, protectionOpening: opening, protectionRadius: 4 };
  const size = { width: 320, height: 180 };
  const initial = owner.acquireGpuMasks(size, [dim, blur], resources);
  const changed = owner.acquireGpuMasks(
    size,
    [dim, { ...blur, opening: { ...opening, x: 12, width: 78 }, presence: 0.5 }],
    resources
  );
  try {
    if (
      !('kind' in initial) ||
      initial.kind !== 'gpu-masks' ||
      !initial.dim ||
      !('kind' in changed) ||
      changed.kind !== 'gpu-masks' ||
      !changed.dim
    )
      throw new Error('Expected paired GPU alpha materials.');
    expect(resources.canvas).toHaveBeenCalledTimes(5);
    expect(changed.dim.aperture).toBe(initial.dim.aperture);
    expect(changed.dim.apertureCrop).toEqual(initial.dim.apertureCrop);
    expect(changed.dim.protection).toBe(initial.dim.protection);
    expect(changed.blur.protection).toBe(initial.blur.protection);
    expect(changed.blur.aperture).not.toBe(initial.blur.aperture);
    expect(changed.blur.apertureCrop?.cache).not.toEqual(initial.blur.apertureCrop?.cache);
    expect(changed.blur.region.x).toBe(10);
    expect(changed.blur.protectionCrop?.region.x).toBe(118);
    owner.dispose();
    expect(releases.every((release) => release.mock.calls.length === 0)).toBe(true);
    initial.dispose();
    expect(releases[2]).toHaveBeenCalledOnce();
    expect(releases[0]).not.toHaveBeenCalled();
  } finally {
    initial.dispose();
    changed.dispose();
    owner.dispose();
  }
  for (const release of releases) expect(release).toHaveBeenCalledOnce();
});

it('uses a solid GPU dim mask when the opening falls wholly outside the output', () => {
  maskPixels();
  const material = createSceneSpotlightGpuDimMaterial({ width: 320, height: 180 }, [
    { opening: { x: 360, y: 20, width: 40, height: 30 }, radius: 4, dim: 0.6, blur: 0 },
  ]);
  try {
    expect(material).toMatchObject({
      kind: 'gpu-dim',
      dim: { region: { x: 0, y: 0, width: 0, height: 0 }, outside: 0.6 },
    });
  } finally {
    material.dispose();
  }
});

it('falls back to stock masks when blur is active or multiple spotlights are present', () => {
  maskPixels();
  const blurred = createSceneSpotlightGpuDimMaterial({ width: 320, height: 180 }, [
    { opening: { x: 20, y: 10, width: 40, height: 30 }, radius: 4, dim: 0.6, blur: 8 },
  ]);
  expect('kind' in blurred).toBe(false);
  blurred.dispose();

  const multiple = createSceneSpotlightGpuDimMaterial({ width: 320, height: 180 }, [
    { opening: { x: 20, y: 10, width: 40, height: 30 }, radius: 4, dim: 0.6, blur: 0 },
    { opening: { x: 80, y: 10, width: 40, height: 30 }, radius: 4, dim: 0.4, blur: 0 },
  ]);
  expect('kind' in multiple).toBe(false);
  multiple.dispose();
});
