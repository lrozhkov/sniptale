import { buildReviewActionAudioPlan } from '../../features/video/review/action-audio';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import { buildReviewTimeMap } from '../../features/video/review/timeline';
import { quickEditAudioSourceKey } from '../../features/video/review/advanced/audio-plan';
import { readFile } from 'node:fs/promises';
import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { expect, it, vi } from 'vitest';
import {
  chooseReviewAudioCodec,
  renderReviewAudio,
  reviewExportAudioParts,
  type ReviewExportClipPlan,
} from './audio-render';
import { exportReviewedVideo, measureReviewMix, renderReviewMixWindow } from './export-lifecycle';
import { createReviewExportFixture } from './export-lifecycle.test-support';
import { exportReviewedMaterial } from './material-export';
import { createReviewMixCache, reviewPeakSignal } from './mix-cache';
import { reviewMixRenderers } from './mix-render';
import { createQuickEditAdvancedState } from '../../features/video/review/advanced/defaults';
import { resolveOriginalSourceAudio } from '../../features/video/review/advanced/original-audio-mutes';

it('keeps unsupported audio processing separate from packet-copy support and honors cancellation', async () => {
  const input = new Input({
    source: new BlobSource(
      new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')])
    ),
    formats: ALL_FORMATS,
  });
  vi.stubGlobal('OfflineAudioContext', undefined);
  try {
    const track = (await input.getPrimaryAudioTrack())!;
    expect(await chooseReviewAudioCodec(track, 'webm')).toBeNull();
    const controller = new AbortController();
    controller.abort(new Error('cancelled before rendering'));
    const samples = renderReviewAudio(
      track,
      { sourceStart: 0, sourceEnd: 4, resultStart: 0, resultEnd: 1, rate: 4, kind: 'speed' },
      false,
      controller.signal
    );
    await expect(samples.next()).rejects.toThrow('cancelled before rendering');
  } finally {
    input.dispose();
    vi.unstubAllGlobals();
  }
});

const audioMock = vi.hoisted(() => ({
  packets: [] as { timestamp: number; duration: number; data: Uint8Array }[],
  samples: vi.fn(),
  encode: vi.fn(),
}));
vi.mock('mediabunny', async (importOriginal) => ({
  ...(await importOriginal<typeof import('mediabunny')>()),
  canEncodeAudio: audioMock.encode,
  EncodedPacketSink: class {
    async getPacket(time: number) {
      return [...audioMock.packets].reverse().find((packet) => packet.timestamp <= time) ?? null;
    }
    async getFirstPacket() {
      return audioMock.packets[0] ?? null;
    }
    async getNextPacket(packet: object) {
      return (
        audioMock.packets[audioMock.packets.findIndex((value) => value === packet) + 1] ?? null
      );
    }
  },
  AudioSampleSink: class {
    async *samples(start: number, end: number) {
      for (const sample of audioMock.samples(start, end)) yield sample;
    }
  },
}));

import { AudioSample, EncodedPacket } from 'mediabunny';
import { audioPacketDuration } from './audio-render';
import { createReviewAudioClipRenderer } from './audio-clip-render';
import { renderTempoBuffer } from '../../features/video/audio/tempo-buffer';

class TestAudioBuffer {
  readonly numberOfChannels: number;
  readonly length: number;
  readonly sampleRate: number;
  private readonly planes: Float32Array[];
  constructor(options: { numberOfChannels: number; length: number; sampleRate: number }) {
    this.numberOfChannels = options.numberOfChannels;
    this.length = options.length;
    this.sampleRate = options.sampleRate;
    this.planes = Array.from(
      { length: this.numberOfChannels },
      () => new Float32Array(this.length)
    );
  }
  getChannelData(channel: number) {
    return this.planes[channel]!;
  }
  copyToChannel(data: Float32Array, channel: number) {
    this.planes[channel]!.set(data);
  }
  copyFromChannel(data: Float32Array, channel: number, start = 0) {
    data.set(this.planes[channel]!.subarray(start, start + data.length));
  }
}

function installAudioContext(silenceWithoutSources = false) {
  const windows: {
    input?: TestAudioBuffer;
    frames: number;
    sources?: { buffer: AudioBuffer | null; rate: number; started?: number[] }[];
    rate?: number;
    gains?: Array<{
      gain: { value: number; readonlyPoints: Array<[string, number, number]> };
      destinations: unknown[];
    }>;
  }[] = [];
  let onRender: (result: TestAudioBuffer) => void = () => {};
  vi.stubGlobal('AudioBuffer', TestAudioBuffer);
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      readonly destination = {};
      readonly window: (typeof windows)[number];
      constructor(
        readonly channels: number,
        readonly frames: number,
        readonly rate: number
      ) {
        this.window = { frames };
        windows.push(this.window);
      }
      createBuffer(channels: number, length: number, sampleRate: number) {
        this.window.input = new TestAudioBuffer({ numberOfChannels: channels, length, sampleRate });
        return this.window.input;
      }
      createBufferSource() {
        const window = this.window;
        const source = {
          buffer: null as AudioBuffer | null,
          rate: 1,
          started: [] as number[],
          playbackRate: {
            set value(rate: number) {
              window.rate = rate;
              source.rate = rate;
            },
          },
          connect() {},
          start(...args: number[]) {
            source.started = args;
          },
        };
        window.sources ??= [];
        window.sources.push(source);
        return source;
      }
      createGain() {
        const window = this.window;
        const gain = {
          value: 1,
          readonlyPoints: [] as Array<[string, number, number]>,
          setValueAtTime(value: number, time: number) {
            gain.readonlyPoints.push(['set', value, time]);
          },
          linearRampToValueAtTime(value: number, time: number) {
            gain.readonlyPoints.push(['ramp', value, time]);
          },
        };
        window.gains ??= [];
        window.gains!.push({ gain, destinations: [] });
        return {
          gain,
          connect(destination: unknown) {
            window.gains!.at(-1)!.destinations.push(destination);
            return destination;
          },
        };
      }
      async startRendering() {
        const result = new TestAudioBuffer({
          numberOfChannels: this.channels,
          length: this.frames,
          sampleRate: this.rate,
        });
        if (!silenceWithoutSources || this.window.sources?.length) {
          result.getChannelData(0).fill(0.5, 960);
          if (this.channels > 1) result.getChannelData(1).fill(-0.25, 960);
        }
        onRender(result);
        return result;
      }
    }
  );
  return {
    windows,
    onRender(action: (result: TestAudioBuffer) => void) {
      onRender = action;
    },
  };
}

