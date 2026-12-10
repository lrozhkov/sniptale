import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { parseAnimationTemplateSource } from '@sniptale/runtime-contracts/animation-template';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { writeReviewPresentationFrames } from './render-presentation-export';
import type { writeReviewFrames } from './render-export';
import type { ReviewPresentationRendererInput } from './presentation-render';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { createNewWorkspacePresentationSettings } from '../../features/video/review/advanced/presentation';
import { planPresentationPreview } from '../../features/video/review/presentation-preview';
import { planReviewPresentationSequence } from '../../features/video/review/presentation-sequence';
import { parseReviewProvenance } from '../../features/video/review/provenance';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { createReviewExportDiagnostics } from './export-diagnostics';

const FRAME_SOURCE = readFileSync(
  'apps/extension/public/video-effects/animations/frame.sniptale-animation.json',
  'utf8'
);
const FRAME_DOCUMENT = parseAnimationTemplateSource(FRAME_SOURCE);
if (!FRAME_DOCUMENT.ok) throw new Error('Expected valid shipped frame animation.');
const FRAME_HASH = createHash('sha256').update(FRAME_SOURCE).digest('hex');
const FRAME_SNAPSHOT = {
  id: `effect:${FRAME_HASH}`,
  schemaVersion: 'sniptale.animation.v1' as const,
  kind: 'standalone' as const,
  documentId: FRAME_DOCUMENT.template.id,
  sha256: FRAME_HASH,
  source: FRAME_SOURCE,
  retainedByteLength: Buffer.byteLength(FRAME_SOURCE),
  assets: [],
};
const io = vi.hoisted(() => ({
  open: vi.fn<(args: ReviewPresentationRendererInput) => Promise<unknown>>(),
  render:
    vi.fn<
      Awaited<
        ReturnType<typeof import('./presentation-render').createReviewPresentationRenderer>
      >['render']
    >(),
  release: vi.fn(),
  rendererDispose: vi.fn(),
  probe: vi.fn(),
  encoder: vi.fn(),
  audioAdd: vi.fn(),
  audioFinish: vi.fn(),
  audioDispose: vi.fn(),
  audioReturn: vi.fn(),
  media: vi.fn(),
  videoAdd: vi.fn(),
  videoClose: vi.fn(),
  start: vi.fn(),
  finalize: vi.fn(),
  cancel: vi.fn(),
  supported: vi.fn(),
  events: [] as string[],
  samples: [] as { timestamp: number; duration: number; close: ReturnType<typeof vi.fn> }[],
  audioClones: [] as { timestamp: number; close: ReturnType<typeof vi.fn> }[],
  audioSamples: [] as {
    timestamp: number;
    numberOfFrames: number;
    sampleRate: number;
    close: ReturnType<typeof vi.fn>;
  }[],
}));
vi.mock('mediabunny', async (original) => ({
  ...(await original<typeof import('mediabunny')>()),
  VideoSample: class {
    timestamp: number;
    duration: number;
    close = vi.fn();
    constructor(_source: unknown, options: { timestamp: number; duration: number }) {
      this.timestamp = options.timestamp;
      this.duration = options.duration;
      io.samples.push(this);
    }
  },
}));
vi.mock('./media-index', async (original) => ({
  ...(await original<typeof import('./media-index')>()),
  supportedReviewVideoCodecs: io.supported,
}));
vi.mock('./presentation-render', () => ({ createReviewPresentationRenderer: io.open }));
vi.mock('./presentation-audio', () => ({
  probePresentationAudio: io.probe,
  async *renderPresentationAudio(args: {
    plan: { segments: { audioEnd: number }[] };
    window?: { start: number; end: number };
  }) {
    try {
      const end = args.window?.end ?? args.plan.segments.at(-1)!.audioEnd;
      for (let start = args.window?.start ?? 0; start < end; start += 48000) {
        const sample = {
          timestamp: start / 48000,
          numberOfFrames: Math.min(48000, end - start),
          sampleRate: 48000,
          close: vi.fn(),
          clone() {
            const cloned = {
              ...sample,
              close: vi.fn(),
              setTimestamp(value: number) {
                cloned.timestamp = value;
              },
            };
            io.audioClones.push(cloned);
            return cloned;
          },
        };
        io.audioSamples.push(sample);
        try {
          yield sample;
        } finally {
          sample.close();
        }
      }
    } finally {
      io.audioReturn();
    }
  },
}));
vi.mock('./processed-audio-encoder', () => ({ createPresentationAudioEncoder: io.encoder }));
vi.mock('./media-output', () => ({ createReviewMediaOutput: io.media }));

