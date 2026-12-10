import type { createPresentationGpu } from './presentation-gpu';
import type { GpuPreviewGroup } from '../../features/video/composition/canvas/gpu-preview';
import { createGlTransitionSelection } from '../../features/video/project/transition/gl-catalog';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createReviewPresentationRenderer,
  type ReviewPresentationRendererInput,
} from './presentation-render';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { resolveQuickEditEffectiveState } from '../../features/video/review/advanced/effective';
import {
  iteratePresentationCandidates,
  planReviewPresentationSequence,
  presentationMainHoldTime,
} from '../../features/video/review/presentation-sequence';
import type { RenderCanvasLease } from '../../features/video/composition/canvas/render-resources';

const io = vi.hoisted(() => ({
  main: vi.fn(),
  media: vi.fn(),
  watermark: vi.fn(),
  render: vi.fn(),
  frame: vi.fn(),
  mark: vi.fn(),
  mainDispose: vi.fn(),
  mediaDispose: vi.fn(),
  watermarkDispose: vi.fn(),
  frameRelease: vi.fn(),
  outputRelease: vi.fn(),
  gpuRender: vi.fn(),
  gpuDispose: vi.fn(),
  gpuCreate: vi.fn(),
}));

vi.mock('./presentation-gpu', () => ({
  createPresentationGpu: () => {
    io.gpuCreate();
    return { render: io.gpuRender, dispose: io.gpuDispose };
  },
}));
vi.mock('./presentation-main', () => ({ createReviewPresentationMain: io.main }));
vi.mock('./presentation-media', () => ({ createReviewPresentationMedia: io.media }));
vi.mock('../../features/video/composition/canvas/watermark', () => ({
  createWatermarkRenderer: io.watermark,
}));

/** Small software raster oracle; native browser composition has separate integration proof. */
class Raster {
  private w = 4;
  private h = 2;
  pixels = new Float64Array(4 * 2 * 3);
  readonly context = new RasterContext(this);
  get width() {
    return this.w;
  }
  set width(value: number) {
    this.w = value;
    this.pixels = new Float64Array(this.w * this.h * 3);
  }
  get height() {
    return this.h;
  }
  set height(value: number) {
    this.h = value;
    this.pixels = new Float64Array(this.w * this.h * 3);
  }
  getContext() {
    return this.context;
  }
  pixel(x: number, y: number) {
    return Array.from(this.pixels.slice((y * this.w + x) * 3, (y * this.w + x + 1) * 3));
  }
}
class RasterContext {
  globalAlpha = 1;
  globalCompositeOperation = 'source-over';
  fillStyle = '#000000';
  filter = 'none';
  shadowColor = 'transparent';
  shadowBlur = 0;
  shadowOffsetX = 0;
  shadowOffsetY = 0;
  private scale = [1, 1];
  private stack: { alpha: number; fill: string; scale: number[]; composite: string }[] = [];
  constructor(private readonly raster: Raster) {}
  reset() {
    this.raster.pixels.fill(0);
    this.globalAlpha = 1;
    this.scale = [1, 1];
  }
  save() {
    this.stack.push({
      alpha: this.globalAlpha,
      fill: this.fillStyle,
      scale: this.scale,
      composite: this.globalCompositeOperation,
    });
  }
  restore() {
    const state = this.stack.pop()!;
    this.globalAlpha = state.alpha;
    this.globalCompositeOperation = state.composite;
    this.fillStyle = state.fill;
    this.scale = state.scale;
  }
  setTransform(x: number, _b: number, _c: number, y: number) {
    this.scale = [x, y];
  }
  clearRect(x: number, y: number, width: number, height: number) {
    for (let row = Math.max(0, y); row < Math.min(this.raster.height, y + height); row++)
      for (let col = Math.max(0, x); col < Math.min(this.raster.width, x + width); col++)
        this.raster.pixels.fill(
          0,
          (row * this.raster.width + col) * 3,
          (row * this.raster.width + col + 1) * 3
        );
  }
  drawImage(source: Raster, _x: number, _y: number) {
    for (let index = 0; index < this.raster.pixels.length; index++)
      this.raster.pixels[index] =
        this.raster.pixels[index]! *
          (this.globalCompositeOperation === 'lighter' ? 1 : 1 - this.globalAlpha) +
        source.pixels[index]! * this.globalAlpha;
  }
  fillRect(x: number, y: number, width: number, height: number) {
    const rgb = [1, 3, 5].map((at) => parseInt(this.fillStyle.slice(at, at + 2), 16));
    for (
      let row = Math.max(0, y * this.scale[1]!);
      row < Math.min(this.raster.height, (y + height) * this.scale[1]!);
      row++
    )
      for (
        let col = Math.max(0, x * this.scale[0]!);
        col < Math.min(this.raster.width, (x + width) * this.scale[0]!);
        col++
      )
        for (let component = 0; component < 3; component++) {
          const offset = (row * this.raster.width + col) * 3 + component;
          this.raster.pixels[offset] =
            this.raster.pixels[offset]! * (1 - this.globalAlpha) +
            rgb[component]! * this.globalAlpha;
        }
  }
}
function canvasLease(): RenderCanvasLease {
  const raster = new Raster();
  raster.context.fillStyle = '#ffffff';
  raster.context.fillRect(0, 0, 4, 2);
  raster.context.fillStyle = '#0000ff';
  raster.context.fillRect(0, 0, 4, 1);
  raster.context.fillStyle = '#00ff00';
  raster.context.fillRect(3, 0, 1, 1);
  return {
    canvas: raster as unknown as HTMLCanvasElement,
    context: raster.context as unknown as CanvasRenderingContext2D,
    release: vi.fn(io.outputRelease),
  };
}
function fixture(bookends = true, includeBookends = true): ReviewPresentationRendererInput {
  const settings = createNeutralPresentationSettings();
  settings.fadeIn = { enabled: true, duration: 0.5 };
  settings.fadeOut = { enabled: true, duration: 0.5 };
  if (bookends) {
    settings.intro = {
      mode: 'image',
      image: {
        assetId: 'intro',
        width: 4,
        height: 2,
        duration: 0.5,
        fit: 'contain',
        fillColor: '#000000ff',
        crop: { panX: 0, panY: 0 },
      },
    };
    settings.outro = { mode: 'image', image: { ...settings.intro.image, assetId: 'outro' } };
  }
  const planned = planReviewPresentationSequence({
    settings,
    mainDuration: 1,
    fragmentOffset: 7,
    includeBookends,
    rate: { numerator: 4, denominator: 1 },
  });
  if (!planned.ok) throw new Error('Invalid fixture');
  return {
    plan: planned.plan,
    settings,
    main: {
      file: new Blob(),
      index: {
        duration: 1,
        boundaries: [0, 1],
        videoCodec: 'avc',
        audioCodec: null,
        container: 'mp4',
        rotation: 0,
      },
      edits: [],
      effective: resolveQuickEditEffectiveState(createQuickEditAdvancedState()),
      fragmentOffset: 7,
      dimensions: { canonical: { width: 8, height: 4 }, backing: { width: 4, height: 2 } },
      readAsset: async () => null,
      signal: new AbortController().signal,
    },
  };
}
const owners: Awaited<ReturnType<typeof createReviewPresentationRenderer>>[] = [];
async function open(args = fixture()) {
  const owner = await createReviewPresentationRenderer(args);
  owners.push(owner);
  return owner;
}
beforeEach(() => {
  vi.clearAllMocks();
  io.gpuRender.mockResolvedValue(false);
  io.render.mockImplementation(async () => canvasLease());
  io.main.mockImplementation(async () => ({
    render: io.render,
    audioTrack: null,
    dispose: io.mainDispose,
  }));
  io.frame.mockImplementation(async () => ({
    draw: (context: CanvasRenderingContext2D) => {
      context.fillStyle = '#ff0000';
      context.fillRect(0, 0, 4, 2);
    },
    release: io.frameRelease,
  }));
  io.media.mockImplementation(async () => ({
    frame: io.frame,
    dispose: io.mediaDispose,
    audioTrack: null,
  }));
  io.mark.mockImplementation((context: CanvasRenderingContext2D) => {
    context.fillStyle = '#00ff00';
    context.fillRect(6, 0, 2, 2);
  });
  io.watermark.mockImplementation(async () => ({ draw: io.mark, dispose: io.watermarkDispose }));
  vi.stubGlobal('document', { createElement: () => new Raster() });
});
afterEach(() => {
  owners.splice(0).forEach((owner) => owner.dispose());
  vi.unstubAllGlobals();
});

