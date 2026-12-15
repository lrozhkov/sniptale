import { defaultVirtualCamera } from '../../project/motion/virtual-camera';
import { DEFAULT_CAMERA_PERSPECTIVE, interpolateCameraSpatial } from '../../project/motion/spatial';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { createGlTransitionSelection } from '../../project/transition/gl-catalog';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  omitLeadingGroupCopies,
  layerValues,
  gpuPreviewTextureBytes,
  validateGpuPreviewFrame,
  requiresRasterSource,
} from './gpu-preview-plan';
import type {
  GpuPreviewGroup,
  GpuPreviewLayer,
  GpuPreviewSpotlightDimSource,
} from './gpu-preview-types';
import { buildSpotlightCoverageTable } from './gpu-preview-spotlight';

beforeEach(() => {
  class Frame {
    readonly displayWidth: number;
    readonly displayHeight: number;
    readonly format: VideoPixelFormat;
    constructor(_data: Uint8Array, init: VideoFrameBufferInit) {
      this.displayWidth = init.displayWidth ?? init.codedWidth;
      this.displayHeight = init.displayHeight ?? init.codedHeight;
      this.format = init.format;
    }
  }
  vi.stubGlobal('VideoFrame', Frame);
});
afterEach(() => vi.unstubAllGlobals());
const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1] as const;
function fixture(format: VideoPixelFormat = 'NV12') {
  const output = { width: 64, height: 72 };
  const source = new VideoFrame(new Uint8Array(64 * 64 * 4), {
    format,
    codedWidth: 64,
    codedHeight: 64,
    displayWidth: 64,
    displayHeight: 56,
    timestamp: 0,
  });
  const video: GpuPreviewLayer = {
    source,
    rect: { x: 0, y: 8, width: 64, height: 56 },
    inverse: identity,
    orientation: { rotation: 0, flip: false },
    clip: { rect: { x: 0, y: 8, width: 64, height: 56 }, radius: 0 },
  };
  const group: GpuPreviewGroup = { kind: 'group', output, logical: output, layers: [video] };
  const background: GpuPreviewLayer = {
    source: new VideoFrame(new Uint8Array(64 * 72 * 4), {
      format: 'RGBA',
      codedWidth: 64,
      codedHeight: 72,
      timestamp: 0,
    }),
    rect: { x: 0, y: 0, ...output },
    inverse: identity,
  };
  const wrapper: GpuPreviewLayer = {
    source: group,
    rect: { x: 0, y: 0, ...output },
    inverse: identity,
  };
  const request = {
    output,
    logical: output,
    layers: [background, wrapper],
    signal: new AbortController().signal,
  };
  return { request, background, wrapper, group, video };
}
it('draws an opaque native-grid video directly over an earlier background', () => {
  const f = fixture();
  const original = f.request.layers;
  const result = omitLeadingGroupCopies(f.request);
  expect(result.layers).toEqual([f.background, f.video]);
  expect(f.request.layers).toBe(original);
  expect(f.wrapper.source).toBe(f.group);
  expect(f.group.layers).toEqual([f.video]);
});
it.each(['RGBA', 'BGRA'] as const)(
  'retains the intermediate for potentially transparent %s',
  (format) => {
    const f = fixture(format);
    expect(omitLeadingGroupCopies(f.request).layers).toEqual(f.request.layers);
  }
);
it.each([
  'shared',
  'density',
  'fractional',
  'scale',
  'rounded',
  'subclip',
  'opacity',
  'rotation',
  'projection',
  'tint',
  'blend',
  'multiple',
] as const)('retains the established composition for %s', (reason) => {
  const f = fixture();
  if (reason === 'shared') f.request.layers.push({ ...f.wrapper, opacity: 0 });
  if (reason === 'density') f.request.output = { width: 128, height: 144 };
  if (reason === 'fractional') f.video.rect = { ...f.video.rect, y: 8.25 };
  if (reason === 'scale') f.video.rect = { ...f.video.rect, width: 63 };
  if (reason === 'rounded') f.video.clip = { ...f.video.clip!, radius: 2 };
  if (reason === 'subclip') f.video.clip = { rect: { ...f.video.rect, width: 32 }, radius: 0 };
  if (reason === 'opacity') f.video.opacity = 0.5;
  if (reason === 'rotation') f.video.orientation = { rotation: 90, flip: false };
  if (reason === 'projection') f.video.inverse = [1, 0, 0, 0, 1, 0, 0.001, 0, 1];
  if (reason === 'tint') f.video.tint = [1, 0, 0, 0.5];
  if (reason === 'blend') f.video.blend = 'screen';
  if (reason === 'multiple') f.group.layers = [f.background, f.video];
  expect(omitLeadingGroupCopies(f.request).layers).toEqual(f.request.layers);
});

