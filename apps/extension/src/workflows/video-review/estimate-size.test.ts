import { afterEach, expect, it, vi } from 'vitest';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { videoExportSampleWindows } from '../../features/video/project/export/size-estimate';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
const mocks = vi.hoisted(() => ({ measure: vi.fn(), write: vi.fn() }));
vi.mock('./measure-export-size', () => ({ measureReviewExportSize: mocks.measure }));
vi.mock('./render-export', () => ({ writeReviewFrames: mocks.write }));
import { estimateReviewExportSize } from './estimate-size';
import type { measureReviewExportSize } from './measure-export-size';
afterEach(() => vi.resetAllMocks());
it('uses edited duration and selected fps while providing a sink that forbids writes', async () => {
  const close = vi.fn();
  mocks.write.mockImplementation(
    async (args: Parameters<typeof import('./render-export').writeReviewFrames>[0]) => {
      await args.frameProbe!.add({
        toVideoFrame: () => ({ close }),
      } as unknown as import('mediabunny').VideoSample);
    }
  );
  mocks.measure.mockImplementation(async (args: Parameters<typeof measureReviewExportSize>[0]) => {
    expect(args.profile).toMatchObject({
      width: 1904,
      height: 1064,
      fps: 30,
      codec: 'hevc',
      quality: 'HIGH',
    });
    expect(args.duration).toBe(8);
    expect(args.keyframeRate).toBe(5 / 8);
    expect(args.audioBitrate).toBe(0);
    await args.render(async () => undefined);
    return { bytes: 100, lowerBytes: 75, upperBytes: 135, sampledSeconds: 6 };
  });
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  await estimateReviewExportSize({
    file: new Blob(),
    index: {
      duration: 10,
      boundaries: [0, 10],
      container: 'mp4',
      videoCodec: 'avc',
      audioCodec: null,
      rotation: 0,
      width: 1904,
      height: 1064,
      frameRate: 40,
      outputCodecs: { mp4: ['hevc'], webm: [] },
    },
    edits: [{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }],
    advanced,
    fragmentOffset: 0,
    renderSettings: {
      format: 'mp4',
      codec: 'hevc',
      resolution: '1080P',
      quality: 'HIGH',
      frameRate: 30,
    },
    signal: new AbortController().signal,
    readProjectAsset: async () => null,
  });
  expect(mocks.write).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
  await expect(mocks.write.mock.calls[0]![0].writer.writeAt()).rejects.toThrow('must not write');
  expect(mocks.write.mock.calls[0]![0].frameProbe.add).toBeTypeOf('function');
});