it('prepares each active bookend once and exposes its borrowed audio track', async () => {
  const args = fixture();
  const audio = { codec: 'aac' };
  io.media.mockResolvedValue({ frame: io.frame, dispose: io.mediaDispose, audioTrack: audio });
  const owner = await open(args);
  expect(io.media).toHaveBeenCalledTimes(2);
  expect(io.media.mock.calls.map(([request]) => request.output)).toEqual([
    args.main.dimensions.backing,
    args.main.dimensions.backing,
  ]);
  expect(owner.audioTracks).toEqual({ main: null, intro: audio, outro: audio });
  const candidates = [...iteratePresentationCandidates(args.plan)];
  for (const candidate of [candidates[0]!, candidates[1]!, candidates[0]!])
    (await owner.render(candidate)).release();
  expect(io.media).toHaveBeenCalledTimes(2);
});

it('paints bookend watermark in canonical space before the final full-frame fade', async () => {
  const args = fixture();
  const owner = await open(args);
  const candidates = [...iteratePresentationCandidates(args.plan)];
  const first = await owner.render(candidates[0]!);
  expect((first.canvas as unknown as Raster).pixel(0, 0)).toEqual([0, 0, 0]);
  expect((first.canvas as unknown as Raster).pixel(3, 0)).toEqual([0, 0, 0]);
  first.release();
  const halfway = await owner.render(candidates[1]!);
  expect((halfway.canvas as unknown as Raster).pixel(0, 0)).toEqual([127.5, 0, 0]);
  expect((halfway.canvas as unknown as Raster).pixel(3, 0)).toEqual([0, 127.5, 0]);
  halfway.release();
  const last = await owner.render(candidates.at(-1)!);
  expect(Array.from((last.canvas as unknown as Raster).pixels).every((value) => value === 0)).toBe(
    true
  );
  last.release();
  expect(io.frameRelease).toHaveBeenCalledTimes(3);
});

it('fades the whole main canvas with header, background and watermark without repainting', async () => {
  const args = fixture(false);
  const owner = await open(args);
  const candidates = [...iteratePresentationCandidates(args.plan)];
  const frame = await owner.render(candidates[1]!);
  const raster = frame.canvas as unknown as Raster;
  // Overlapping 0.5s fades contract onto the 0.75s emitted visual span: alpha is 1/3 here.
  expect(raster.pixel(0, 0)[2]).toBeCloseTo(170);
  expect(raster.pixel(0, 1)[0]).toBeCloseTo(170);
  expect(raster.pixel(3, 0)[1]).toBeCloseTo(170);
  expect(io.mark).not.toHaveBeenCalled();
  frame.release();
});

it('renders a fragment without retained media or any edge fade', async () => {
  const args = fixture();
  const result = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1,
    fragmentOffset: 7,
    includeBookends: false,
    rate: args.plan.rate,
  });
  if (!result.ok) throw new Error('Invalid fixture');
  args.plan = result.plan;
  const owner = await open(args);
  for (const candidate of iteratePresentationCandidates(args.plan)) {
    const frame = await owner.render(candidate);
    const raster = frame.canvas as unknown as Raster;
    expect(raster.pixel(0, 0)[2]).toBe(255);
    expect(raster.pixel(0, 1)[0]).toBe(255);
    expect(raster.pixel(3, 0)[1]).toBe(255);
    frame.release();
  }
  expect(io.media).not.toHaveBeenCalled();
  expect(args.plan.audioEnvelope).toMatchObject({ fadeIn: 0, fadeOut: 0 });
});

it('derives a held main clock from the full lattice without rendering a preceding frame', async () => {
  const args = fixture(true);
  args.settings.intro = {
    mode: 'image',
    image: { ...args.settings.intro.image!, duration: 0.105 },
  };
  args.settings.outro = { mode: 'none' };
  args.main.index.duration = 0.1;
  const result = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 0.1,
    fragmentOffset: 7,
    includeBookends: true,
    rate: { numerator: 30000, denominator: 1001 },
  });
  if (!result.ok) throw new Error('Invalid fixture');
  args.plan = result.plan;
  const candidate = [...iteratePresentationCandidates(args.plan)].find(
    (value) => value.mapping.kind === 'main' && value.mapping.holdLast
  );
  expect(candidate).toBeDefined();
  const owner = await open(args);
  (await owner.render(candidate!)).release();
  expect(io.render).toHaveBeenCalledWith(candidate, {
    heldMainLocalTime: presentationMainHoldTime(args.plan),
  });
  expect(io.render).toHaveBeenCalledOnce();
});