async function audioFixture(silenceWithoutSources = false) {
  audioMock.packets = [];
  audioMock.samples.mockReset();
  audioMock.encode.mockReset();
  const context = installAudioContext(silenceWithoutSources);
  const input = new Input({
    source: new BlobSource(
      new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')])
    ),
    formats: ALL_FORMATS,
  });
  const track = (await input.getPrimaryAudioTrack())!;
  vi.spyOn(track, 'canDecode').mockResolvedValue(true);
  return {
    ...context,
    track,
    cleanup() {
      input.dispose();
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    },
  };
}

function decodedSample(timestamp: number, duration: number, channels = 1) {
  return new AudioSample({
    format: 'f32-planar',
    sampleRate: 48_000,
    numberOfChannels: channels,
    timestamp,
    numberOfFrames: Math.round(duration * 48_000),
    data: new Float32Array(Math.round(duration * 48_000) * channels).fill(0.25),
  });
}

it('applies the master adjustment once to the complete sum across PCM windows', async () => {
  const fixture = await audioFixture();
  try {
    audioMock.samples.mockReturnValue([]);
    const plan: ReviewExportClipPlan = {
      entries: [],
      buffers: new Map(),
      originalVolume: 1,
      originalMuted: false,
      masterGain: 0.25,
    };
    const levels = [];
    for await (const sample of renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 1.1, resultStart: 0, resultEnd: 1.1, rate: 1, kind: 'keep' },
      false,
      new AbortController().signal,
      plan
    )) {
      const plane = new Float32Array(sample.numberOfFrames);
      sample.copyTo(plane, { planeIndex: 0, format: 'f32-planar' });
      levels.push(plane[0]);
    }
    expect(levels).toEqual([0.125, 0.125]);
  } finally {
    fixture.cleanup();
  }
});

it.each([undefined, 0.25])(
  'attenuates the stereo sum across a window seam at master gain %s',
  async (masterGain) => {
    installAudioContext();
    try {
      const plan: ReviewExportClipPlan = {
        entries: [],
        buffers: new Map(),
        originalVolume: 1,
        originalMuted: false,
        masterGain,
        peakDips: [
          { start: 11_900, end: 12_100, db: 3 },
          { start: 59_980, end: 60_020, db: 6 },
        ],
      };
      const channels = [new Float32Array(52_800), new Float32Array(52_800)];
      for await (const sample of renderReviewAudio(
        null,
        {
          sourceStart: 2,
          sourceEnd: 3.1,
          resultStart: 0.25,
          resultEnd: 1.35,
          rate: 1,
          kind: 'keep',
        },
        false,
        new AbortController().signal,
        plan
      )) {
        const first = Math.round(sample.timestamp * 48_000) - 12_000;
        for (const [planeIndex, data] of channels.entries())
          sample.copyTo(data.subarray(first), { planeIndex, format: 'f32-planar' });
      }
      const gain = 10 ** (-6 / 20);
      for (const [index, plane] of channels.entries()) {
        const base = (index ? -0.25 : 0.5) * (masterGain ?? 1);
        expect(plane[0]).toBeCloseTo(base * 10 ** (-3 / 20), 6);
        expect(plane[820]).toBe(base);
        expect(plane[47_740]).toBe(base);
        expect(plane[47_860]).toBeCloseTo((base * (1 + gain)) / 2, 6);
        for (const frame of [47_980, 47_999, 48_000, 48_019])
          expect(plane[frame]).toBeCloseTo(base * gain, 6);
        expect(plane[48_380]).toBeCloseTo((base * (1 + gain)) / 2, 6);
        expect(plane[48_740]).toBe(base);
        expect(plane.at(-1)).toBe(base);
      }
    } finally {
      vi.unstubAllGlobals();
    }
  }
);

it('uses the same measured peak in a draft audition, committed video and encoded WAV', async () => {
  const pcm = await audioFixture();
  try {
    const { args, deps } = createReviewExportFixture();
    const { workspace } = args.snapshot;
    workspace.advanced.ui.mode = 'advanced';
    workspace.history = [];
    workspace.cursor = 0;
    workspace.source.duration = 1;
    args.index = { ...args.index, duration: 1, boundaries: [0, 1], audioCodec: 'opus' };
    const resource = await deps.loadVideoReviewSource();
    const query = { ...args, resource, mixCache: createReviewMixCache() };
    vi.spyOn(reviewMixRenderers, 'openAudioTrack').mockResolvedValue({
      track: pcm.track,
      dispose() {},
    });
    // Web Audio returns the final sum with a single over-range sample at 0.5 s.
    let first = 0;
    pcm.onRender((buffer) => {
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const plane = buffer.getChannelData(channel).subarray(960);
        for (let i = 0; i < plane.length; i++)
          plane[i] = i + first === 24_000 ? 1.1 : 0.1 * Math.sin(((i + first) * Math.PI) / 24);
      }
    });
    const raw = await measureReviewMix(query);
    expect(raw.peaks).toHaveLength(1);
    expect(raw.limited).toBe(true);
    const dips = raw.peaks![0]!.dips;
    const draft = structuredClone(
      replayReviewHistory([], 0, workspace.source, reviewDocumentBaseline(workspace))
    );
    const correction = { signal: reviewPeakSignal(draft, workspace.advanced.ui), count: 1, dips };
    draft.advancedContent.audio.peakReduction = correction;
    const corrected = await measureReviewMix({ ...query, document: draft });
    expect(corrected.truePeak).toBeLessThan(0);
    expect(corrected.normalizedTruePeak).toBeLessThanOrEqual(-1);
    expect(Math.abs(corrected.normalizedLoudness! + 18)).toBeLessThan(0.5);
    const window = { start: 0.5, end: 0.55 };
    first = 24_000;
    const before = await renderReviewMixWindow({ ...query, window });
    const after = await renderReviewMixWindow({ ...query, window, document: draft });
    const peak = 1.1 * 10 ** (-dips[0]!.db / 20);
    expect(before.getChannelData(0)[0]).toBeCloseTo(1.1, 6);
    expect(after.getChannelData(0)[0]).toBeCloseTo(peak, 6);
    expect(after.getChannelData(0)[1_212]).toBe(before.getChannelData(0)[1_212]);
    await exportReviewedVideo(query, deps);
    expect(deps.writeReviewPackets).toHaveBeenCalledWith(
      expect.not.objectContaining({ exportAudio: expect.anything() })
    );
    workspace.advanced.audio.peakReduction = correction;
    const wavDeps = {
      loadVideoReviewSource: deps.loadVideoReviewSource,
      openAudioTrack: reviewMixRenderers.openAudioTrack,
    };
    const excerpt = await exportReviewedMaterial(
      {
        ...args,
        material: { kind: 'audio', scope: 'selection', selection: { kind: 'range', ...window } },
      },
      wavDeps
    );
    const excerptPcm = new DataView(await excerpt.file.arrayBuffer());
    expect(excerptPcm.getInt16(44, true) / 32767).toBeCloseTo(peak, 4);
    first = 0;
    workspace.advanced.audio.normalization = 'tutorial-v1';
    const masterGain = 10 ** (corrected.gainDb / 20);
    await exportReviewedVideo(query, deps);
    expect(deps.writeReviewPackets).toHaveBeenLastCalledWith(
      expect.objectContaining({
        exportAudio: expect.objectContaining({ peakDips: dips, masterGain }),
      })
    );
    const full = await exportReviewedMaterial(
      { ...args, material: { kind: 'audio', scope: 'full' } },
      wavDeps
    );
    const fullPcm = new DataView(await full.file.arrayBuffer());
    const offset = 44 + 24_000 * fullPcm.getUint16(32, true);
    expect(fullPcm.getInt16(offset, true) / 32767).toBeCloseTo(peak * masterGain, 4);
  } finally {
    pcm.cleanup();
  }
});