function sourceFixture() {
  const advanced = createQuickEditAdvancedState();
  advanced.ui.mode = 'advanced';
  return {
    file: new Blob(),
    index: {
      duration: 2,
      boundaries: [0, 2],
      container: 'webm' as const,
      videoCodec: 'vp9' as const,
      audioCodec: null,
      rotation: 0 as const,
      width: 320,
      height: 180,
      frameRate: 30,
      outputCodecs: { mp4: [], webm: ['vp9' as const] },
    },
    edits: [],
    advanced,
    fragmentOffset: 0,
    signal: new AbortController().signal,
    readProjectAsset: async () => null,
  };
}
it.each([false, true])('accounts for added audio only when audible (muted=%s)', async (muted) => {
  const args = sourceFixture();
  args.advanced.ui.tracks.audio = true;
  args.advanced.audio.music = [
    {
      id: 'music',
      assetId: 'music',
      timelineStart: 0,
      sourceOffset: 0,
      duration: 2,
      volume: 1,
      muted,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  mocks.measure.mockImplementation(async (input: Parameters<typeof measureReviewExportSize>[0]) => {
    expect(input.audioBitrate).toBe(muted ? 0 : 128000);
    expect(input.profile.quality).toBe('HIGH');
  });
  await estimateReviewExportSize(args);
});
it('rejects an unavailable profile before rendering', async () => {
  const args = sourceFixture();
  args.index.outputCodecs.webm = [];
  await expect(estimateReviewExportSize(args)).rejects.toThrow('unavailable');
  expect(mocks.write).not.toHaveBeenCalled();
  expect(mocks.measure).not.toHaveBeenCalled();
});

it('estimates the full 60 fps profile', async () => {
  await estimateReviewExportSize({
    ...sourceFixture(),
    renderSettings: { frameRate: 60, quality: 'HIGH' },
  });
  expect(mocks.measure).toHaveBeenCalledWith(
    expect.objectContaining({ profile: expect.objectContaining({ fps: 60 }) })
  );
});

function presentationFixture() {
  const args = sourceFixture();
  const settings = createNeutralPresentationSettings();
  settings.intro = {
    mode: 'image',
    image: {
      assetId: 'intro',
      width: 320,
      height: 180,
      duration: 3,
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  settings.outro = {
    mode: 'video',
    video: {
      assetId: 'outro',
      source: { width: 320, height: 180, duration: 5, size: 100, mimeType: 'video/webm' },
      trim: { start: 1, end: 5 },
      audio: { muted: false, gain: 1 },
      fit: 'contain',
      fillColor: '#000000ff',
      crop: { panX: 0, panY: 0 },
    },
  };
  args.advanced.presentation = settings;
  return args;
}
it.each([
  { mode: 'advanced' as const, includeBookends: true, duration: 9, bitrate: 128000 },
  { mode: 'advanced' as const, includeBookends: false, duration: 2, bitrate: 0 },
  { mode: 'basic' as const, includeBookends: true, duration: 2, bitrate: 0 },
])(
  'uses complete sequence sampling for $mode include=$includeBookends',
  async ({ mode, includeBookends, duration, bitrate }) => {
    const args = presentationFixture();
    args.advanced.ui.mode = mode;
    mocks.measure.mockImplementation(
      async (input: Parameters<typeof measureReviewExportSize>[0]) => {
        expect(input.duration).toBe(duration);
        expect(input.windows).toEqual(videoExportSampleWindows(duration, 30));
        expect(input.audioBitrate).toBe(bitrate);
      }
    );
    await estimateReviewExportSize({ ...args, includeBookends });
  }
);
it.each([true, false])('does not budget inaudible bookend settings (muted=%s)', async (muted) => {
  const args = presentationFixture();
  const outro = args.advanced.presentation!.outro;
  if (outro.mode !== 'video') throw new Error('Expected video fixture');
  outro.video.audio = { muted, gain: muted ? 1 : 0 };
  mocks.measure.mockImplementation(async (input: Parameters<typeof measureReviewExportSize>[0]) => {
    expect(input.duration).toBe(9);
    expect(input.audioBitrate).toBe(0);
  });
  await estimateReviewExportSize(args);
});
it('rejects an unrepresentable sequence before measuring', async () => {
  const args = presentationFixture();
  args.index.duration = 0.000001;
  args.index.boundaries = [0, 0.000001];
  await expect(estimateReviewExportSize(args)).rejects.toThrow('represented');
  expect(mocks.measure).not.toHaveBeenCalled();
});

it.each([false, true])(
  'keeps retained alpha speech metadata processing-neutral on a silent main (basic=%s)',
  async (basic) => {
    const args = sourceFixture();
    args.advanced.ui.mode = basic ? 'basic' : 'advanced';
    args.advanced.audio.originalSpeech = {
      enabled: true,
      transcript: {
        version: 1,
        phrases: [],
        replacements: [
          {
            id: 'accepted',
            phraseId: 'p',
            start: 0,
            end: 2,
            duration: 1,
            enabled: true,
            originalVolume: 0,
            assetId: 'project-asset:accepted',
            revision: 0,
            text: 'accepted',
            textSignature: 'test',
            profile: { modelId: 'tts', voiceId: 'voice', responseFormat: 'wav' },
          },
        ],
      },
    };
    mocks.measure.mockImplementation(
      async (input: Parameters<typeof measureReviewExportSize>[0]) => {
        expect(input.audioBitrate).toBe(0);
        expect(input.duration).toBe(2);
      }
    );
    await estimateReviewExportSize(args);
  }
);

it('samples an HD output across the timeline and shares its windows with the frame renderer', async () => {
  const args = sourceFixture();
  args.index.width = 1920;
  args.index.height = 1080;
  args.index.duration = 12;
  args.index.boundaries = [0, 12];
  mocks.measure.mockImplementation(async (input: Parameters<typeof measureReviewExportSize>[0]) => {
    expect(input.windows).toHaveLength(6);
    expect(input.windows.map(({ start, end }) => (start + end) / 2)).toEqual([1, 3, 5, 7, 9, 11]);
    expect(input.windows.reduce((seconds, { start, end }) => seconds + end - start, 0)).toBeCloseTo(
      3
    );
    await input.render(async () => undefined);
  });
  await estimateReviewExportSize(args);
  expect(mocks.write.mock.calls[0]![0].frameProbe.windows).toBe(
    mocks.measure.mock.calls[0]![0].windows
  );
});

it('samples HD60 with enough inter-frame history across representative windows', async () => {
  const args = sourceFixture();
  args.index.width = 1920;
  args.index.height = 1080;
  args.index.duration = 174;
  args.index.boundaries = [0, 174];
  args.index.frameRate = 60;
  mocks.measure.mockImplementation(async (input: Parameters<typeof measureReviewExportSize>[0]) => {
    expect(input.windows.length).toBeGreaterThanOrEqual(4);
    expect(Math.min(...input.windows.map(({ start, end }) => end - start))).toBeGreaterThan(0.25);
    expect(input.windows.reduce((n, w) => n + (w.end - w.start) * 60, 0)).toBeLessThanOrEqual(
      135.00001
    );
  });
  await estimateReviewExportSize(args);
});

it('measures the effective video budget for a size target', async () => {
  await estimateReviewExportSize({
    ...sourceFixture(),
    renderSettings: { frameRate: 30, videoBitrate: 550000 },
  });
  expect(mocks.measure).toHaveBeenCalledWith(
    expect.objectContaining({
      profile: expect.objectContaining({ bitrate: 550000, variableOnly: true }),
    })
  );
});