it('does not prepare dormant or excluded bookends', async () => {
  const args = fixture(false, false);
  args.settings.intro = fixture().settings.intro;
  const owner = await open(args);
  expect(io.media).not.toHaveBeenCalled();
  expect(io.watermark).not.toHaveBeenCalled();
  expect(owner.audioTracks).toEqual({ main: null, intro: null, outro: null });
});

it('refuses stale plans and foreign candidate timing before acquiring pixels', async () => {
  const args = fixture();
  args.settings.intro.image!.duration = 1;
  await expect(open(args)).rejects.toThrow('snapshot');
  expect(io.main).not.toHaveBeenCalled();
  const fresh = fixture();
  const owner = await open(fresh);
  const candidate = [...iteratePresentationCandidates(fresh.plan)][0]!;
  await expect(owner.render({ ...candidate, timestampUs: 1 })).rejects.toThrow('lattice');
  await expect(owner.render({ ...candidate, tick: -1 })).rejects.toThrow('outside');
  expect(io.frame).not.toHaveBeenCalled();
});

it('rejects overlapping frame leases and releases an active frame on disposal', async () => {
  const args = fixture(false);
  const owner = await open(args);
  const candidate = [...iteratePresentationCandidates(args.plan)][0]!;
  const frame = await owner.render(candidate);
  await expect(owner.render(candidate)).rejects.toThrow('leased');
  owner.dispose();
  frame.release();
  expect(io.outputRelease).toHaveBeenCalledOnce();
  expect(io.mainDispose).toHaveBeenCalledOnce();
});

it('disposes prepared owners if a later bookend fails to open', async () => {
  io.media
    .mockResolvedValueOnce({ frame: io.frame, audioTrack: null, dispose: io.mediaDispose })
    .mockRejectedValueOnce(new Error('Missing outro'));
  await expect(open()).rejects.toThrow('Missing outro');
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.mediaDispose).toHaveBeenCalledOnce();
});

it('releases a late main owner when cancelled during preparation', async () => {
  let complete!: (owner: {
    render: typeof io.render;
    audioTrack: null;
    dispose: typeof io.mainDispose;
  }) => void;
  io.main.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const args = fixture();
  const controller = new AbortController();
  args.main.signal = controller.signal;
  const pending = open(args);
  controller.abort();
  complete({ render: io.render, audioTrack: null, dispose: io.mainDispose });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.media).not.toHaveBeenCalled();
});

it('releases late render output and blocks concurrent rendering after cancellation', async () => {
  let complete!: (frame: RenderCanvasLease) => void;
  io.render.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const args = fixture(false);
  const controller = new AbortController();
  args.main.signal = controller.signal;
  const owner = await open(args);
  const candidate = [...iteratePresentationCandidates(args.plan)][0]!;
  const pending = owner.render(candidate);
  await expect(owner.render(candidate)).rejects.toThrow('leased');
  controller.abort();
  complete(canvasLease());
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.outputRelease).toHaveBeenCalledOnce();
});

it('releases media frames and all owners after paint failure', async () => {
  io.mark.mockImplementation(() => {
    throw new Error('Paint failed');
  });
  const args = fixture();
  const owner = await open(args);
  await expect(owner.render([...iteratePresentationCandidates(args.plan)][0]!)).rejects.toThrow(
    'Paint failed'
  );
  expect(io.frameRelease).toHaveBeenCalledOnce();
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.mediaDispose).toHaveBeenCalledTimes(2);
  expect(io.watermarkDispose).toHaveBeenCalledOnce();
});

it('releases a bookend frame arriving after renderer disposal', async () => {
  let complete!: (frame: {
    draw: ReturnType<typeof vi.fn>;
    release: typeof io.frameRelease;
  }) => void;
  io.frame.mockReturnValue(
    new Promise((resolve) => {
      complete = resolve;
    })
  );
  const args = fixture();
  const owner = await open(args);
  const pending = owner.render([...iteratePresentationCandidates(args.plan)][0]!);
  owner.dispose();
  const draw = vi.fn();
  complete({ draw, release: io.frameRelease });
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(draw).not.toHaveBeenCalled();
  expect(io.frameRelease).toHaveBeenCalledOnce();
});

it('passes video bookend mappings unchanged without invoking main effects', async () => {
  const args = fixture();
  args.settings.intro = {
    mode: 'video',
    video: {
      assetId: 'clip',
      source: { width: 4, height: 2, size: 100, duration: 3, mimeType: 'video/mp4' },
      trim: { start: 1, end: 1.5 },
      audio: { muted: false, gain: 1 },
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  const result = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1,
    fragmentOffset: 7,
    includeBookends: true,
    rate: args.plan.rate,
  });
  if (!result.ok) throw new Error('Invalid fixture');
  args.plan = result.plan;
  const candidate = [...iteratePresentationCandidates(args.plan)][1]!;
  const owner = await open(args);
  (await owner.render(candidate)).release();
  expect(io.frame).toHaveBeenCalledWith(candidate.mapping);
  expect(io.render).not.toHaveBeenCalled();
});

it('exposes primary audio borrowed from the already prepared main adapter', async () => {
  const audio = { codec: 'opus' };
  io.main.mockResolvedValue({ render: io.render, audioTrack: audio, dispose: io.mainDispose });
  const owner = await open(fixture(false));
  expect(owner.audioTracks.main).toBe(audio);
  expect(io.main).toHaveBeenCalledOnce();
  owner.dispose();
  expect(io.mainDispose).toHaveBeenCalledOnce();
});