it('uses only the stereo sequence mix across window boundaries with stepped and ramped gain', async () => {
  const fixture = await audioFixture();
  try {
    const source = { kind: 'sequence' as const, sourceId: 'B' };
    const buffer = new AudioBuffer({ numberOfChannels: 2, length: 96000, sampleRate: 48000 });
    const plan: ReviewExportClipPlan = {
      sequenceMix: true,
      originalVolume: 0,
      originalMuted: true,
      entries: [
        {
          source,
          lane: 'original',
          clipId: 'b1',
          sourceOffset: 0,
          timelineStart: 0,
          duration: 2,
          volume: 1,
          fadeIn: 0,
          fadeOut: 0,
          sequenceGain: [
            [0, 0.8],
            [0.5, 0.2],
            [0.5, 0],
            [1, 0],
            [1, 0.8],
            [2, 0.8],
          ],
        },
      ],
      buffers: new Map([[quickEditAudioSourceKey(source), buffer]]),
    };
    const channels = [];
    for await (const sample of renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 2, resultStart: 0, resultEnd: 2, rate: 1, kind: 'keep' },
      false,
      new AbortController().signal,
      plan
    ))
      channels.push(sample.numberOfChannels);
    expect(new Set(channels)).toEqual(new Set([2]));
    expect(audioMock.samples).not.toHaveBeenCalled();
    expect(fixture.windows.map((w) => w.sources?.map((node) => node.buffer))).toEqual([
      [buffer],
      [buffer],
    ]);
    expect(fixture.windows[0]!.gains![0]!.gain.readonlyPoints).toEqual([
      ['set', 0.8, 0.02],
      ['ramp', 0.2, 0.52],
      ['set', 0, 0.52],
      ['ramp', 0, 1.02],
    ]);
    expect(fixture.windows[1]!.gains![0]!.gain.readonlyPoints).toEqual([
      ['set', 0.8, 0.02],
      ['ramp', 0.8, 1.02],
    ]);
  } finally {
    fixture.cleanup();
  }
});

it('decodes discontinuous packet runs separately and leaves the missing source interval silent', async () => {
  const fixture = await audioFixture();
  const closed: ReturnType<typeof vi.spyOn>[] = [];
  audioMock.packets = [0.2, 0.22, 0.24, 0.8, 0.82].map((timestamp) => ({
    timestamp,
    duration: 0.02,
    data: new Uint8Array([0xf8, 0]),
  }));
  audioMock.samples.mockImplementation((start: number, end: number) => {
    const sample = decodedSample(start - 0.01, end - start + 0.02);
    closed.push(vi.spyOn(sample, 'close'));
    return [sample];
  });
  try {
    const output = [];
    for await (const sample of renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 1, resultStart: 0, resultEnd: 1, rate: 1, kind: 'keep' },
      false,
      new AbortController().signal
    )) {
      const data = new Float32Array(sample.numberOfFrames);
      sample.copyTo(data, { planeIndex: 0, format: 'f32-planar' });
      output.push({ timestamp: sample.timestamp, frames: sample.numberOfFrames, first: data[0] });
    }
    expect(audioMock.samples.mock.calls).toEqual([
      [0.2, 0.26],
      [0.8, 0.84],
    ]);
    const pcm = fixture.windows[0]!.input!.getChannelData(0);
    const at = (time: number) => pcm[Math.round((time + 0.02) * 48_000)];
    expect(at(0.1)).toBe(0);
    expect(at(0.21)).toBe(0.25);
    expect(at(0.5)).toBe(0);
    expect(at(0.81)).toBe(0.25);
    expect(output).toEqual([{ timestamp: 0, frames: 48_000, first: 0.5 }]);
    expect(closed.every((close) => close.mock.calls.length === 1)).toBe(true);
  } finally {
    fixture.cleanup();
  }
});