it('counts a shared GPU subtree once and keeps its outside references during stage planning', () => {
  const bitmap: ImageBitmap = { width: 16, height: 16, close() {} };
  const child: GpuPreviewGroup = {
    kind: 'group',
    output: { width: 16, height: 16 },
    logical: { width: 16, height: 16 },
    layers: [{ source: bitmap, rect: { x: 0, y: 0, width: 16, height: 16 }, inverse: identity }],
  };
  const inner: GpuPreviewLayer = {
    source: child,
    rect: { x: 0, y: 0, width: 16, height: 16 },
    inverse: identity,
  };
  const parent: GpuPreviewGroup = {
    kind: 'group',
    output: { width: 32, height: 32 },
    logical: { width: 32, height: 32 },
    layers: [inner],
  };
  const layers = [{ ...inner, source: parent }, inner];
  expect(gpuPreviewTextureBytes(layers)).toBe(6144);
  expect(gpuPreviewTextureBytes(layers, parent)).toBe(6144);
  expect(gpuPreviewTextureBytes(layers, child)).toBe(5120);
});

it('counts cached raster, alpha and operation coverage using distinct backend identities', () => {
  vi.stubGlobal('VideoFrame', undefined);
  const bitmap: ImageBitmap = { width: 8, height: 8, close() {} };
  const raster: GpuPreviewLayer = {
    source: bitmap,
    rect: { x: 0, y: 0, width: 8, height: 8 },
    inverse: identity,
    cache: { key: 'content', revision: 1 },
    alphaMask: { source: bitmap, rect: { x: 0, y: 0, width: 1, height: 1 } },
    operationClip: { source: bitmap },
  };
  expect(gpuPreviewTextureBytes([raster, raster])).toBe(512);
  const group: GpuPreviewGroup = {
    kind: 'group',
    output: { width: 8, height: 8 },
    logical: { width: 8, height: 8 },
    layers: [raster],
  };
  const wrapper = { ...raster, source: group };
  expect(gpuPreviewTextureBytes([wrapper, wrapper], group)).toBe(512);
});

it('counts filtered decoded video storage while keeping external video allocation-free', () => {
  const f = fixture();
  expect(gpuPreviewTextureBytes([f.video])).toBe(0);
  expect(gpuPreviewTextureBytes([{ ...f.video, blur: 1 }])).toBe(64 * 56 * 4);
});

it('rejects invalid or overflowing group storage before selecting a GPU stage', () => {
  const f = fixture();
  f.group.output = { width: 1.5, height: 8 };
  expect(() => gpuPreviewTextureBytes([f.wrapper])).toThrow('dimensions');
  f.group.output = { width: Number.MAX_SAFE_INTEGER, height: 8 };
  expect(() => gpuPreviewTextureBytes([f.wrapper])).toThrow('texture budget');
});

it('retains conflicting raster cache refusal before bounded scene staging', () => {
  const first: ImageBitmap = { width: 8, height: 8, close() {} };
  const second: ImageBitmap = { width: 8, height: 8, close() {} };
  const layer: GpuPreviewLayer = {
    source: first,
    rect: { x: 0, y: 0, width: 8, height: 8 },
    inverse: identity,
    cache: { key: 'same', revision: 1 },
  };
  expect(() => gpuPreviewTextureBytes([layer, { ...layer, source: second }])).toThrow(
    'cache key has conflicting sources'
  );
  expect(() =>
    gpuPreviewTextureBytes([layer, { ...layer, cache: { key: 'same', revision: 2 } }])
  ).toThrow('cache key has conflicting sources');
});

it('keeps active source filters on wrapper groups while neutral stacks preserve direct sampling', () => {
  const f = fixture();
  const color = createSourceImageFilter('color', 'a');
  f.wrapper.imageFilters = { stack: { version: 1, filters: [color] }, logical: f.request.logical };
  expect(requiresRasterSource(f.wrapper)).toBe(false);
  expect(omitLeadingGroupCopies(f.request).layers).toEqual([f.background, f.video]);
  if (color.kind !== 'color') throw new Error('Expected color.');
  color.parameters.exposure = 1;
  expect(requiresRasterSource(f.wrapper)).toBe(true);
  expect(omitLeadingGroupCopies(f.request)).toBe(f.request);
  const compiled = validateGpuPreviewFrame(f.request, 8192).imageFilters.get(f.wrapper);
  expect(compiled?.steps[0]?.values[0]).toBe(2);
  color.parameters.exposure = 0;
  expect(compiled?.steps[0]?.values[0]).toBe(2);
});