it.each(['dissolve', 'fade-black'] as const)(
  'composes %s across the full join without retiming or repeated endpoint decoding',
  async (type) => {
    const args = fixture();
    args.settings.fadeIn.enabled = args.settings.fadeOut.enabled = false;
    args.settings.introTransition = { type, before: 0.5, after: 0.5, color: '#ffffff' };
    const planned = planReviewPresentationSequence({
      settings: args.settings,
      mainDuration: 1,
      fragmentOffset: 7,
      includeBookends: true,
      rate: args.plan.rate,
    });
    if (!planned.ok) throw new Error('Invalid join fixture');
    args.plan = planned.plan;
    const owner = await open(args);
    const candidates = [...iteratePresentationCandidates(args.plan)];
    for (const tick of [1, 2, 3]) {
      const lease = await owner.render(candidates[tick]!);
      const raster = lease.canvas as unknown as Raster;
      if (tick === 2) {
        expect(raster.pixel(0, 0)).toEqual(
          type === 'dissolve' ? [127.5, 0, 127.5] : [255, 255, 255]
        );
        expect(raster.pixel(0, 1)).toEqual(
          type === 'dissolve' ? [255, 127.5, 127.5] : [255, 255, 255]
        );
      }
      lease.release();
    }
    if (type === 'dissolve') {
      expect(io.frame).toHaveBeenCalledOnce();
      expect(io.render).toHaveBeenCalledOnce();
      expect(io.render.mock.calls[0]![0]).toMatchObject({ mapping: { mainLocalTime: 0 } });
    }
    expect(args.plan.totalDurationUs).toBe(2_000_000);
  }
);

it('releases an acquired outgoing endpoint when incoming decode fails', async () => {
  const args = fixture();
  args.settings.introTransition = { type: 'dissolve', before: 0.2, after: 0.2 };
  const planned = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1,
    fragmentOffset: 7,
    includeBookends: true,
    rate: args.plan.rate,
  });
  if (!planned.ok) throw new Error('Invalid join fixture');
  args.plan = planned.plan;
  io.render.mockRejectedValueOnce(new Error('decode'));
  const owner = await open(args);
  await expect(owner.render([...iteratePresentationCandidates(args.plan)][2]!)).rejects.toThrow(
    'decode'
  );
  expect(io.frameRelease).toHaveBeenCalledOnce();
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.mediaDispose).toHaveBeenCalledTimes(2);
});

it('avoids the forward camera schedule for a non-held outro join endpoint', async () => {
  const args = fixture();
  args.settings.outroTransition = { type: 'dissolve', before: 0.5, after: 0.5 };
  const planned = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1,
    fragmentOffset: 7,
    includeBookends: true,
    rate: args.plan.rate,
  });
  if (!planned.ok) throw new Error('Invalid join fixture');
  args.plan = planned.plan;
  const join = args.plan.joins?.[0];
  if (join?.type !== 'dissolve') throw new Error('Missing outro dissolve');
  const candidates = [...iteratePresentationCandidates(args.plan)];
  const endpoint = candidates.find((candidate) => candidate.tick === join.outgoingTick)!;
  expect(endpoint.mapping).toMatchObject({ kind: 'main', holdLast: false });
  const owner = await open(args);
  (await owner.render(endpoint)).release();

  expect(io.render).toHaveBeenCalledWith(
    endpoint,
    expect.objectContaining({ cameraEndpoint: true })
  );
  const { skipCameraSchedule } = io.main.mock.calls[0]![0];
  expect(skipCameraSchedule(endpoint)).toBe(true);
  expect(skipCameraSchedule(candidates.find((candidate) => candidate.segment === 'main')!)).toBe(
    false
  );
});

it.each([
  { before: 0, after: 0.5, tick: 2, color: [255, 255, 255] },
  { before: 0, after: 0.5, tick: 3, color: [127.5, 127.5, 255] },
  { before: 0.5, after: 0, tick: 1, color: [255, 127.5, 127.5] },
  { before: 0.5, after: 0, tick: 2, color: [0, 0, 255] },
])(
  'renders one-sided color joins on the current composition: %j',
  async ({ before, after, tick, color }) => {
    const args = fixture();
    args.settings.fadeIn.enabled = args.settings.fadeOut.enabled = false;
    args.settings.introTransition = { type: 'fade-black', before, after, color: '#ffffff' };
    const planned = planReviewPresentationSequence({
      settings: args.settings,
      mainDuration: 1,
      fragmentOffset: 7,
      includeBookends: true,
      rate: args.plan.rate,
    });
    if (!planned.ok) throw new Error('Invalid one-sided join fixture');
    args.plan = planned.plan;
    const owner = await open(args);
    const lease = await owner.render([...iteratePresentationCandidates(args.plan)][tick]!);
    try {
      expect((lease.canvas as unknown as Raster).pixel(0, 0)).toEqual(color);
      expect(args.plan.totalDurationUs).toBe(2_000_000);
    } finally {
      lease.release();
    }
  }
);

it('keeps legacy free of GPU initialization and forwards GPU only to the selected main renderer', async () => {
  const legacy = await open({ ...fixture(false), renderer: 'legacy' });
  expect(io.gpuCreate).not.toHaveBeenCalled();
  expect(io.main.mock.calls[0]![0].renderer).toBe('legacy');
  legacy.dispose();
  await open({ ...fixture(false), renderer: 'gpu' });
  expect(io.gpuCreate).toHaveBeenCalledOnce();
  expect(io.main.mock.calls[1]![0].renderer).toBe('gpu');
});