it.each([false, true])(
  'prerolls Opus without copying pre-cut samples or crossing a gap (%s)',
  async (gap) => {
    const fixture = await audioFixture();
    audioMock.packets = Array.from({ length: 10 }, (_, index) => 0.92 + index * 0.02)
      .filter((time) => !gap || time < 0.96 || time >= 1)
      .map((timestamp) => ({ timestamp, duration: 0.02, data: new Uint8Array([0xf8, 0]) }));
    audioMock.samples.mockImplementation((start: number, end: number) => [
      decodedSample(start, end - start),
    ]);
    try {
      for await (const sample of renderReviewAudio(
        fixture.track,
        { sourceStart: 1, sourceEnd: 1.1, resultStart: 0, resultEnd: 0.1, rate: 1, kind: 'keep' },
        false,
        new AbortController().signal
      ))
        expect(sample.timestamp).toBe(0);
      expect(audioMock.samples).toHaveBeenCalledTimes(1);
      expect(audioMock.samples.mock.calls[0]![0]).toBeCloseTo(gap ? 1 : 0.92);
      const pcm = fixture.windows[0]!.input!.getChannelData(0);
      expect(pcm.subarray(0, 960).every((value) => value === 0)).toBe(true);
      expect(pcm[1000]).toBe(0.25);
    } finally {
      fixture.cleanup();
    }
  }
);

it('bounds accelerated windows and emits a short final chunk without a whole-source buffer', async () => {
  const fixture = await audioFixture();
  try {
    const times = [];
    for await (const sample of renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 9, resultStart: 0, resultEnd: 2.25, rate: 4, kind: 'speed' },
      false,
      new AbortController().signal
    ))
      times.push([sample.timestamp, sample.numberOfFrames]);
    expect(times).toEqual([
      [0, 48_000],
      [1, 48_000],
      [2, 12_000],
    ]);
    expect(fixture.windows.map((window) => window.rate)).toEqual([1, 1, 1]);
    expect(Math.max(...fixture.windows.map((window) => window.input!.length))).toBeLessThanOrEqual(
      199_681
    );
    expect(audioMock.samples).not.toHaveBeenCalled();
  } finally {
    fixture.cleanup();
  }
});

it('exports zero-fade external clips at constant gain through their end', async () => {
  const fixture = await audioFixture();
  try {
    const clipBuffer = new TestAudioBuffer({
      numberOfChannels: 1,
      length: 96_000,
      sampleRate: 48_000,
    });
    const entry = {
      lane: 'music' as const,
      clipId: 'm',
      source: { kind: 'project' as const, assetId: 'project-asset:m' },
      timelineStart: 0.5,
      duration: 0.5,
      sourceOffset: 0,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
    };
    const samples = [];
    for await (const sample of renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 1, resultStart: 0, resultEnd: 1, rate: 1, kind: 'keep' },
      false,
      new AbortController().signal,
      {
        entries: [entry],
        buffers: new Map<string, AudioBuffer>([
          [
            quickEditAudioSourceKey({ kind: 'project', assetId: 'project-asset:m' }),
            clipBuffer as unknown as AudioBuffer,
          ],
        ]),
        originalVolume: 2,
        originalMuted: false,
      }
    ))
      samples.push(sample);
    const window = fixture.windows[0]!;
    // The original chain gains by 2; the clip is placed at its output position
    // with a full clip-local envelope, starting mid-clip at the matching gain.
    expect(window.gains!).toHaveLength(2);
    expect(window.gains![0]!.gain.value).toBe(2);
    const clipGain = window.gains![1]!.gain;
    expect(clipGain.readonlyPoints[0]).toEqual(['set', 1, 0.02 + 0.5]);
    expect(clipGain.readonlyPoints.at(-1)).toEqual(['ramp', 1, 0.02 + 1]);
    expect(clipGain.readonlyPoints.every((point) => point[1] === 1)).toBe(true);
  } finally {
    fixture.cleanup();
  }
});

it('exports a voiceover slice with the same asset rate and fade phase as preview', async () => {
  const fixture = await audioFixture();
  try {
    const buffer = new TestAudioBuffer({
      numberOfChannels: 1,
      length: 192_000,
      sampleRate: 48_000,
    });
    for await (const _sample of renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 1, resultStart: 0, resultEnd: 1, rate: 1, kind: 'keep' },
      false,
      new AbortController().signal,
      {
        entries: [
          {
            lane: 'voiceover',
            clipId: 'v:slice',
            source: { kind: 'project' as const, assetId: 'voice' },
            timelineStart: 0,
            duration: 1,
            sourceOffset: 1,
            volume: 1,
            fadeIn: 1,
            fadeOut: 1,
            playbackRate: 2,
            fadePhase: { offset: 1, duration: 4 },
          },
        ],
        buffers: new Map([
          [
            quickEditAudioSourceKey({ kind: 'project', assetId: 'voice' }),
            buffer as unknown as AudioBuffer,
          ],
        ]),
        originalVolume: 1,
        originalMuted: false,
      }
    )) {
      /* consume the generated output window */
    }
    const window = fixture.windows[0]!;
    expect(window.sources?.[1]).toMatchObject({ rate: 1, started: [0, 0, 1.04] });
    expect(window.sources?.[1]?.buffer?.length).toBe(49920);
    expect(window.gains?.[0]?.gain.readonlyPoints[0]).toEqual(['set', 1, 0]);
    expect(window.gains?.[0]?.gain.readonlyPoints.every((point) => point[1] === 1)).toBe(true);
  } finally {
    fixture.cleanup();
  }
});

it('keeps external speech PCM continuous across separate video-segment renders', async () => {
  const fixture = await audioFixture();
  try {
    const buffer = new AudioBuffer({ length: 48000 * 4, sampleRate: 48000, numberOfChannels: 1 });
    for (let i = 0; i < buffer.length; i++)
      buffer.getChannelData(0)[i] = Math.sin(i * 0.021 + Math.sin(i * 0.0002)) * 0.5;
    const entry = {
      lane: 'voiceover' as const,
      clipId: 'voice',
      source: { kind: 'project' as const, assetId: 'voice' },
      timelineStart: 0,
      sourceOffset: 0.37,
      duration: 1.75,
      playbackRate: 1.5,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
    };
    const plan = {
      entries: [entry],
      buffers: new Map([[quickEditAudioSourceKey({ kind: 'project', assetId: 'voice' }), buffer]]),
      originalVolume: 1,
      originalMuted: true,
    };
    const renderer = createReviewAudioClipRenderer();
    const reference = await renderTempoBuffer(buffer, {
      start: 0.37,
      duration: 1.75 * 1.5,
      rate: 1.5,
    });
    for (const segment of [
      {
        sourceStart: 0,
        sourceEnd: 0.875,
        resultStart: 0,
        resultEnd: 0.875,
        rate: 1,
        kind: 'keep' as const,
      },
      {
        sourceStart: 0.875,
        sourceEnd: 2.625,
        resultStart: 0.875,
        resultEnd: 1.75,
        rate: 2,
        kind: 'speed' as const,
      },
    ])
      for await (const _sample of renderReviewAudio(
        null,
        segment,
        true,
        new AbortController().signal,
        plan,
        renderer
      )) {
        /* consume each separate segment invocation */
      }
    expect(fixture.windows).toHaveLength(2);
    for (let index = 0; index < 2; index++) {
      const source = fixture.windows[index]!.sources![0]!;
      expect(source.rate).toBe(1);
      const start = index * 42000 - 960;
      const expected = new Float32Array(43920);
      for (let i = 0; i < expected.length; i++)
        expected[i] = reference.getChannelData(0)[start + i] ?? 0;
      expect(source.buffer?.getChannelData(0)).toEqual(expected);
    }
  } finally {
    fixture.cleanup();
  }
});