it('tracks lazily-created staticFilterFrames aliases, group dedup, GL membership, and omits regular plans', () => {
  const f = fixture();
  const vf = f.video.source as VideoFrame;
  const regular = validateGpuPreviewFrame(
    {
      output: f.request.output,
      logical: f.request.logical,
      layers: [f.video],
      signal: f.request.signal,
    },
    8192
  );
  expect(regular.staticFilterFrames).toBeUndefined();

  const taggedVideo = {
    ...f.video,
    imageFilters: {
      stack: { version: 1 as const, filters: [createSourceImageFilter('sharpen', 's')] },
      logical: f.request.logical,
      reuseToken: Object.freeze({}),
      reuseMode: 'static-program' as const,
    },
  };
  const sole = validateGpuPreviewFrame(
    {
      output: f.request.output,
      logical: f.request.logical,
      layers: [taggedVideo],
      signal: f.request.signal,
    },
    8192
  );
  expect(sole.staticFilterFrames?.get(vf)).toEqual({
    layer: taggedVideo,
    path: '/0',
    inGlTransition: false,
    unique: true,
  });

  // Tagged first, repeated with an untagged entry marks aliased.
  const taggedThenUntagged = validateGpuPreviewFrame(
    {
      output: f.request.output,
      logical: f.request.logical,
      layers: [taggedVideo, { ...f.video }],
      signal: f.request.signal,
    },
    8192
  );
  expect(taggedThenUntagged.staticFilterFrames?.get(vf)).toEqual({
    layer: taggedVideo,
    path: '/0',
    inGlTransition: false,
    unique: false,
  });

  // Untagged first, tagged late derives unique: false from nativeFrames.
  const taggedLate = validateGpuPreviewFrame(
    {
      output: f.request.output,
      logical: f.request.logical,
      layers: [f.video, taggedVideo],
      signal: f.request.signal,
    },
    8192
  );
  expect(taggedLate.staticFilterFrames?.get(vf)).toEqual({
    layer: taggedVideo,
    path: '/1',
    inGlTransition: false,
    unique: false,
  });

  const taggedGroup: GpuPreviewGroup = {
    kind: 'group',
    output: f.request.output,
    logical: f.request.logical,
    layers: [taggedVideo],
  };
  const sharedGroup = validateGpuPreviewFrame(
    {
      output: f.request.output,
      logical: f.request.logical,
      layers: [
        { ...f.wrapper, source: taggedGroup },
        { ...f.wrapper, source: taggedGroup, opacity: 0.5 },
      ],
      signal: f.request.signal,
    },
    8192
  );
  expect(sharedGroup.staticFilterFrames?.get(vf)).toEqual({
    layer: taggedVideo,
    path: '/0/0',
    inGlTransition: false,
    unique: true,
  });

  const glGroup: GpuPreviewGroup = {
    kind: 'group',
    output: f.request.output,
    logical: f.request.logical,
    layers: [taggedVideo, f.background],
    composition: {
      kind: 'gl-transition',
      selection: createGlTransitionSelection('BowTie')!,
      progress: 0.5,
    },
  };
  const glPlan = validateGpuPreviewFrame(
    {
      output: f.request.output,
      logical: f.request.logical,
      layers: [{ ...f.wrapper, source: glGroup }],
      signal: f.request.signal,
    },
    8192
  );
  expect(glPlan.staticFilterFrames?.get(vf)).toEqual({
    layer: taggedVideo,
    path: '/0/0',
    inGlTransition: true,
    unique: true,
  });
});

it('plans one physical native raster for all materialized consumers without changing filter coordinates', () => {
  const f = fixture();
  const frame = f.video.source as VideoFrame;
  const imageFilters = {
    stack: { version: 1 as const, filters: [createSourceImageFilter('blur', 'blur')] },
    logical: { width: 64, height: 56 },
  };
  const filtered = { ...f.video, imageFilters };
  const request = {
    ...f.request,
    layers: [filtered, { ...filtered, rect: { ...filtered.rect, x: 2 } }],
    sourceRasterPixelLimit: 32 * 28,
  };
  const planned = validateGpuPreviewFrame(request, 8192);
  expect(planned.nativeRasters.get(frame)).toEqual({ width: 32, height: 28 });
  expect(planned.imageFilters.get(filtered)?.logical).toEqual(imageFilters.logical);
  expect(validateGpuPreviewFrame(f.request, 8192).nativeRasters.size).toBe(0);

  // A native RGB consumer without pixel effects still requires its original extent.
  Object.assign(frame, {
    codedWidth: 64,
    codedHeight: 64,
    visibleRect: { x: 0, y: 0, width: 64, height: 56 },
  });
  const mixed = validateGpuPreviewFrame({ ...request, layers: [filtered, f.video] }, 8192);
  expect(mixed.nativeRasters.get(frame)).toEqual({ width: 64, height: 56 });
});