it.each(['dissolve', 'fade-black', 'gl'] as const)(
  'routes GPU bookends, watermark, %s and final fades through complete layer plans',
  async (type) => {
    const args = fixture();
    args.renderer = 'gpu';
    args.settings.introTransition =
      type === 'gl'
        ? {
            type,
            before: 0.25,
            after: 0.25,
            selection: createGlTransitionSelection('BowTie')!,
            easing: 'EASE_IN_OUT',
          }
        : { type, before: 0.25, after: 0.25, color: '#ffffff' };
    const planned = planReviewPresentationSequence({
      settings: args.settings,
      mainDuration: 1,
      fragmentOffset: 7,
      includeBookends: true,
      rate: args.plan.rate,
    });
    if (!planned.ok) throw new Error('Invalid fixture');
    args.plan = planned.plan;
    const snapshot = { close: vi.fn() };
    const draw = vi.fn();
    io.frame.mockImplementation(async () => ({
      draw,
      snapshot: () => snapshot,
      release: io.frameRelease,
    }));
    const layers: unknown[][] = [];
    const groups: GpuPreviewGroup[] = [];
    io.gpuRender.mockImplementation(
      async (request: Parameters<ReturnType<typeof createPresentationGpu>['render']>[0]) => {
        const layer = {
          source: document.createElement('canvas'),
          rect: { x: 0, y: 0, ...args.main.dimensions.backing },
          inverse: [1, 0, 0, 0, 1, 0, 0, 0, 1] as const,
        };
        const prepared = request.prepare({
          color: (color: string, opacity: number) => ({ ...layer, color, opacity }),
          raster: () => ({ ...layer, watermark: true }),
        });
        for (const item of prepared.layers)
          if (
            'kind' in item.source &&
            item.source.kind === 'group' &&
            item.source.composition?.kind === 'gl-transition'
          )
            groups.push(item.source);
        layers.push([...prepared.layers]);
        prepared.release();
        return true;
      }
    );
    const owner = await open(args);
    for (const candidate of iteratePresentationCandidates(args.plan)) {
      const frame = await owner.render(candidate);
      frame.release();
    }
    expect(draw).not.toHaveBeenCalled();
    expect(snapshot.close).toHaveBeenCalled();
    expect(layers.some((plan) => plan.some((layer) => 'watermark' in Object(layer)))).toBe(true);
    expect(
      layers.some((plan) =>
        plan.some(
          (layer) => String(Object(layer).color).startsWith('#000000') && Object(layer).opacity > 0
        )
      )
    ).toBe(true);
    if (type === 'dissolve') {
      const join = layers.find((plan) => Object(plan[1]).blend === 'add')!;
      expect(join).toHaveLength(2);
      expect(Object(join[0]).opacity + Object(join[1]).opacity).toBe(1);
    } else if (type === 'gl') {
      expect(groups.map((group) => group.composition?.progress)).toEqual([0, 0.5]);
      const group = groups[1]!;
      expect(group).toBeDefined();
      expect(group.composition?.selection).toEqual(createGlTransitionSelection('BowTie'));
      expect(group.composition?.progress).toBeCloseTo(0.5, 12);
      expect(group.layers).toHaveLength(2);
      expect(
        group.layers.every(
          (layer: { opacity?: number }) => layer.opacity === undefined || layer.opacity === 1
        )
      ).toBe(true);
    } else
      expect(layers.some((plan) => plan.some((layer) => Object(layer).color === '#ffffff'))).toBe(
        true
      );
  }
);

it('retains completed content and all owners until a canceled GPU overlay settles', async () => {
  const args = { ...fixture(false), renderer: 'gpu' as const };
  io.main.mockImplementationOnce(async ({ signal }) => {
    let disposed = false;
    const dispose = () => {
      if (disposed) return;
      disposed = true;
      io.mainDispose();
    };
    signal.addEventListener('abort', dispose, { once: true });
    return { render: io.render, audioTrack: null, dispose };
  });
  let complete!: (value: boolean) => void;
  io.gpuRender.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  const owner = await open(args);
  const pending = owner.render([...iteratePresentationCandidates(args.plan)][0]!);
  await vi.waitFor(() => expect(io.gpuRender).toHaveBeenCalledOnce());
  owner.dispose();
  expect(io.outputRelease).not.toHaveBeenCalled();
  expect(io.mainDispose).not.toHaveBeenCalled();
  expect(io.gpuDispose).not.toHaveBeenCalled();
  complete(true);
  await expect(pending).rejects.toThrow();
  expect(io.outputRelease).toHaveBeenCalledOnce();
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.gpuDispose).toHaveBeenCalledOnce();
});

it('retries a GPU-selected bookend through legacy without snapshotting when hardware is unavailable', async () => {
  const args = { ...fixture(), renderer: 'gpu' as const };
  const draw = vi.fn();
  const snapshot = vi.fn();
  io.frame.mockResolvedValueOnce({ draw, snapshot, release: io.frameRelease });
  const owner = await open(args);
  const output = await owner.render([...iteratePresentationCandidates(args.plan)][0]!);
  expect(io.gpuRender).toHaveBeenCalled();
  expect(snapshot).not.toHaveBeenCalled();
  expect(draw).toHaveBeenCalledOnce();
  expect(io.frameRelease).toHaveBeenCalledOnce();
  output.release();
});

type Stage2RendererInput = ReviewPresentationRendererInput & {
  allowDirectGpuOutput?: boolean;
};
type Stage2RenderOutput = {
  canvas: HTMLCanvasElement;
  context?: CanvasRenderingContext2D;
  outputKind?: 'gpu-surface' | 'canvas2d';
  release(): void;
};

function gpuSurfaceLease() {
  return {
    canvas: { width: 4, height: 2 } as unknown as HTMLCanvasElement,
    outputKind: 'gpu-surface' as const,
    release: vi.fn(io.outputRelease),
  };
}

it('uses gpu-surface only for plain main ticks and keeps bookends, fades, and joins on canvas2d', async () => {
  const args = fixture(true, true) as Stage2RendererInput;
  args.renderer = 'gpu';
  args.allowDirectGpuOutput = true;
  args.main.index.duration = 1.5;
  args.main.index.boundaries = [0, 1.5];
  args.settings.fadeIn = { enabled: true, duration: 1 };
  args.settings.fadeOut = { enabled: true, duration: 0.5 };
  args.settings.introTransition = { type: 'dissolve', before: 0.25, after: 0.25 };
  args.settings.outroTransition = {
    type: 'fade-black',
    before: 0.5,
    after: 0.25,
    color: '#ffffff',
  };
  const planned = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1.5,
    fragmentOffset: 7,
    includeBookends: true,
    rate: { numerator: 4, denominator: 1 },
  });
  if (!planned.ok) throw new Error('Invalid mixed-path fixture');
  args.plan = planned.plan;

  const mainCalls: Array<{ tick: number; options: Record<string, unknown> | undefined }> = [];
  io.render.mockImplementation(
    async (
      candidate: { tick: number },
      options?: { output?: 'canvas2d' | 'gpu-surface'; cameraEndpoint?: true }
    ) => {
      mainCalls.push({ tick: candidate.tick, options });
      return options?.output === 'gpu-surface' ? gpuSurfaceLease() : canvasLease();
    }
  );

  const owner = await open(args);
  const candidates = [...iteratePresentationCandidates(args.plan)];
  const results = new Map<number, { outputKind?: string | undefined; hasContext: boolean }>();
  for (const candidate of candidates) {
    const gpuCallsBefore = io.gpuRender.mock.calls.length;
    const lease = (await owner.render(candidate)) as Stage2RenderOutput;
    results.set(candidate.tick, {
      outputKind: lease.outputKind,
      hasContext: lease.context !== undefined,
    });
    if (candidate.tick === 4 || candidate.tick === 5)
      expect(io.gpuRender.mock.calls.length).toBe(gpuCallsBefore);
    lease.release();
  }

  // No duplicate GPU output provider or timing change.
  expect(io.gpuCreate).toHaveBeenCalledOnce();
  expect(args.plan.totalDurationUs).toBe(2_500_000);

  // Ordinary main ticks (4: 1.00s, 5: 1.25s) have no join and no active color overlay -> direct gpu-surface.
  for (const tick of [4, 5]) {
    const call = mainCalls.find((entry) => entry.tick === tick);
    expect(call?.options).toMatchObject({ output: 'gpu-surface' });
    expect(results.get(tick)).toEqual({ outputKind: 'gpu-surface', hasContext: false });
  }

  // Dissolve join endpoint on main (tick 2: 0.50s) remains canvas2d with cameraEndpoint.
  const endpointCall = mainCalls.find((entry) => entry.tick === 2);
  expect(endpointCall?.options).toMatchObject({ cameraEndpoint: true });
  expect(endpointCall?.options?.['output']).not.toBe('gpu-surface');
  expect(results.get(2)?.hasContext).toBe(true);

  // Main tick with active outer fadeIn (tick 3: 0.75s) and active fade-black (tick 7: 1.75s) remain canvas2d.
  for (const tick of [3, 7]) {
    const call = mainCalls.find((entry) => entry.tick === tick);
    expect(call?.options?.['output']).not.toBe('gpu-surface');
    expect(results.get(tick)?.hasContext).toBe(true);
  }

  // Intro (ticks 0, 1) and outro (ticks 8, 9) bookends remain canvas2d.
  for (const tick of [0, 1, 8, 9]) expect(results.get(tick)?.hasContext).toBe(true);
});