it.each([0.0625, 0.125, 8, 16])('bounds source and output buffers at rate %s', async (rate) => {
  const fixture = await audioFixture();
  try {
    let frames = 0;
    for await (const sample of renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 2, resultStart: 0, resultEnd: 2 / rate, rate, kind: 'speed' },
      false,
      new AbortController().signal
    )) {
      expect(sample.numberOfFrames).toBeLessThanOrEqual(48_000);
      frames += sample.numberOfFrames;
    }
    expect(frames).toBe(Math.round(96_000 / rate));
    expect(Math.max(...fixture.windows.map((window) => window.input!.length))).toBeLessThanOrEqual(
      222_722
    );
  } finally {
    fixture.cleanup();
  }
});

it('does not decode muted ranges and rejects a render completed after cancellation', async () => {
  const fixture = await audioFixture();
  const controller = new AbortController();
  fixture.onRender(() => controller.abort(new Error('cancelled during bounded render')));
  try {
    const samples = renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 2, resultStart: 0, resultEnd: 1, rate: 2, kind: 'speed' },
      true,
      controller.signal
    );
    await expect(samples.next()).rejects.toThrow('cancelled during bounded render');
    expect(fixture.windows[0]!.input).toBeUndefined();
    expect(audioMock.samples).not.toHaveBeenCalled();
  } finally {
    fixture.cleanup();
  }
});

it('rejects a mid-track channel change and closes the rejected decoded sample', async () => {
  const fixture = await audioFixture();
  audioMock.packets = [{ timestamp: 0, duration: 0.02, data: new Uint8Array([0xf8, 0]) }];
  const sample = decodedSample(0, 0.02, 2);
  const close = vi.spyOn(sample, 'close');
  audioMock.samples.mockReturnValue([sample]);
  try {
    const samples = renderReviewAudio(
      fixture.track,
      { sourceStart: 0, sourceEnd: 1, resultStart: 0, resultEnd: 1, rate: 1, kind: 'keep' },
      false,
      new AbortController().signal
    );
    await expect(samples.next()).rejects.toThrow('Audio parameters changed');
    expect(close).toHaveBeenCalledOnce();
  } finally {
    fixture.cleanup();
  }
});

it('chooses supported AAC or Opus and rejects unsupported channel counts before encoding', async () => {
  const fixture = await audioFixture();
  try {
    audioMock.encode.mockResolvedValue(true);
    expect(await chooseReviewAudioCodec(fixture.track, 'mp4')).toBe('aac');
    audioMock.encode.mockImplementation(async (codec: string) => codec === 'opus');
    expect(await chooseReviewAudioCodec(fixture.track, 'mp4')).toBe('opus');
    expect(await chooseReviewAudioCodec(fixture.track, 'webm')).toBe('opus');
    audioMock.encode.mockResolvedValue(false);
    expect(await chooseReviewAudioCodec(fixture.track, 'webm')).toBeNull();
    vi.spyOn(fixture.track, 'getNumberOfChannels').mockResolvedValue(9);
    audioMock.encode.mockClear();
    expect(await chooseReviewAudioCodec(fixture.track, 'mp4')).toBeNull();
    expect(audioMock.encode).not.toHaveBeenCalled();
  } finally {
    fixture.cleanup();
  }
});

it('reads variable Opus packet durations and rejects empty or invalid frame counts', () => {
  const packet = (data: number[]) => new EncodedPacket(new Uint8Array(data), 'key', 0, 0);
  expect(audioPacketDuration(packet([0xf8]), 'opus', 48_000)).toBe(0.02);
  expect(audioPacketDuration(packet([3, 6]), 'opus', 48_000)).toBe(0.06);
  expect(audioPacketDuration(packet([97]), 'opus', 48_000)).toBe(0.02);
  expect(audioPacketDuration(packet([130]), 'opus', 48_000)).toBe(0.005);
  expect(audioPacketDuration(packet([]), 'aac', 48_000)).toBe(1024 / 48_000);
  expect(() => audioPacketDuration(packet([]), 'opus', 48_000)).toThrow('Empty Opus');
  expect(() => audioPacketDuration(packet([3, 0]), 'opus', 48_000)).toThrow('Invalid Opus');
});

it.each([48000, 44100])(
  'feeds pitch-preserved PCM with continuous resampler context at %s Hz',
  async (sampleRate) => {
    const fixture = await audioFixture();
    vi.spyOn(fixture.track, 'getSampleRate').mockResolvedValue(sampleRate);
    audioMock.packets = Array.from({ length: 160 }, (_, i) => ({
      timestamp: i * 0.02,
      duration: 0.02,
      data: new Uint8Array([0xf8, 0]),
    }));
    audioMock.samples.mockImplementation((start: number, end: number) => {
      const count = Math.round((end - start) * sampleRate);
      const data = Float32Array.from(
        { length: count },
        (_, i) => 0.5 * Math.sin(2 * Math.PI * 200 * (start + i / sampleRate))
      );
      return [
        new AudioSample({
          format: 'f32-planar',
          sampleRate,
          numberOfChannels: 1,
          timestamp: start,
          numberOfFrames: count,
          data,
        }),
      ];
    });
    try {
      for await (const _sample of renderReviewAudio(
        fixture.track,
        {
          sourceStart: 0.2,
          sourceEnd: 3.2,
          resultStart: 0,
          resultEnd: 1.5,
          rate: 2,
          kind: 'speed',
        },
        false,
        new AbortController().signal
      )) {
        /* consume */
      }
      const padded = fixture.windows.map((window) => window.sources![0]!.buffer!.getChannelData(0));
      const padding = Math.round(sampleRate * 0.02);
      expect(padded[0]!.slice(-2 * padding)).toEqual(padded[1]!.slice(0, 2 * padding));
      const chunks = padded.map((chunk) => chunk.subarray(padding, chunk.length - padding));
      expect(chunks.map((chunk) => chunk.length)).toEqual([sampleRate, sampleRate / 2]);
      for (const chunk of chunks) {
        let crosses = 0;
        for (let i = 4801; i < chunk.length - 4800; i++)
          if (chunk[i - 1]! < 0 && chunk[i]! >= 0) crosses++;
        expect((crosses * sampleRate) / (chunk.length - 9600)).toBeCloseTo(200, -1);
      }
      expect(Math.abs(chunks[1]![0]! - chunks[0]!.at(-1)!)).toBeLessThan(0.03);
    } finally {
      fixture.cleanup();
    }
  }
);