type Args = Parameters<typeof writeReviewFrames>[0];
function fixture(): Args {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  const settings = createNewWorkspacePresentationSettings();
  settings.intro = {
    mode: 'image',
    image: {
      assetId: 'intro-private',
      width: 100,
      height: 100,
      duration: 0.5,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  settings.outro = {
    mode: 'video',
    video: {
      assetId: 'outro-private',
      source: { width: 100, height: 100, duration: 2, size: 100, mimeType: 'video/mp4' },
      trim: { start: 1, end: 1.5 },
      audio: { muted: false, gain: 0.75 },
      fit: 'cover',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  advanced.presentation = settings;
  return {
    file: new Blob(['video']),
    index: {
      duration: 2.105,
      width: 320,
      height: 180,
      boundaries: [0, 2.105],
      videoCodec: 'avc',
      audioCodec: null,
      container: 'mp4',
      rotation: 0,
      frameRate: 30,
      processedVideoCodec: 'avc',
      outputCodecs: { mp4: ['avc'], webm: ['vp9'] },
    },
    edits: [],
    advanced,
    fragmentOffset: 0,
    writer: { writeAt: vi.fn(async () => undefined) },
    signal: new AbortController().signal,
    readProjectAsset: async () => null,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  io.events.length = io.samples.length = io.audioSamples.length = io.audioClones.length = 0;
  io.supported.mockResolvedValue(['avc', 'vp9']);
  io.render.mockImplementation(async () => ({
    canvas: {} as HTMLCanvasElement,
    context: {} as CanvasRenderingContext2D,
    release: io.release,
  }));
  io.rendererDispose.mockImplementation(() => {
    io.events.push('renderer-dispose');
  });
  io.open.mockImplementation(async () => ({
    render: io.render,
    dispose: io.rendererDispose,
    audioTracks: { main: null, intro: null, outro: null },
  }));
  io.probe.mockResolvedValue({ audible: false, multichannel: false, codec: null });
  io.audioAdd.mockImplementation(async (sample: { timestamp: number }) => {
    io.events.push(`audio:${sample.timestamp}`);
  });
  io.audioFinish.mockImplementation(async () => {
    io.events.push('audio-finish');
  });
  io.audioDispose.mockImplementation(() => {
    io.events.push('encoder-dispose');
  });
  io.audioReturn.mockImplementation(() => {
    io.events.push('audio-return');
  });
  io.encoder.mockImplementation((args: { frameCount: number }) => ({
    source: {},
    window: { kind: 'aac-mp4', sampleRate: 48000, frameCount: args.frameCount },
    add: io.audioAdd,
    finish: io.audioFinish,
    dispose: io.audioDispose,
  }));
  io.videoAdd.mockImplementation(async (sample: { timestamp: number }) => {
    io.events.push(`video:${sample.timestamp}`);
  });
  io.videoClose.mockImplementation(() => {
    io.events.push('video-close');
  });
  io.start.mockImplementation(async () => {
    io.events.push('start');
  });
  io.finalize.mockImplementation(async () => {
    io.events.push('finalize');
  });
  io.cancel.mockImplementation(async () => {
    io.events.push('cancel');
  });
  io.media.mockImplementation(() => ({
    output: { start: io.start, finalize: io.finalize, cancel: io.cancel },
    video: { kind: 'sample', source: { add: io.videoAdd, close: io.videoClose } },
    audio: null,
  }));
});
afterEach(() => vi.restoreAllMocks());

it('renders the complete rational sequence with explicit geometry and a partial final video sample', async () => {
  const args = fixture();
  args.captionTimeMap = buildReviewTimeMap(args.index.duration, []);
  args.effectSnapshots = [{ ...FRAME_SNAPSHOT }];
  args.advanced.annotationEffects = {
    enabled: true,
    instances: [
      {
        id: 'frame',
        snapshotId: FRAME_SNAPSHOT.id,
        enabled: true,
        start: 0,
        end: 2,
        attachment: 'content',
        transform: { x: 0, y: 0, width: 1, height: 1, rotation: 0 },
        controls: {},
        order: 0,
      },
    ],
  };
  args.index.frameRate = 30000 / 1001;
  const result = await writeReviewPresentationFrames(args);
  const opened: ReviewPresentationRendererInput = io.open.mock.calls[0]![0];
  expect(opened.renderer).toBe('gpu');
  expect([...opened.main.plannedCandidates!()]).toEqual(
    io.render.mock.calls.map(([frame]) => frame)
  );
  expect([...opened.main.plannedCandidates!()]).toEqual([...opened.main.plannedCandidates!()]);
  expect(result.resultDuration).toBe(3.105);
  expect(result.videoPackets).toBe(io.samples.length);
  expect(io.samples.at(-1)!.timestamp + io.samples.at(-1)!.duration).toBeCloseTo(3.105, 12);
  expect(io.open).toHaveBeenCalledWith(
    expect.objectContaining({
      plan: expect.objectContaining({ rate: { numerator: 30000, denominator: 1001 } }),
      main: expect.objectContaining({
        captionTimeMap: args.captionTimeMap,
        effectSnapshots: args.effectSnapshots,
        fps: 30000 / 1001,
        effective: expect.objectContaining({ annotationEffects: args.advanced.annotationEffects }),
        dimensions: {
          canonical: { width: 320, height: 180 },
          backing: { width: 320, height: 180 },
        },
      }),
    })
  );
  expect(io.media).toHaveBeenCalledWith(
    expect.objectContaining({
      omitAudio: true,
      sampleVideo: expect.objectContaining({ preserveFrameTiming: true }),
    })
  );
  expect(result.outputAudioCodec).toBeNull();
  expect(result.audioReencoded).toBe(false);
  expect(io.encoder).not.toHaveBeenCalled();
  expect(io.finalize).toHaveBeenCalledOnce();
  expect(io.release).toHaveBeenCalledTimes(io.samples.length);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it('uses actual bookend audio despite a silent primary index and interleaves bounded PCM with video', async () => {
  const args = fixture();
  const primary = { codec: 'aac' },
    outro = { codec: 'opus' };
  io.open.mockResolvedValue({
    render: io.render,
    dispose: io.rendererDispose,
    audioTracks: { main: primary, intro: null, outro },
  });
  io.probe.mockResolvedValue({ audible: true, multichannel: true, codec: 'aac' });
  const result = await writeReviewPresentationFrames(args);
  expect(io.probe).toHaveBeenCalledWith(
    expect.objectContaining({
      main: expect.objectContaining({ track: primary }),
      bookends: { outro: { track: outro, muted: false, gain: 0.75 } },
    }),
    'mp4'
  );
  expect(io.encoder).toHaveBeenCalledWith(
    expect.objectContaining({ codec: 'aac', frameCount: 149040 })
  );
  expect(io.media.mock.calls[0]![0].presentationAudio.window.frameCount).toBe(149040);
  const firstAudio = io.events.indexOf('audio:0'),
    firstVideo = io.events.indexOf('video:0'),
    secondAudio = io.events.indexOf('audio:1');
  expect(firstAudio).toBeLessThan(firstVideo);
  expect(firstVideo).toBeLessThan(secondAudio);
  expect(
    io.audioSamples.every(
      (sample) => sample.numberOfFrames <= 48000 && sample.close.mock.calls.length === 1
    )
  ).toBe(true);
  expect(result.audioReencoded).toBe(true);
  expect(result.outputAudioCodec).toBe('aac');
  expect(io.events.indexOf('audio-finish')).toBeLessThan(io.events.indexOf('finalize'));
});

it('does not let encoded packet padding change T and projects supplied base provenance to v2', async () => {
  const args = fixture();
  io.probe.mockResolvedValue({ audible: true, multichannel: false, codec: 'aac' });
  args.provenance = JSON.stringify({
    format: 'sniptale.video-edit.v1',
    timeUnit: 'seconds',
    source: {
      width: 320,
      height: 180,
      duration: 2.105,
      size: args.file.size,
      mimeType: 'video/mp4',
      filename: 'source.mp4',
    },
    revision: 1,
    exportedAt: 1,
    edits: [],
    audioReencoded: false,
  });
  io.audioFinish.mockImplementation(async () => {
    const callback = io.encoder.mock.calls[0]![0].onPacket;
    callback({ timestamp: 100, duration: 5 });
  });
  const result = await writeReviewPresentationFrames(args);
  expect(result.resultDuration).toBe(3.105);
  expect(result.audioPackets).toBe(1);
  const encoded = io.media.mock.calls[0]![0].provenance;
  expect(encoded).not.toContain('intro-private');
  expect(encoded).not.toContain('outro-private');
  expect(parseReviewProvenance(encoded)).toMatchObject({
    format: 'sniptale.video-edit.v2',
    audioReencoded: true,
    presentation: { baked: true, totalDurationUs: 3105000, includeBookends: true },
  });
});

it('frame-probes the full sequence clock without audio, encoder, muxer or positioned writes', async () => {
  const args = fixture();
  args.index.duration = 100;
  args.index.boundaries = [0, 100];
  const add = vi.fn(async () => undefined);
  args.frameProbe = { add };
  const result = await writeReviewPresentationFrames(args);
  expect(result.resultDuration).toBe(101);
  expect(result.videoPackets).toBeLessThan(3030);
  expect(add).toHaveBeenCalled();
  expect(io.probe).not.toHaveBeenCalled();
  expect(io.encoder).not.toHaveBeenCalled();
  expect(io.media).not.toHaveBeenCalled();
  expect(args.writer.writeAt).not.toHaveBeenCalled();
  expect(io.samples.some((sample) => sample.timestamp > 90)).toBe(true);
});

it('omits fragment bookends and visual/audio fades while retaining main clocks', async () => {
  const args = fixture();
  args.includeBookends = false;
  args.fragmentOffset = 4;
  const result = await writeReviewPresentationFrames(args);
  expect(result.resultDuration).toBe(2.105);
  const plan = io.open.mock.calls[0]![0].plan;
  expect(plan.segments).toHaveLength(1);
  expect(plan.segments[0]).toMatchObject({ content: { kind: 'main', fragmentOffset: 4 } });
  expect(plan.visualEnvelope).toMatchObject({ fadeIn: 0, fadeOut: 0 });
  expect(plan.audioEnvelope).toMatchObject({ fadeIn: 0, fadeOut: 0 });
});

it('rejects audible media without an admitted output codec before muxing', async () => {
  io.probe.mockResolvedValue({ audible: true, multichannel: false, codec: null });
  await expect(writeReviewPresentationFrames(fixture())).rejects.toMatchObject({
    reasons: ['audio-encoder'],
  });
  expect(io.media).not.toHaveBeenCalled();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
});

it('keeps native audio encoder setup refusal classified before mux creation', async () => {
  io.probe.mockResolvedValue({ audible: true, multichannel: false, codec: 'aac' });
  const cause = new Error('private native configure refusal');
  io.encoder.mockImplementationOnce(() => {
    throw cause;
  });
  const summary = vi.fn();
  const attempt = createReviewExportDiagnostics(
    { destination: 'gallery', route: 'presentation' },
    summary
  );
  const error = await attempt
    .phase('compose', () => writeReviewPresentationFrames(fixture()))
    .catch((value: unknown) => value);
  expect(error).toMatchObject({ stage: 'encode', cause });
  attempt.reportFailure(error);
  expect(summary).toHaveBeenCalledExactlyOnceWith(
    'export outcome=failed route=presentation destination=gallery stage=encode code=encode-failed'
  );
  expect(io.media).not.toHaveBeenCalled();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
});

it.each(['audio', 'video', 'finalize'] as const)(
  'cleans encoder, output and renderer after %s failure',
  async (stage) => {
    io.probe.mockResolvedValue({ audible: true, multichannel: false, codec: 'aac' });
    if (stage === 'audio') io.audioAdd.mockRejectedValueOnce(new Error('Audio failed'));
    if (stage === 'video') io.videoAdd.mockRejectedValueOnce(new Error('Video failed'));
    if (stage === 'finalize') io.finalize.mockRejectedValueOnce(new Error('Finalize failed'));
    const failed = writeReviewPresentationFrames(fixture());
    await expect(failed).rejects.toThrow('failed');
    await expect(failed).rejects.toMatchObject({
      stage: stage === 'finalize' ? 'mux-finalize' : 'encode',
    });
    expect(io.events.indexOf('encoder-dispose')).toBeLessThan(io.events.indexOf('cancel'));
    expect(io.events.indexOf('cancel')).toBeLessThan(io.events.indexOf('renderer-dispose'));
    expect(io.audioDispose).toHaveBeenCalledOnce();
    expect(io.rendererDispose).toHaveBeenCalledOnce();
    expect(io.audioSamples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  }
);

it('stops video submission when cancellation occurs during bounded audio encoding', async () => {
  const args = fixture();
  const controller = new AbortController();
  args.signal = controller.signal;
  io.probe.mockResolvedValue({ audible: true, multichannel: false, codec: 'aac' });
  io.audioAdd.mockImplementation(async () => {
    controller.abort();
  });
  await expect(writeReviewPresentationFrames(args)).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.videoAdd).not.toHaveBeenCalled();
  expect(io.cancel).toHaveBeenCalledOnce();
  expect(io.audioSamples[0]!.close).toHaveBeenCalledOnce();
  expect(io.render.mock.calls.length).toBeGreaterThanOrEqual(1);
  expect(io.render.mock.calls.length).toBeLessThanOrEqual(3);
  expect(io.release).toHaveBeenCalledTimes(io.render.mock.calls.length);
});

it('refuses missing native video capability and malformed provenance', async () => {
  io.supported.mockResolvedValueOnce([]);
  await expect(writeReviewPresentationFrames(fixture())).rejects.toMatchObject({
    reasons: ['video-encoder'],
  });
  expect(io.open).not.toHaveBeenCalled();
  const args = fixture();
  args.provenance = 'untrusted';
  await expect(writeReviewPresentationFrames(args)).rejects.toThrow('provenance');
  expect(io.rendererDispose).toHaveBeenCalledOnce();
});

function endingPreview(args: Args) {
  const planned = planReviewPresentationSequence({
    settings: args.advanced.presentation!,
    mainDuration: args.index.duration,
    fragmentOffset: args.fragmentOffset,
    includeBookends: true,
    rate: { numerator: args.index.frameRate!, denominator: 1 },
  });
  if (!planned.ok) throw new Error('Expected sequence');
  const selection = planPresentationPreview({
    sequence: planned.plan,
    edge: 'ending',
    width: args.index.width!,
    height: args.index.height!,
    preferences: { frameRate: '24', rasterPreset: 'current' },
  });
  return {
    window: selection.windows.find((window) => window.name === 'end')!,
    backing: { width: selection.width, height: selection.height },
  };
}
it('renders a bounded late window with original mappings and rebased container audio/video', async () => {
  const args = fixture();
  args.index.duration = 3600;
  args.index.width = 1920;
  args.index.height = 1080;
  args.index.frameRate = 60;
  const preview = { ...endingPreview(args), renderer: 'gpu' as const };
  io.probe.mockResolvedValue({ audible: true, multichannel: false, codec: 'aac' });
  const receipt = await writeReviewPresentationFrames(args, preview);
  const opened: ReviewPresentationRendererInput = io.open.mock.calls[0]![0];
  expect(opened.renderer).toBe('gpu');
  expect([...opened.main.plannedCandidates!()]).toEqual(
    io.render.mock.calls.map(([frame]) => frame)
  );
  expect(receipt.resultDuration).toBe((preview.window.endUs - preview.window.startUs) / 1e6);
  expect(opened).not.toHaveProperty('dimensions');
  expect(io.open.mock.calls[0]![0].main.dimensions).toEqual({
    canonical: { width: 1920, height: 1080 },
    backing: { width: 640, height: 360 },
  });
  expect(io.probe.mock.calls[0]![0].window).toEqual({
    start: preview.window.audioStart,
    end: preview.window.audioEnd,
  });
  expect(io.encoder.mock.calls[0]![0].frameCount).toBe(
    preview.window.audioEnd - preview.window.audioStart
  );
  expect(io.samples[0]!.timestamp).toBe(0);
  expect(io.samples.length).toBeLessThanOrEqual(91);
  expect(io.samples.at(-1)!.timestamp + io.samples.at(-1)!.duration).toBeCloseTo(
    receipt.resultDuration,
    6
  );
  expect(io.render.mock.calls[0]![0].timestampUs).toBe(preview.window.startUs);
  expect(io.render.mock.calls.at(-1)![0].retainEndpoint).toBe(true);
  expect(io.audioSamples[0]!.timestamp).toBe(preview.window.audioStart / 48000);
  expect(io.audioClones[0]!.timestamp).toBe(0);
  expect(io.audioSamples.length).toBeLessThanOrEqual(3);
  expect(io.audioSamples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(io.audioClones.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(io.media.mock.calls[0]![0].sampleVideo.frameRate).toBe(30);
});
it('omits preview provenance and closes the borrowed and cloned audio on cancellation', async () => {
  const args = fixture();
  args.index.duration = 10;
  args.provenance = 'not-published-metadata';
  const controller = new AbortController();
  args.signal = controller.signal;
  io.probe.mockResolvedValue({ audible: true, multichannel: false, codec: 'aac' });
  io.audioAdd.mockImplementationOnce(async () => controller.abort());
  await expect(writeReviewPresentationFrames(args, endingPreview(args))).rejects.toThrow();
  expect(io.media.mock.calls[0]![0]).not.toHaveProperty('provenance');
  expect(io.audioClones[0]!.close).toHaveBeenCalledOnce();
  expect(io.audioSamples[0]!.close).toHaveBeenCalledOnce();
  expect(io.videoAdd).not.toHaveBeenCalled();
  expect(io.cancel).toHaveBeenCalledOnce();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
});
it('rejects stale preview candidate geometry and oversized raster before opening resources', async () => {
  const args = fixture();
  const preview = endingPreview(args);
  await expect(
    writeReviewPresentationFrames(args, { ...preview, backing: { width: 641, height: 360 } })
  ).rejects.toThrow('Invalid');
  const frames = preview.window.frames.map((frame, index) =>
    index === 0 ? { ...frame, sequenceDurationUs: 1 } : frame
  );
  await expect(
    writeReviewPresentationFrames(args, { ...preview, window: { ...preview.window, frames } })
  ).rejects.toThrow('does not match');
  expect(io.open).not.toHaveBeenCalled();
});

it('cancels pending presentation video admission before awaiting its rejection', async () => {
  const args = fixture();
  const controller = new AbortController();
  args.signal = controller.signal;
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<void>();
  io.videoAdd.mockImplementationOnce(async () => {
    entered.resolve();
    await pending.promise;
  });
  io.cancel.mockImplementation(async () => pending.reject(controller.signal.reason));
  const rendering = writeReviewPresentationFrames(args);
  const rejected = expect(rendering).rejects.toMatchObject({ name: 'AbortError' });
  try {
    await entered.promise;
    controller.abort();
    expect(io.cancel).toHaveBeenCalledOnce();
  } finally {
    pending.reject(controller.signal.reason);
    await rejected;
  }
  expect(io.render.mock.calls.length).toBeGreaterThanOrEqual(1);
  expect(io.render.mock.calls.length).toBeLessThanOrEqual(3);
  expect(io.release).toHaveBeenCalledTimes(io.render.mock.calls.length);
  expect(io.rendererDispose).toHaveBeenCalledOnce();
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
});

it('releases presentation output acquired during abort before starting it', async () => {
  const args = fixture();
  const controller = new AbortController();
  args.signal = controller.signal;
  const createOutput = io.media.getMockImplementation()!;
  io.media.mockImplementationOnce((input) => {
    const tracks = createOutput(input);
    controller.abort();
    return tracks;
  });
  await expect(writeReviewPresentationFrames(args)).rejects.toMatchObject({ name: 'AbortError' });
  expect(io.cancel).toHaveBeenCalledOnce();
  expect(io.start).not.toHaveBeenCalled();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
});

it('admits only the sparse probe candidates to the repeatable decoder schedule', async () => {
  const args = fixture();
  args.index.duration = 100;
  args.frameProbe = { add: vi.fn(async () => {}) };
  await writeReviewPresentationFrames(args);
  const opened: ReviewPresentationRendererInput = io.open.mock.calls[0]![0];
  const planned = [...opened.main.plannedCandidates!()];
  expect(planned).toEqual(io.render.mock.calls.map(([frame]) => frame));
  expect(planned.length).toBeGreaterThan(0);
  expect(planned.length).toBeLessThanOrEqual(135);
  expect(io.media).not.toHaveBeenCalled();
});

it('uses the supplied probe windows for both presentation decoding and rendering', async () => {
  const args = fixture();
  args.index.duration = 100;
  const frameProbe = { windows: [{ start: 2, end: 2.2 }], add: vi.fn(async () => {}) };
  args.frameProbe = frameProbe;
  await writeReviewPresentationFrames(args);
  const opened: ReviewPresentationRendererInput = io.open.mock.calls[0]![0];
  const planned = [...opened.main.plannedCandidates!()];
  expect(planned).toEqual(io.render.mock.calls.map(([frame]) => frame));
  expect(planned.length).toBeGreaterThan(0);
  expect(planned.length).toBe(6);
  expect(io.media).not.toHaveBeenCalled();
});

it('uses the shared GPU backend preference for full presentation export', async () => {
  await writeReviewPresentationFrames(fixture());
  expect(io.open.mock.calls[0]![0].renderer).toBe('gpu');
});

type Stage2OpenedRendererInput = ReviewPresentationRendererInput & {
  allowDirectGpuOutput?: boolean;
};

it('enables preparedScene and gpu-surface output for CFR presentation export with mixed frames', async () => {
  const args = fixture();
  const mainCanvas = { width: 320, height: 180, kind: 'gpu-main' } as unknown as HTMLCanvasElement;
  const bookendCanvas = {
    width: 320,
    height: 180,
    kind: 'canvas2d-bookend',
  } as unknown as HTMLCanvasElement;
  io.render.mockImplementation(async (candidate) => {
    if (candidate.segment === 'main') {
      return {
        canvas: mainCanvas,
        outputKind: 'gpu-surface' as const,
        release: io.release,
      } as unknown as Awaited<ReturnType<typeof io.render>>;
    }
    return {
      canvas: bookendCanvas,
      context: {} as CanvasRenderingContext2D,
      outputKind: 'canvas2d' as const,
      release: io.release,
    } as unknown as Awaited<ReturnType<typeof io.render>>;
  });

  const result = await writeReviewPresentationFrames(args);
  const opened = io.open.mock.calls[0]![0] as Stage2OpenedRendererInput;
  expect(opened.renderer).toBe('gpu');
  expect(opened.allowDirectGpuOutput).toBe(true);
  expect(opened.main.preparedScene).toBe(true);
  expect(result.resultDuration).toBe(3.105);
  expect(result.videoPackets).toBe(io.samples.length);
  expect(io.samples.at(-1)!.timestamp + io.samples.at(-1)!.duration).toBeCloseTo(3.105, 12);
  expect(io.release).toHaveBeenCalledTimes(io.samples.length);
  expect(io.samples.every((sample) => sample.close.mock.calls.length === 1)).toBe(true);
  expect(io.finalize).toHaveBeenCalledOnce();
  expect(io.rendererDispose).toHaveBeenCalledOnce();
});

it('keeps adaptive and detailEnhancement exports off gpu-surface while enabling sparse probes', async () => {
  // Adaptive export must disable direct gpu-surface output so 2D comparison contexts remain available.
  const adaptiveArgs = fixture();
  adaptiveArgs.index.duration = 0.2;
  adaptiveArgs.index.boundaries = [0, 0.2];
  adaptiveArgs.renderSettings = { frameRate: 60, frameRateMode: 'adaptive' };
  const adaptiveCanvas = { width: 1, height: 1, pixels: new Uint8Array([1, 2, 3, 255]) };
  io.render.mockImplementation(async () => ({
    canvas: adaptiveCanvas as unknown as HTMLCanvasElement,
    context: { canvas: adaptiveCanvas } as unknown as CanvasRenderingContext2D,
    release: io.release,
  }));
  vi.stubGlobal(
    'VideoFrame',
    class FakeAdaptiveFrame {
      readonly pixels: Uint8Array;
      close = vi.fn();
      constructor(source: { pixels: Uint8Array }) {
        this.pixels = source.pixels.slice();
      }
      async copyTo(target: Uint8Array) {
        target.set(this.pixels);
      }
      clone() {
        return new FakeAdaptiveFrame(this);
      }
    }
  );
  try {
    await writeReviewPresentationFrames(adaptiveArgs);
    const adaptiveOpened = io.open.mock.calls[0]![0] as Stage2OpenedRendererInput;
    expect(adaptiveOpened.allowDirectGpuOutput).not.toBe(true);
    expect(adaptiveOpened.main.preparedScene).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }

  // Detail enhancement must disable both preparedScene and direct gpu-surface output.
  io.open.mockClear();
  const enhancedArgs = fixture();
  enhancedArgs.index.duration = 0.2;
  enhancedArgs.index.boundaries = [0, 0.2];
  enhancedArgs.renderSettings = { frameRate: 0, detailEnhancement: 'bicubic-sharpen' };
  await writeReviewPresentationFrames(enhancedArgs);
  const enhancedOpened = io.open.mock.calls[0]![0] as Stage2OpenedRendererInput;
  expect(enhancedOpened.main.exportEnhancer).toBeDefined();
  expect(enhancedOpened.main.preparedScene).not.toBe(true);
  expect(enhancedOpened.allowDirectGpuOutput).not.toBe(true);

  // Sparse CFR frame probe without detail enhancement is eligible for preparedScene and direct gpu-surface.
  io.open.mockClear();
  const probeArgs = fixture();
  probeArgs.frameProbe = { add: vi.fn(async () => undefined) };
  await writeReviewPresentationFrames(probeArgs);
  const probeOpened = io.open.mock.calls[0]![0] as Stage2OpenedRendererInput;
  expect(probeOpened.main.preparedScene).toBe(true);
  expect(probeOpened.allowDirectGpuOutput).toBe(true);
});

async function flushPresentationExportMicrotasks(ticks = 8) {
  for (let i = 0; i < ticks; i += 1) await Promise.resolve();
}

type PipelineOpenedRendererInput = Stage2OpenedRendererInput & {
  maximumLeasedFrames?: 1 | 2;
  maximumInFlight?: 1 | 2;
};

it('overlaps up to two presentation renders while audio drain blocks CFR export', async () => {
  const args = fixture();
  args.index.duration = 0.2;
  args.index.boundaries = [0, 0.2];
  args.includeBookends = false;
  io.probe.mockResolvedValue({ audible: true, multichannel: false, codec: 'aac' });

  const audio0Entered = Promise.withResolvers<void>();
  const audio0Gate = Promise.withResolvers<void>();
  let audioCalls = 0;
  io.audioAdd.mockImplementation(async () => {
    if (audioCalls++ === 0) {
      audio0Entered.resolve();
      await audio0Gate.promise;
    }
  });

  let activeLeases = 0;
  let peakLeases = 0;
  const renderTicks: number[] = [];
  const releases: ReturnType<typeof vi.fn>[] = [];
  io.render.mockImplementation(async (candidate) => {
    renderTicks.push(candidate.tick);
    activeLeases += 1;
    peakLeases = Math.max(peakLeases, activeLeases);
    const release = vi.fn(() => {
      activeLeases -= 1;
    });
    releases.push(release);
    return {
      canvas: { width: 320, height: 180 } as HTMLCanvasElement,
      outputKind: 'gpu-surface' as const,
      release,
    } as unknown as Awaited<ReturnType<typeof io.render>>;
  });

  let startedNextDuringAudioDrain = false;
  let startedThirdDuringAudioDrain = false;
  let startedFourthDuringAudioDrain = false;
  const running = writeReviewPresentationFrames(args);
  try {
    await audio0Entered.promise;
    await flushPresentationExportMicrotasks();
    startedNextDuringAudioDrain = renderTicks.length >= 2;
    startedThirdDuringAudioDrain = renderTicks.length >= 3;
    startedFourthDuringAudioDrain = renderTicks.length >= 4;
  } finally {
    audio0Gate.resolve();
  }
  const receipt = await running;

  const opened = io.open.mock.calls[0]?.[0] as PipelineOpenedRendererInput;
  expect(opened.maximumLeasedFrames).toBe(2);
  expect(opened.maximumInFlight).toBe(2);
  expect(startedNextDuringAudioDrain).toBe(true);
  expect(startedThirdDuringAudioDrain).toBe(true);
  expect(startedFourthDuringAudioDrain).toBe(false);
  expect(peakLeases).toBeLessThanOrEqual(3);
  expect(activeLeases).toBe(0);
  expect(receipt.videoPackets).toBe(io.samples.length);
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it('keeps adaptive, frameProbe, preview and detailEnhancement presentation exports serial', async () => {
  const assertSerialMode = async (
    runCase: (gate: {
      entered: ReturnType<typeof Promise.withResolvers<void>>;
      release: ReturnType<typeof Promise.withResolvers<void>>;
    }) => Promise<unknown>
  ) => {
    io.open.mockClear();
    io.render.mockClear();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let startedNextWhileBlocked = false;
    try {
      const pending = runCase({ entered, release });
      await Promise.race([entered.promise, pending]);
      await flushPresentationExportMicrotasks();
      startedNextWhileBlocked = io.render.mock.calls.length > 1;
      release.resolve();
      await pending;
    } finally {
      release.resolve();
    }
    const opened = io.open.mock.calls[0]?.[0] as PipelineOpenedRendererInput;
    expect(opened.maximumLeasedFrames).not.toBe(2);
    expect(startedNextWhileBlocked).toBe(false);
  };

  // 1. Adaptive mode stays serial.
  const adaptiveCanvas = { width: 1, height: 1, pixels: new Uint8Array([1, 2, 3, 255]) };
  vi.stubGlobal(
    'VideoFrame',
    class FakeAdaptiveFrame {
      readonly pixels: Uint8Array;
      close = vi.fn();
      constructor(source: { pixels: Uint8Array }) {
        this.pixels = source.pixels.slice();
      }
      async copyTo(target: Uint8Array) {
        target.set(this.pixels);
      }
      clone() {
        return new FakeAdaptiveFrame(this);
      }
    }
  );
  try {
    await assertSerialMode(async ({ entered, release }) => {
      const args = fixture();
      args.index.duration = 0.2;
      args.index.boundaries = [0, 0.2];
      args.includeBookends = false;
      args.renderSettings = { frameRate: 60, frameRateMode: 'adaptive' };
      io.render.mockImplementation(async () => ({
        canvas: adaptiveCanvas as unknown as HTMLCanvasElement,
        context: { canvas: adaptiveCanvas } as unknown as CanvasRenderingContext2D,
        release: io.release,
      }));
      let adds = 0;
      io.videoAdd.mockImplementation(async () => {
        if (adds++ === 0) {
          entered.resolve();
          await release.promise;
        }
      });
      await writeReviewPresentationFrames(args);
    });
  } finally {
    vi.unstubAllGlobals();
  }

  // 2. Sparse frameProbe stays serial.
  await assertSerialMode(async ({ entered, release }) => {
    const args = fixture();
    args.index.duration = 0.2;
    args.index.boundaries = [0, 0.2];
    args.includeBookends = false;
    io.render.mockImplementation(async () => ({
      canvas: {} as HTMLCanvasElement,
      context: {} as CanvasRenderingContext2D,
      release: io.release,
    }));
    let adds = 0;
    args.frameProbe = {
      add: vi.fn(async () => {
        if (adds++ === 0) {
          entered.resolve();
          await release.promise;
        }
      }),
    };
    await writeReviewPresentationFrames(args);
  });

  // 3. Presentation preview stays serial.
  await assertSerialMode(async ({ entered, release }) => {
    const args = fixture();
    const preview = { ...endingPreview(args), renderer: 'gpu' as const };
    let adds = 0;
    io.videoAdd.mockImplementation(async () => {
      if (adds++ === 0) {
        entered.resolve();
        await release.promise;
      }
    });
    await writeReviewPresentationFrames(args, preview);
  });

  // 4. Detail enhancement stays serial.
  await assertSerialMode(async ({ entered, release }) => {
    const args = fixture();
    args.index.duration = 0.2;
    args.index.boundaries = [0, 0.2];
    args.includeBookends = false;
    args.renderSettings = { frameRate: 0, detailEnhancement: 'bicubic-sharpen' };
    let adds = 0;
    io.videoAdd.mockImplementation(async () => {
      if (adds++ === 0) {
        entered.resolve();
        await release.promise;
      }
    });
    await writeReviewPresentationFrames(args);
  });
});

it('passes maximumInFlight 2 for CFR GPU export and submits two renders before first finishes', async () => {
  const args = fixture();
  args.index.duration = 0.2;
  args.index.boundaries = [0, 0.2];
  args.includeBookends = false;

  const render0Entered = Promise.withResolvers<void>();
  const render0Gate = Promise.withResolvers<void>();
  const render1Entered = Promise.withResolvers<void>();
  const render1Gate = Promise.withResolvers<void>();
  let calls = 0;
  let activeRenders = 0;
  let peakRenders = 0;
  const renderTicks: number[] = [];
  const releases: ReturnType<typeof vi.fn>[] = [];

  io.render.mockImplementation(async (candidate) => {
    const index = calls++;
    renderTicks.push(candidate.tick);
    activeRenders += 1;
    peakRenders = Math.max(peakRenders, activeRenders);
    try {
      if (index === 0) {
        render0Entered.resolve();
        await render0Gate.promise;
      } else if (index === 1) {
        render1Entered.resolve();
        await render1Gate.promise;
      }
      const release = vi.fn();
      releases.push(release);
      return {
        canvas: { width: 320, height: 180 } as HTMLCanvasElement,
        outputKind: 'gpu-surface' as const,
        release,
      } as unknown as Awaited<ReturnType<typeof io.render>>;
    } finally {
      activeRenders -= 1;
    }
  });

  let bothSubmittedBefore0Done = false;
  const running = writeReviewPresentationFrames(args);
  try {
    await render0Entered.promise;
    await Promise.race([render1Entered.promise, flushPresentationExportMicrotasks(32)]);
    bothSubmittedBefore0Done = renderTicks.length >= 2 && peakRenders === 2;
  } finally {
    render0Gate.resolve();
    render1Gate.resolve();
  }
  const receipt = await running;

  const opened = io.open.mock.calls[0]?.[0] as PipelineOpenedRendererInput;
  expect(opened.maximumLeasedFrames).toBe(2);
  expect(opened.maximumInFlight).toBe(2);
  expect(bothSubmittedBefore0Done).toBe(true);
  expect(peakRenders).toBe(2);
  expect(receipt.videoPackets).toBe(io.samples.length);
  expect(releases.every((release) => release.mock.calls.length === 1)).toBe(true);
});

it('keeps adaptive, frameProbe, preview, and detailEnhancement at single-flight maximumInFlight', async () => {
  const assertSingleFlight = async (
    runCase: (gate: {
      entered: ReturnType<typeof Promise.withResolvers<void>>;
      release: ReturnType<typeof Promise.withResolvers<void>>;
    }) => Promise<unknown>
  ) => {
    io.open.mockClear();
    io.render.mockClear();
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    let startedSecondBeforeFirstDone = false;
    try {
      const pending = runCase({ entered, release });
      await Promise.race([entered.promise, pending]);
      await flushPresentationExportMicrotasks(32);
      startedSecondBeforeFirstDone = io.render.mock.calls.length > 1;
      release.resolve();
      await pending;
    } finally {
      release.resolve();
    }
    const opened = io.open.mock.calls[0]?.[0] as PipelineOpenedRendererInput;
    expect(opened.maximumInFlight).not.toBe(2);
    expect(startedSecondBeforeFirstDone).toBe(false);
  };

  // 1. Adaptive mode stays single-flight.
  const adaptiveCanvas = { width: 1, height: 1, pixels: new Uint8Array([1, 2, 3, 255]) };
  vi.stubGlobal(
    'VideoFrame',
    class FakeAdaptiveFrame {
      readonly pixels: Uint8Array;
      close = vi.fn();
      constructor(source: { pixels: Uint8Array }) {
        this.pixels = source.pixels.slice();
      }
      async copyTo(target: Uint8Array) {
        target.set(this.pixels);
      }
      clone() {
        return new FakeAdaptiveFrame(this);
      }
    }
  );
  try {
    await assertSingleFlight(async ({ entered, release }) => {
      const args = fixture();
      args.index.duration = 0.2;
      args.index.boundaries = [0, 0.2];
      args.includeBookends = false;
      args.renderSettings = { frameRate: 60, frameRateMode: 'adaptive' };
      let calls = 0;
      io.render.mockImplementation(async () => {
        if (calls++ === 0) {
          entered.resolve();
          await release.promise;
        }
        return {
          canvas: adaptiveCanvas as unknown as HTMLCanvasElement,
          context: { canvas: adaptiveCanvas } as unknown as CanvasRenderingContext2D,
          release: io.release,
        };
      });
      await writeReviewPresentationFrames(args);
    });
  } finally {
    vi.unstubAllGlobals();
  }

  // 2. Sparse frameProbe stays single-flight.
  await assertSingleFlight(async ({ entered, release }) => {
    const args = fixture();
    args.index.duration = 0.2;
    args.index.boundaries = [0, 0.2];
    args.includeBookends = false;
    let calls = 0;
    io.render.mockImplementation(async () => {
      if (calls++ === 0) {
        entered.resolve();
        await release.promise;
      }
      return {
        canvas: {} as HTMLCanvasElement,
        context: {} as CanvasRenderingContext2D,
        release: io.release,
      };
    });
    args.frameProbe = { add: vi.fn(async () => undefined) };
    await writeReviewPresentationFrames(args);
  });

  // 3. Presentation preview stays single-flight.
  await assertSingleFlight(async ({ entered, release }) => {
    const args = fixture();
    const preview = { ...endingPreview(args), renderer: 'gpu' as const };
    let calls = 0;
    io.render.mockImplementation(async () => {
      if (calls++ === 0) {
        entered.resolve();
        await release.promise;
      }
      return {
        canvas: {} as HTMLCanvasElement,
        context: {} as CanvasRenderingContext2D,
        release: io.release,
      };
    });
    await writeReviewPresentationFrames(args, preview);
  });

  // 4. Detail enhancement stays single-flight.
  await assertSingleFlight(async ({ entered, release }) => {
    const args = fixture();
    args.index.duration = 0.2;
    args.index.boundaries = [0, 0.2];
    args.includeBookends = false;
    args.renderSettings = { frameRate: 0, detailEnhancement: 'bicubic-sharpen' };
    let calls = 0;
    io.render.mockImplementation(async () => {
      if (calls++ === 0) {
        entered.resolve();
        await release.promise;
      }
      return {
        canvas: {} as HTMLCanvasElement,
        context: {} as CanvasRenderingContext2D,
        release: io.release,
      };
    });
    await writeReviewPresentationFrames(args);
  });
});