it.each(['adaptive', 'legacy', 'exportEnhancer'] as const)(
  'keeps ordinary main ticks on canvas2d when direct gpu output is ineligible: %s',
  async (mode) => {
    const args = fixture(false, false) as Stage2RendererInput;
    args.settings.fadeIn.enabled = false;
    args.settings.fadeOut.enabled = false;
    const planned = planReviewPresentationSequence({
      settings: args.settings,
      mainDuration: 1,
      fragmentOffset: 7,
      includeBookends: false,
      rate: args.plan.rate,
    });
    if (!planned.ok) throw new Error('Invalid fixture');
    args.plan = planned.plan;
    args.renderer = mode === 'legacy' ? 'legacy' : 'gpu';
    args.allowDirectGpuOutput = mode !== 'adaptive';
    if (mode === 'exportEnhancer')
      args.main.exportEnhancer = {
        withEnhancedRegion: vi.fn(),
        dispose: vi.fn(async () => undefined),
      };

    const owner = await open(args);
    for (const candidate of iteratePresentationCandidates(args.plan)) {
      const lease = (await owner.render(candidate)) as Stage2RenderOutput;
      expect(lease.context).toBeDefined();
      expect(lease.outputKind).not.toBe('gpu-surface');
      lease.release();
    }
    expect(io.render).toHaveBeenCalled();
    expect(
      io.render.mock.calls.every(
        ([, options]) => (options as { output?: string } | undefined)?.output !== 'gpu-surface'
      )
    ).toBe(true);
    if (mode === 'legacy') expect(io.gpuCreate).not.toHaveBeenCalled();
  }
);

it('releases an active direct gpu-surface lease and owners cleanly on disposal', async () => {
  const args = fixture(false, false) as Stage2RendererInput;
  args.settings.fadeIn.enabled = false;
  args.settings.fadeOut.enabled = false;
  const planned = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1,
    fragmentOffset: 7,
    includeBookends: false,
    rate: args.plan.rate,
  });
  if (!planned.ok) throw new Error('Invalid fixture');
  args.plan = planned.plan;
  args.renderer = 'gpu';
  args.allowDirectGpuOutput = true;
  io.render.mockImplementation(
    async (_candidate: unknown, options?: { output?: 'canvas2d' | 'gpu-surface' }) =>
      options?.output === 'gpu-surface' ? gpuSurfaceLease() : canvasLease()
  );

  const owner = await open(args);
  const candidate = [...iteratePresentationCandidates(args.plan)][0]!;
  const frame = (await owner.render(candidate)) as Stage2RenderOutput;
  expect(frame.outputKind).toBe('gpu-surface');
  expect(frame.context).toBeUndefined();
  await expect(owner.render(candidate)).rejects.toThrow('leased');
  owner.dispose();
  frame.release();
  frame.release();
  expect(io.outputRelease).toHaveBeenCalledOnce();
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.gpuDispose).toHaveBeenCalledOnce();
});

type PipelineRendererInput = Stage2RendererInput & {
  maximumLeasedFrames?: 1 | 2;
};

it('leases two mixed gpu-surface and bookend/join/fade frames, refuses third, defers retire', async () => {
  const args = fixture(true, true) as PipelineRendererInput;
  args.renderer = 'gpu';
  args.allowDirectGpuOutput = true;
  args.maximumLeasedFrames = 2;
  args.main.index.duration = 1.5;
  args.main.index.boundaries = [0, 1.5];
  args.settings.fadeIn = { enabled: true, duration: 1 };
  args.settings.fadeOut = { enabled: true, duration: 0.5 };
  args.settings.introTransition = { type: 'dissolve', before: 0.25, after: 0.25 };
  args.settings.outroTransition = {
    type: 'fade-black',
    before: 0.5,
    after: 0.25,
    color: '#ffffff',
  };
  const planned = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1.5,
    fragmentOffset: 7,
    includeBookends: true,
    rate: { numerator: 4, denominator: 1 },
  });
  if (!planned.ok) throw new Error('Invalid mixed-path fixture');
  args.plan = planned.plan;

  io.render.mockImplementation(
    async (_candidate: unknown, options?: { output?: 'canvas2d' | 'gpu-surface' }) =>
      options?.output === 'gpu-surface' ? gpuSurfaceLease() : canvasLease()
  );

  const owner = await open(args);
  expect(io.main).toHaveBeenCalledWith(expect.objectContaining({ maximumLeasedFrames: 2 }));

  const candidates = [...iteratePresentationCandidates(args.plan)];
  // Pair 1: intro bookend (tick 0, canvas2d) + dissolve join (tick 2, canvas2d) held simultaneously.
  const introFrame = (await owner.render(candidates[0]!)) as Stage2RenderOutput;
  const dissolveFrame = (await owner.render(candidates[2]!)) as Stage2RenderOutput;
  expect(introFrame.context).toBeDefined();
  expect(dissolveFrame.context).toBeDefined();
  expect(introFrame.canvas).not.toBe(dissolveFrame.canvas);
  await expect(owner.render(candidates[3]!)).rejects.toThrow('leased');
  introFrame.release();
  dissolveFrame.release();

  // Pair 2: plain main (tick 4, gpu-surface) + fade-black main (tick 7, canvas2d) held across dispose.
  const gpuMainFrame = (await owner.render(candidates[4]!)) as Stage2RenderOutput;
  const fadeMainFrame = (await owner.render(candidates[7]!)) as Stage2RenderOutput;
  expect(gpuMainFrame.outputKind).toBe('gpu-surface');
  expect(gpuMainFrame.context).toBeUndefined();
  expect(fadeMainFrame.context).toBeDefined();
  await expect(owner.render(candidates[5]!)).rejects.toThrow('leased');

  owner.dispose();
  expect(io.mainDispose).not.toHaveBeenCalled();
  expect(io.gpuDispose).not.toHaveBeenCalled();

  gpuMainFrame.release();
  // Retire must remain deferred until the second (canvas2d) lease is also released.
  expect(io.mainDispose).not.toHaveBeenCalled();
  expect(io.gpuDispose).not.toHaveBeenCalled();

  fadeMainFrame.release();
  fadeMainFrame.release();
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.gpuDispose).toHaveBeenCalledOnce();
});