it('retains native resampler context around streamed normal-speed clip windows', async () => {
  const fixture = await audioFixture();
  const read = vi.fn(async (start: number, end: number) => ({
    start,
    planes: [new Float32Array(end - start).fill(0.5)],
  }));
  try {
    for await (const _sample of renderReviewAudio(
      null,
      { sourceStart: 1, sourceEnd: 2, resultStart: 1, resultEnd: 2, rate: 1, kind: 'keep' },
      true,
      new AbortController().signal,
      {
        entries: [
          {
            lane: 'music',
            clipId: 'm',
            source: { kind: 'project' as const, assetId: 'a' },
            timelineStart: 0,
            sourceOffset: 2,
            duration: 5,
            volume: 1,
            fadeIn: 0,
            fadeOut: 0,
          },
        ],
        buffers: new Map([
          [
            quickEditAudioSourceKey({ kind: 'project', assetId: 'a' }),
            { sampleRate: 44100, numberOfChannels: 1, length: 44100 * 10, read, dispose() {} },
          ],
        ]),
        originalVolume: 1,
        originalMuted: true,
      }
    )) {
      /* drain */
    }
    expect(read).toHaveBeenCalledWith(
      Math.floor(2.98 * 44100),
      Math.ceil(4.02 * 44100),
      expect.any(AbortSignal)
    );
    const source = fixture.windows[0]!.sources![0]!;
    expect(source.started![0]).toBeCloseTo(0.02);
    expect(source.started![1]).toBeCloseTo(0.02);
    expect(source.started![2]).toBe(1);
  } finally {
    fixture.cleanup();
  }
});

it.each([...[0.5, 1, 2, 4].map((rate) => ({ rate, overlay: true })), { rate: 1, overlay: false }])(
  'composes source gain and attenuation (rate=$rate, overlay=$overlay) without scaling external PCM',
  async ({ rate, overlay }) => {
    const fixture = await audioFixture();
    audioMock.packets = Array.from({ length: 250 }, (_, i) => ({
      timestamp: i * 0.02,
      duration: 0.02,
      data: new Uint8Array([0xf8, 0]),
    }));
    audioMock.samples.mockImplementation((start: number, end: number) => [
      decodedSample(start, end - start),
    ]);
    const voiceover = new AudioBuffer({ length: 48_000, numberOfChannels: 1, sampleRate: 48_000 });
    voiceover.getChannelData(0).fill(0.75);
    const audio = createQuickEditAdvancedState().audio;
    audio.original.ranges = overlay
      ? [{ id: 'manual', start: 2, end: 3, volume: 0.5 }]
      : [
          { id: 'mute', start: 2.2, end: 2.4, volume: 0 },
          { id: 'boost', start: 2.4, end: 2.6, volume: 2 },
        ];
    audio.original.mutes = overlay
      ? [
          { id: 'one', kind: 'range', start: 2.2, end: 2.5, volume: 0 },
          { id: 'two', kind: 'range', start: 2.4, end: 2.8, volume: 0.5 },
        ]
      : [];
    try {
      for await (const _sample of renderReviewAudio(
        fixture.track,
        {
          sourceStart: 2,
          sourceEnd: 3,
          resultStart: 0,
          resultEnd: 1 / rate,
          rate,
          kind: rate === 1 ? 'keep' : 'speed',
        },
        false,
        new AbortController().signal,
        {
          entries: [
            {
              lane: 'voiceover',
              clipId: 'accepted',
              source: { kind: 'project' as const, assetId: 'accepted' },
              timelineStart: 0,
              duration: 0.4 / rate,
              sourceOffset: 0,
              volume: 1,
              fadeIn: 0,
              fadeOut: 0,
              playbackRate: rate,
            },
          ],
          buffers: new Map([
            [quickEditAudioSourceKey({ kind: 'project', assetId: 'accepted' }), voiceover],
            [quickEditAudioSourceKey({ kind: 'project', assetId: 'music' }), voiceover],
          ]),
          originalVolume: overlay ? 2 : 1,
          originalMuted: false,
          originalRanges: resolveOriginalSourceAudio(audio).ranges!,
        }
      )) {
        /* drain bounded output */
      }
      const sampleAt = (sourceTime: number) => {
        const outputTime = (sourceTime - 2) / rate;
        const window = Math.floor(outputTime);
        const pcm = fixture.windows[window]!.sources![0]!.buffer!.getChannelData(0);
        return pcm[Math.round((outputTime - window + 0.02) * 48000)]!;
      };
      expect(sampleAt(2.1)).toBeCloseTo(overlay ? 0.125 : 0.25, 3);
      expect(sampleAt(2.3)).toBeCloseTo(0, 3);
      expect(sampleAt(2.5)).toBeCloseTo(overlay ? 0.0625 : 0.5, 3);
      expect(sampleAt(2.7)).toBeCloseTo(overlay ? 0.0625 : 0.25, 3);
      if (rate >= 1) expect(sampleAt(2.9)).toBeCloseTo(overlay ? 0.125 : 0.25, 3);
      expect(voiceover.getChannelData(0)[0]).toBe(0.75);
      expect(fixture.windows[0]!.gains![0]!.gain.value).toBe(overlay ? 2 : 1);
    } finally {
      fixture.cleanup();
    }
  }
);