it('validates private spotlight-dim sources and accounts for compact aperture input bytes', () => {
  const region = { x: 4, y: 6, width: 16, height: 12 };
  const aperture = { width: 64, height: 36 } as HTMLCanvasElement;
  const source: GpuPreviewSpotlightDimSource = {
    kind: 'spotlight-dim',
    width: 64,
    height: 36,
    aperture,
    region,
    ...buildSpotlightCoverageTable(0.6, 1, region),
  };
  const spotlightLayer: GpuPreviewLayer = {
    source,
    rect: { x: 0, y: 0, width: 64, height: 36 },
    inverse: identity,
  };
  const plan = validateGpuPreviewFrame(
    {
      output: { width: 64, height: 36 },
      logical: { width: 64, height: 36 },
      layers: [spotlightLayer],
      signal: new AbortController().signal,
    },
    8192
  );
  expect(plan.hasSpotlightDim).toBe(true);
  expect(gpuPreviewTextureBytes([spotlightLayer])).toBe(64 * 36 * 4 + 16 * 12 * 4);

  const cache = { key: 'independent-aperture', revision: {} };
  const cropped = (crop: typeof region): GpuPreviewLayer => ({
    ...spotlightLayer,
    source: {
      ...source,
      apertureCrop: { region: crop, cache },
      ...buildSpotlightCoverageTable(0.6, 1, region, { openingCrop: crop }),
    },
  });
  const footprint = { x: 8, y: 8, width: 7, height: 6 };
  const firstCrop = cropped(footprint);
  const secondCrop = cropped(footprint);
  const request = {
    output: { width: 64, height: 36 },
    logical: { width: 64, height: 36 },
    signal: new AbortController().signal,
  };
  expect(
    validateGpuPreviewFrame({ ...request, layers: [firstCrop, secondCrop] }, 8192).retainedKeys.has(
      cache.key
    )
  ).toBe(true);
  expect(gpuPreviewTextureBytes([firstCrop, secondCrop])).toBe(2 * 64 * 36 * 4 + 7 * 6 * 4);
  expect(() =>
    validateGpuPreviewFrame(
      {
        ...request,
        layers: [firstCrop, cropped({ ...footprint, x: 10 })],
      },
      8192
    )
  ).toThrow('conflicting sources');
  expect(() =>
    validateGpuPreviewFrame(
      {
        ...request,
        layers: [cropped({ ...footprint, width: 64 })],
      },
      8192
    )
  ).toThrow('spotlight source');

  const lostAperture: GpuPreviewSpotlightDimSource = {
    ...source,
    aperture: { width: 0, height: 0 } as HTMLCanvasElement,
  };
  expect(() =>
    validateGpuPreviewFrame(
      {
        output: { width: 64, height: 36 },
        logical: { width: 64, height: 36 },
        layers: [{ ...spotlightLayer, source: lostAperture }],
        signal: new AbortController().signal,
      },
      8192
    )
  ).toThrow('spotlight source');

  const outOfBounds: GpuPreviewSpotlightDimSource = {
    ...source,
    region: { x: 60, y: 0, width: 8, height: 8 },
    ...buildSpotlightCoverageTable(0.6, 1, { x: 60, y: 0, width: 8, height: 8 }),
  };
  expect(() =>
    validateGpuPreviewFrame(
      {
        output: { width: 64, height: 36 },
        logical: { width: 64, height: 36 },
        layers: [{ ...spotlightLayer, source: outOfBounds }],
        signal: new AbortController().signal,
      },
      8192
    )
  ).toThrow('spotlight source');
});

it('passes signed focal distance to the GPU camera without changing the layer layout', () => {
  const { request, video } = fixture();
  const camera = { ...defaultVirtualCamera(), focusDistance: 1.25, blur: 0.5 };
  const frame = interpolateCameraSpatial(
    null,
    { perspective: { ...DEFAULT_CAMERA_PERSPECTIVE, enabled: true, camera } },
    1
  );
  const uniforms = layerValues(
    { ...video, depth: { frame, window: video.rect } },
    request.output,
    request.logical
  );
  expect(uniforms[52]).toBe(-0.25);
  expect(uniforms[55]).toBe(0.5);
  expect(uniforms[62]).toBe(2);
  expect(uniforms.length).toBe(layerValues(video, request.output, request.logical).length);
});