it('cancels future render on child signal while keeping active lease alive', async () => {
  const args = fixture(false, false) as PipelineRendererInput;
  args.settings.fadeIn.enabled = false;
  args.settings.fadeOut.enabled = false;
  const planned = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1,
    fragmentOffset: 7,
    includeBookends: false,
    rate: args.plan.rate,
  });
  if (!planned.ok) throw new Error('Invalid fixture');
  args.plan = planned.plan;
  args.renderer = 'gpu';
  args.allowDirectGpuOutput = true;
  args.maximumLeasedFrames = 2;

  const render1Entered = Promise.withResolvers<void>();
  const render1Gate = Promise.withResolvers<void>();
  const observedSignals: (AbortSignal | undefined)[] = [];
  let calls = 0;
  io.render.mockImplementation(
    async (
      _candidate: unknown,
      options?: { output?: 'canvas2d' | 'gpu-surface'; signal?: AbortSignal }
    ) => {
      observedSignals.push(options?.signal);
      if (calls++ === 1) {
        render1Entered.resolve();
        await render1Gate.promise;
      }
      return options?.output === 'gpu-surface' ? gpuSurfaceLease() : canvasLease();
    }
  );

  const owner = await open(args);
  const candidates = [...iteratePresentationCandidates(args.plan)];

  // Completed render removes its requestSignal listener so a later abort on that signal does not dispose the owner.
  const completedSignalController = new AbortController();
  const initial = await owner.render(candidates[0]!, completedSignalController.signal);
  expect(observedSignals[0]).toBe(completedSignalController.signal);
  completedSignalController.abort(new Error('late-unrelated-abort'));
  expect(io.mainDispose).not.toHaveBeenCalled();
  expect(io.gpuDispose).not.toHaveBeenCalled();
  expect(io.outputRelease).not.toHaveBeenCalled();

  // In-flight future render receives child requestSignal; aborting it cancels future work while active lease survives.
  const childController = new AbortController();
  const consumerError = new Error('encode-0-failed');
  const pendingFuture = owner.render(candidates[1]!, childController.signal);
  try {
    await render1Entered.promise;
    expect(observedSignals[1]).toBe(childController.signal);
    expect(observedSignals[1]?.aborted).toBe(false);

    childController.abort(consumerError);
    expect(observedSignals[1]?.aborted).toBe(true);
    expect(observedSignals[1]?.reason).toBe(consumerError);
    expect(io.mainDispose).not.toHaveBeenCalled();
    expect(io.gpuDispose).not.toHaveBeenCalled();
    expect(io.outputRelease).not.toHaveBeenCalled();

    render1Gate.resolve();
    await expect(pendingFuture).rejects.toBe(consumerError);
  } finally {
    render1Gate.resolve();
  }

  // Late future output is released once, while active previous lease keeps owner alive until release.
  expect(io.outputRelease).toHaveBeenCalledOnce();
  expect(io.mainDispose).not.toHaveBeenCalled();
  expect(io.gpuDispose).not.toHaveBeenCalled();

  initial.release();
  initial.release();
  expect(io.outputRelease).toHaveBeenCalledTimes(2);
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.gpuDispose).toHaveBeenCalledOnce();
});

type ParallelRendererInput = PipelineRendererInput & {
  maximumInFlight?: 1 | 2;
};

async function flushPresentationRenderMicrotasks(ticks = 48) {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

function observeRenderSettlement<T>(
  promise: Promise<T>
): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  return promise.then(
    (value) => ({ ok: true as const, value }),
    (error) => ({ ok: false as const, error })
  );
}