it('reads archived action cues once per PCM window on the global fragment clock with the admitted gain', async () => {
  const fixture = await audioFixture();
  try {
    const action = buildReviewActionAudioPlan({
      applied: true,
      segments: buildReviewTimeMap(60, []),
      markers: [
        { ref: { kind: 'action', id: 'click' }, eventType: 'CLICK', start: 45.5, end: 45.5 },
      ],
      settings: [
        {
          ref: { kind: 'action', id: 'click' },
          enabled: true,
          presetId: 'mouse-classic-v1',
          volume: 0.4,
          offset: 0,
        },
      ],
    });
    const source = {
      duration: 60,
      admit: vi.fn(),
      readWindow: vi.fn(
        async (_range: { start: number; end: number }, _signal?: AbortSignal) => action
      ),
      dispose: vi.fn(),
    };
    const buffer = new TestAudioBuffer({ numberOfChannels: 1, length: 7995, sampleRate: 44100 });
    for await (const _sample of renderReviewAudio(
      null,
      { sourceStart: 45, sourceEnd: 47, resultStart: 0, resultEnd: 2, rate: 1, kind: 'keep' },
      true,
      new AbortController().signal,
      {
        entries: [],
        buffers: new Map([
          [
            quickEditAudioSourceKey({ kind: 'bundled', sampleId: 'mouse-click-v1' }),
            buffer as unknown as AudioBuffer,
          ],
        ]),
        originalVolume: 1,
        originalMuted: true,
        recordingAction: { source, offset: 45, bounds: { start: 45.1, end: 46.9 }, busGain: 0.5 },
      }
    )) {
      // Drain the rendered packets before checking source window requests.
    }
    expect(source.readWindow.mock.calls.map((call) => call[0])).toEqual([
      { start: 45.1, end: 46 },
      { start: 46, end: 46.9 },
    ]);
    expect(fixture.windows).toHaveLength(2);
    expect(fixture.windows[0]!.gains![0]!.gain.readonlyPoints[0]![1]).toBeCloseTo(0.2, 12);
    expect(source.dispose).not.toHaveBeenCalled();
  } finally {
    fixture.cleanup();
  }
});

it.each([1, 1.5])(
  'uses the full source processing interval for a clipped original-audio export at %sx',
  async (rate) => {
    const fixture = await audioFixture();
    const { readAudioFixtureAsset } = await import('sniptale:audio-test-assets');
    const { createAudioEffectInstance } =
      await import('../../features/video/audio/effects/catalog');
    const { createReviewProcessedClip } = await import('./audio-clip-processing');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: URL) => new Response(readAudioFixtureAsset(url.pathname.slice(1))))
    );
    audioMock.packets = Array.from({ length: 60 }, (_, i) => ({
      timestamp: i * 0.02,
      duration: 0.02,
      data: new Uint8Array([0xf8, 0]),
    }));
    audioMock.samples.mockImplementation((start: number, end: number) => [
      decodedSample(start, end - start),
    ]);
    const configuration = {
      version: 1 as const,
      bypassed: false,
      effects: [createAudioEffectInstance('saturation', 'b1b80118-71a9-4e59-89d2-a95ba0139aa1')],
    };
    const segment = {
      kind: 'speed' as const,
      rate,
      sourceStart: 0.4,
      sourceEnd: 0.4 + 0.15 * rate,
      resultStart: 0,
      resultEnd: 0.15,
    };
    const origin = {
      ...segment,
      sourceStart: 0.1,
      sourceEnd: 1,
      resultStart: 0,
      resultEnd: 0.9 / rate,
    };
    const signal = new AbortController().signal;
    const buffer = new AudioBuffer({ numberOfChannels: 1, length: 48000, sampleRate: 48000 });
    buffer.getChannelData(0).fill(0.25);
    const reference = await createReviewProcessedClip(
      {
        audioProcessing: configuration,
        sourceOffset: 0.1,
        duration: 0.9 / rate,
        playbackRate: rate,
      },
      buffer,
      signal,
      async (asset) => readAudioFixtureAsset(asset.path)
    );
    try {
      for await (const sample of renderReviewAudio(fixture.track, segment, false, signal, {
        entries: [],
        buffers: new Map(),
        originalVolume: 0.7,
        originalMuted: false,
        originalProcessing: { configuration, segments: [origin] },
      }))
        expect(sample.numberOfFrames).toBe(7200);
      const actual = fixture.windows[0]!.sources![0]!.buffer!;
      const first = Math.round(((segment.sourceStart - origin.sourceStart) / rate) * 48000);
      const expected = await reference.render(first - 960, first + 7200 + 960);
      expect(actual.sampleRate).toBe(48000);
      expect(actual.getChannelData(0)).toEqual(expected[0]);
      expect(fixture.windows[0]!.gains?.[0]!.gain.value).toBe(0.7);
    } finally {
      reference.dispose();
      fixture.cleanup();
    }
  }
);

it('renders inserted hold time as silence without decoding or stretching the held original audio', async () => {
  const fixture = await audioFixture(true);
  audioMock.samples.mockClear();
  try {
    let frames = 0;
    for await (const sample of renderReviewAudio(
      fixture.track,
      {
        kind: 'freeze',
        sourceStart: 1,
        sourceEnd: 1,
        resultStart: 1,
        resultEnd: 1.05,
        rate: 0,
        freezeId: 'hold',
        frameTime: 0.98,
        frameDuration: 0.04,
      },
      false,
      new AbortController().signal
    )) {
      const data = new Float32Array(sample.numberOfFrames);
      sample.copyTo(data, { planeIndex: 0, format: 'f32-planar' });
      expect(data.every((value) => value === 0)).toBe(true);
      frames += sample.numberOfFrames;
    }
    expect(frames).toBe(2400);
    expect(audioMock.samples).not.toHaveBeenCalled();
    expect(fixture.windows.every((window) => !window.sources?.length)).toBe(true);
  } finally {
    fixture.cleanup();
  }
});