it('runs two concurrent direct gpu-surface main renders and enforces three-surface budget', async () => {
  const args = fixture(false, false) as ParallelRendererInput;
  args.settings.fadeIn.enabled = false;
  args.settings.fadeOut.enabled = false;
  const planned = planReviewPresentationSequence({
    settings: args.settings,
    mainDuration: 1,
    fragmentOffset: 7,
    includeBookends: false,
    rate: args.plan.rate,
  });
  if (!planned.ok) throw new Error('Invalid fixture');
  args.plan = planned.plan;
  args.renderer = 'gpu';
  args.allowDirectGpuOutput = true;
  args.maximumLeasedFrames = 2;
  args.maximumInFlight = 2;

  const render1Entered = Promise.withResolvers<void>();
  const render1Gate = Promise.withResolvers<void>();
  const render2Entered = Promise.withResolvers<void>();
  const render2Gate = Promise.withResolvers<void>();
  let calls = 0;
  let activeMainRenders = 0;
  let peakMainRenders = 0;
  io.render.mockImplementation(
    async (_candidate: unknown, options?: { output?: 'canvas2d' | 'gpu-surface' }) => {
      const index = calls++;
      activeMainRenders += 1;
      peakMainRenders = Math.max(peakMainRenders, activeMainRenders);
      try {
        if (index === 1) {
          render1Entered.resolve();
          await render1Gate.promise;
        } else if (index === 2) {
          render2Entered.resolve();
          await render2Gate.promise;
        }
        return options?.output === 'gpu-surface' ? gpuSurfaceLease() : canvasLease();
      } finally {
        activeMainRenders -= 1;
      }
    }
  );

  const owner = await open(args);
  const candidates = [...iteratePresentationCandidates(args.plan)];
  const frame0 = await owner.render(candidates[0]!);
  const s1 = observeRenderSettlement(owner.render(candidates[1]!));
  const s2 = observeRenderSettlement(owner.render(candidates[2]!));
  let s3:
    | ReturnType<typeof observeRenderSettlement<Awaited<ReturnType<typeof owner.render>>>>
    | undefined;

  let twoInFlightWith1Leased = false;
  let thirdEnteredWhileBudgetFull = false;
  let retiredWhileActive = false;
  let retiredWhileFrame0Held = false;
  try {
    await render1Entered.promise;
    await Promise.race([render2Entered.promise, s2, flushPresentationRenderMicrotasks()]);
    twoInFlightWith1Leased = activeMainRenders === 2;

    s3 = observeRenderSettlement(owner.render(candidates[3]!));
    await flushPresentationRenderMicrotasks(16);
    thirdEnteredWhileBudgetFull = activeMainRenders > 2 || calls > 3;

    owner.dispose();
    await flushPresentationRenderMicrotasks(16);
    retiredWhileActive =
      io.mainDispose.mock.calls.length > 0 || io.gpuDispose.mock.calls.length > 0;

    render1Gate.resolve();
    render2Gate.resolve();
    const [r1, r2, r3] = await Promise.all([s1, s2, s3]);
    if (r1.ok) r1.value.release();
    if (r2.ok) r2.value.release();
    if (r3.ok) r3.value.release();
    await flushPresentationRenderMicrotasks(16);
    retiredWhileFrame0Held =
      io.mainDispose.mock.calls.length > 0 || io.gpuDispose.mock.calls.length > 0;

    frame0.release();
    await flushPresentationRenderMicrotasks(16);
  } finally {
    render1Gate.resolve();
    render2Gate.resolve();
    frame0.release();
    owner.dispose();
  }

  expect(io.main).toHaveBeenCalledWith(
    expect.objectContaining({ maximumLeasedFrames: 2, maximumInFlight: 2 })
  );
  expect(twoInFlightWith1Leased).toBe(true);
  expect(peakMainRenders).toBe(2);
  expect(thirdEnteredWhileBudgetFull).toBe(false);
  expect(retiredWhileActive).toBe(false);
  expect(retiredWhileFrame0Held).toBe(false);
  expect(io.mainDispose).toHaveBeenCalledOnce();
  expect(io.gpuDispose).toHaveBeenCalledOnce();
});

it.each(['intro-bookend', 'dissolve-join', 'fade-color'] as const)(
  'drains active direct gpu main render before %s frame',
  async (exclusiveKind) => {
    const args = fixture(true, true) as ParallelRendererInput;
    args.renderer = 'gpu';
    args.allowDirectGpuOutput = true;
    args.maximumLeasedFrames = 2;
    args.maximumInFlight = 2;
    args.main.index.duration = 1.5;
    args.main.index.boundaries = [0, 1.5];
    args.settings.fadeIn = { enabled: true, duration: 1 };
    args.settings.fadeOut = { enabled: true, duration: 0.5 };
    args.settings.introTransition = { type: 'dissolve', before: 0.25, after: 0.25 };
    args.settings.outroTransition = {
      type: 'fade-black',
      before: 0.5,
      after: 0.25,
      color: '#ffffff',
    };
    const planned = planReviewPresentationSequence({
      settings: args.settings,
      mainDuration: 1.5,
      fragmentOffset: 7,
      includeBookends: true,
      rate: { numerator: 4, denominator: 1 },
    });
    if (!planned.ok) throw new Error('Invalid mixed-path fixture');
    args.plan = planned.plan;

    const mainEntered = Promise.withResolvers<void>();
    const mainGate = Promise.withResolvers<void>();
    let mainCalls = 0;
    let activeMainRenders = 0;
    let peakMainRenders = 0;
    io.render.mockImplementation(
      async (_candidate: unknown, options?: { output?: 'canvas2d' | 'gpu-surface' }) => {
        const index = mainCalls++;
        activeMainRenders += 1;
        peakMainRenders = Math.max(peakMainRenders, activeMainRenders);
        try {
          if (index === 0) {
            mainEntered.resolve();
            await mainGate.promise;
          }
          return options?.output === 'gpu-surface' ? gpuSurfaceLease() : canvasLease();
        } finally {
          activeMainRenders -= 1;
        }
      }
    );

    const owner = await open(args);
    const candidates = [...iteratePresentationCandidates(args.plan)];
    const plainMain = candidates[4]!;
    const exclusiveCandidate =
      exclusiveKind === 'intro-bookend'
        ? candidates[0]!
        : exclusiveKind === 'dissolve-join'
          ? candidates[2]!
          : candidates[7]!;

    const sMain = observeRenderSettlement(owner.render(plainMain));
    let sExclusive:
      | ReturnType<typeof observeRenderSettlement<Awaited<ReturnType<typeof owner.render>>>>
      | undefined;
    let exclusiveStartedWhileMainActive = false;
    let rMain: Awaited<typeof sMain> | undefined;
    let rExclusive: Awaited<typeof sMain> | undefined;
    try {
      await mainEntered.promise;
      sExclusive = observeRenderSettlement(owner.render(exclusiveCandidate));
      await flushPresentationRenderMicrotasks();
      exclusiveStartedWhileMainActive =
        mainCalls > 1 || io.frame.mock.calls.length > 0 || io.gpuRender.mock.calls.length > 0;

      mainGate.resolve();
      rMain = await sMain;
      rExclusive = await sExclusive;
    } finally {
      mainGate.resolve();
      const settledMain = rMain ?? (await sMain);
      const settledExclusive = rExclusive ?? (sExclusive ? await sExclusive : undefined);
      if (settledMain.ok) settledMain.value.release();
      if (settledExclusive?.ok) settledExclusive.value.release();
      owner.dispose();
    }

    expect(exclusiveStartedWhileMainActive).toBe(false);
    expect(peakMainRenders).toBe(1);
    expect(rMain?.ok).toBe(true);
    expect(rExclusive?.ok).toBe(true);
  }
);