it('reads independent original PCM at the fragment offset and emits silence for a later hold and tail', async () => {
  const fixture = await audioFixture(true);
  audioMock.packets = Array.from({ length: 10 }, (_, index) => ({
    timestamp: 0.48 + index * 0.02,
    duration: 0.02,
    data: new Uint8Array([0xf8, 0]),
  }));
  audioMock.samples.mockImplementation((start: number, end: number) => [
    decodedSample(start, end - start),
  ]);
  const hold = {
    kind: 'freeze' as const,
    sourceStart: 0.4,
    sourceEnd: 0.4,
    resultStart: 0,
    resultEnd: 0.17,
    rate: 0,
    freezeId: 'hold',
  };
  const plan: ReviewExportClipPlan = {
    entries: [],
    buffers: new Map(),
    originalVolume: 1,
    originalMuted: false,
    originalTimeline: {
      offset: 0.5,
      segments: [
        { kind: 'keep', sourceStart: 0, sourceEnd: 0.55, resultStart: 0, resultEnd: 0.55, rate: 1 },
        { ...hold, sourceStart: 0.55, sourceEnd: 0.55, resultStart: 0.55, resultEnd: 0.6 },
        {
          kind: 'keep',
          sourceStart: 0.55,
          sourceEnd: 0.6,
          resultStart: 0.6,
          resultEnd: 0.65,
          rate: 1,
        },
      ],
      edits: [],
    },
  };
  try {
    const windows = [];
    for await (const sample of renderReviewAudio(
      fixture.track,
      hold,
      true,
      new AbortController().signal,
      plan
    ))
      windows.push([sample.timestamp, sample.numberOfFrames]);
    expect(windows).toEqual([
      [0, 2400],
      [0.05, 2400],
      [0.1, 2400],
      [0.15, 960],
    ]);
    expect(fixture.windows.map((window) => !!window.sources?.length)).toEqual([
      true,
      false,
      true,
      false,
    ]);
    expect(audioMock.samples).toHaveBeenCalledTimes(2);
    expect(audioMock.samples.mock.calls[0]?.[1]).toBeCloseTo(0.55);
    expect(audioMock.samples.mock.calls[1]?.[1]).toBeCloseTo(0.6);
  } finally {
    fixture.cleanup();
  }
});

it.each([true, false])(
  'routes processed 1x audio through the padded renderer (streamed=%s)',
  async (streamed) => {
    const fixture = await audioFixture();
    const { expandAudioProcessing } = await import('../../features/video/audio/effects/catalog');
    const input = streamed
      ? {
          sampleRate: 48000,
          numberOfChannels: 1,
          length: 240000,
          read: async (start: number, end: number) => ({
            start,
            planes: [new Float32Array(end - start)],
          }),
          dispose() {},
        }
      : new AudioBuffer({ sampleRate: 48000, length: 240000, numberOfChannels: 1 });
    const processed = new AudioBuffer({ sampleRate: 48000, length: 49920, numberOfChannels: 1 });
    const render = vi.fn(async () => processed);
    const source = { kind: 'project' as const, assetId: 'fx' };
    const entry = {
      lane: 'music' as const,
      clipId: 'fx',
      source,
      timelineStart: 0,
      sourceOffset: 2,
      duration: 3,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      audioProcessing: expandAudioProcessing({ effects: [{ kind: 'highpass' }] }),
    };
    const signal = new AbortController().signal;
    try {
      for await (const sample of renderReviewAudio(
        null,
        { kind: 'keep', rate: 1, sourceStart: 1, sourceEnd: 2, resultStart: 1, resultEnd: 2 },
        true,
        signal,
        {
          entries: [entry],
          buffers: new Map([[quickEditAudioSourceKey(source), input]]),
          originalMuted: true,
          originalVolume: 1,
        },
        { render }
      ))
        sample.close();
      expect(render).toHaveBeenCalledWith(entry, input, 1, 2, signal);
      const scheduled = fixture.windows[0]!.sources![0]!;
      expect(scheduled.buffer).toBe(processed);
      expect(scheduled.started).toEqual([0, 0, 1.04]);
    } finally {
      fixture.cleanup();
    }
  }
);

it('retains the original ramp phase and gain boundary inside a presentation fragment', async () => {
  const edits = [
    {
      id: 'speed',
      kind: 'speed',
      start: 2,
      end: 10,
      requestedStart: 2,
      requestedEnd: 10,
      rate: 4,
      audio: 'speed',
      ramp: {
        version: 1,
        mode: 'speed',
        curve: 'smooth',
        sourceStart: 2,
        sourceEnd: 10,
        seconds: 2.45,
        inSeconds: 0.4,
        outSeconds: 0.8,
        windowStart: 0,
        windowEnd: 2.45,
      },
    },
  ] as const;
  const segments = buildReviewTimeMap(12, edits);
  const plan: ReviewExportClipPlan = {
    entries: [],
    buffers: new Map(),
    originalMuted: false,
    originalVolume: 1,
    originalTimeline: { segments, edits, offset: 2.2 },
    originalRanges: [{ id: 'step', start: 3, end: 10, volume: 0 }],
  };
  const fragment = {
    sourceStart: 0,
    sourceEnd: 0.4,
    rate: 1,
    kind: 'keep',
    resultStart: 0,
    resultEnd: 0.4,
  } as const;
  const parts = [...reviewExportAudioParts(fragment, false, plan)];
  expect(parts).toHaveLength(1);
  expect(parts[0]!.segment.ramp?.offset).toBeCloseTo(0.2, 12);
  expect(parts[0]!.segment.sourceStart).toBeCloseTo(2.3125, 12);
  expect(parts[0]!.segment.sourceEnd).toBeCloseTo(3.8, 12);
  const fixture = await audioFixture();
  try {
    audioMock.packets = Array.from({ length: 100 }, (_, i) => ({
      timestamp: 2 + i * 0.02,
      duration: 0.02,
      data: new Uint8Array([0xf8, 0]),
    }));
    audioMock.samples.mockImplementation(() => [decodedSample(2, 2)]);
    for await (const sample of renderReviewAudio(
      fixture.track,
      fragment,
      false,
      new AbortController().signal,
      plan
    ))
      expect(sample.numberOfFrames).toBe(19200);
    const input = fixture.windows[0]!.sources![0]!.buffer!.getChannelData(0);
    // 20 ms resampling context precedes 200 ms of audible output.
    expect(input[960 + 9599]).toBeCloseTo(0.25, 4);
    expect(input[960 + 9601]).toBe(0);
  } finally {
    fixture.cleanup();
  }
});
