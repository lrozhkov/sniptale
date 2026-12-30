import { readFile } from 'node:fs/promises';
import { ALL_FORMATS, AudioSample, BlobSource, Input } from 'mediabunny';
import { afterEach, expect, it, vi } from 'vitest';
import { createNeutralPresentationSettings } from '../../features/video/review/advanced/presentation';
import { replayReviewHistory, reviewDocumentBaseline } from '../../features/video/review/document';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { exportReviewedVideo, measureReviewMix, renderReviewMixWindow } from './export-lifecycle';
import { createReviewExportFixture } from './export-lifecycle.test-support';
import { createReviewMixCache, reviewPeakSignal } from './mix-cache';
import { reviewMixRenderers } from './mix-render';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function tone(seconds: number, level: number, numberOfChannels = 1) {
  const data = Float32Array.from(
    { length: numberOfChannels * Math.round(seconds * 48_000) },
    (_, i) => level * Math.sin((i * Math.PI) / 24)
  );
  return new AudioSample({
    data,
    format: 'f32-planar',
    numberOfChannels,
    sampleRate: 48_000,
    timestamp: 0,
  });
}

async function fixture() {
  const setup = createReviewExportFixture();
  const { args, deps } = setup;
  const file = new Blob([await readFile('tooling/test/e2e/fixtures/review-vp8-opus.webm')]);
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack();
  const dispose = vi.fn();
  const open = vi.spyOn(reviewMixRenderers, 'openAudioTrack').mockResolvedValue({ track, dispose });
  const render = vi
    .spyOn(reviewMixRenderers, 'renderReviewAudio')
    .mockImplementation(async function* (_track, segment, muted) {
      const sample = tone(
        segment.resultEnd - segment.resultStart,
        muted ? 0 : segment.sourceStart >= 4 ? 0.02 : 0.1
      );
      try {
        yield sample;
      } finally {
        sample.close();
      }
    });
  args.index.audioCodec = 'opus';
  const resource = await deps.loadVideoReviewSource();
  const mixCache = createReviewMixCache();
  return {
    ...setup,
    query: { ...args, resource, mixCache },
    input,
    open,
    dispose,
    render,
  };
}

it('measures a connected original on the edited clock, reusing only the matching result for export', async () => {
  const { query, input, open, dispose, render, deps } = await fixture();
  try {
    const file = {
      url: '/attached/lesson',
      name: 'lesson',
      size: 5,
      type: 'video/webm',
      index: query.index,
    };
    const onProgress = vi.fn();
    const result = await measureReviewMix({
      ...query,
      resource: { ...query.resource, file },
      onProgress,
    });
    expect(result).toMatchObject({ status: 'measured', mainStart: 0, mainDuration: 4 });
    expect(result.normalizedLoudness).toBeCloseTo(-18, 3);
    expect(open).toHaveBeenCalledWith(file, query.signal);
    expect(dispose).toHaveBeenCalledOnce();
    expect(render).toHaveBeenCalledTimes(2);
    expect(onProgress).toHaveBeenLastCalledWith(1);
    query.snapshot.workspace.advanced.audio.normalization = 'tutorial-v1';
    await exportReviewedVideo(query, deps);
    expect(render).toHaveBeenCalledTimes(2);
    expect(deps.writeReviewPackets).toHaveBeenCalledWith(
      expect.objectContaining({
        exportAudio: expect.objectContaining({ masterGain: 10 ** (result.gainDb / 20) }),
      })
    );
    expect(deps.writeReviewFrames).not.toHaveBeenCalled();

    const selection = { kind: 'range' as const, start: 4, end: 6 };
    const part = await measureReviewMix({ ...query, selection });
    expect(part.mainDuration).toBe(2);
    expect(part.gainDb).toBeGreaterThan(result.gainDb);
    expect(render).toHaveBeenCalledTimes(3);
    await exportReviewedVideo({ ...query, destination: 'download', selection }, deps);
    expect(render).toHaveBeenCalledTimes(3);
    expect(deps.writeReviewPackets).toHaveBeenLastCalledWith(
      expect.objectContaining({
        exportAudio: expect.objectContaining({ masterGain: 10 ** (part.gainDb / 20) }),
      })
    );
    query.snapshot.workspace.advanced.audio.original.muted = true;
    expect((await measureReviewMix(query)).status).toBe('silent');
    expect(dispose).toHaveBeenCalledTimes(3);
    query.snapshot.workspace.advanced.audio.original.muted = false;
    const trim = { ...query, selection: { kind: 'range' as const, start: 4.4, end: 5.6 } };
    expect(await measureReviewMix(trim)).toMatchObject({ fragmentOffset: 2, mainDuration: 2 });
    const exact = await measureReviewMix({ ...trim, audioOnly: true });
    expect(exact.fragmentOffset).toBeCloseTo(2.4);
    expect(exact.mainDuration).toBeCloseTo(1.2);
  } finally {
    input.dispose();
  }
});

it('cleans up cancelled and incomplete scans without caching or publishing them', async () => {
  const { query, input, dispose, controller, render, deps } = await fixture();
  try {
    await expect(
      measureReviewMix({ ...query, onProgress: () => controller.abort(new Error('cancel')) })
    ).rejects.toThrow('cancel');
    expect(dispose).toHaveBeenCalledOnce();
    const signal = new AbortController().signal;
    query.snapshot.workspace.advanced.audio.normalization = 'tutorial-v1';
    render.mockImplementationOnce(async function* () {
      const sample = tone(0.1, 0.3);
      try {
        yield sample;
      } finally {
        sample.close();
      }
    });
    await expect(exportReviewedVideo({ ...query, signal }, deps)).rejects.toThrow();
    expect(deps.createSeekableAssetObjectWriter).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(2);
    const fixed = await measureReviewMix({ ...query, signal });
    expect(fixed.status).toBe('measured');
    expect(dispose).toHaveBeenCalledTimes(3);
    await expect(measureReviewMix(query)).rejects.toThrow('cancel');
  } finally {
    input.dispose();
  }
});

it('measures without an encoder and includes bookends only in the full lesson', async () => {
  const { query, input, open, render, dispose, deps } = await fixture();
  try {
    const advanced = query.snapshot.workspace.advanced;
    advanced.ui.mode = 'advanced';
    advanced.audio.normalization = 'tutorial-v1';
    advanced.presentation = createNeutralPresentationSettings();
    advanced.presentation.intro = {
      mode: 'image',
      image: {
        assetId: 'project-asset:intro',
        width: 1280,
        height: 720,
        duration: 1,
        fit: 'contain',
        fillColor: '#000000ff',
        crop: { panX: 0, panY: 0 },
      },
    };
    const { workspace } = query.snapshot;
    const document = replayReviewHistory(
      workspace.history,
      workspace.cursor,
      workspace.source,
      reviewDocumentBaseline(workspace)
    );
    const dips = [{ start: 12_000, end: 12_480, db: 6 }];
    advanced.audio.peakReduction = {
      signal: reviewPeakSignal(document, advanced.ui),
      count: 1,
      dips,
    };
    query.index.frameRate = 30;
    const presentation = vi
      .spyOn(reviewMixRenderers, 'renderPresentationAudio')
      .mockImplementation(async function* (args) {
        expect(args.main.exportAudio?.masterGain).toBe(1);
        expect(args.main.exportAudio?.peakDips).toEqual(
          args.plan.segments.length > 1 ? dips : undefined
        );
        const sample = tone(
          args.plan.totalDurationUs / 1_000_000,
          args.plan.segments.length > 1 ? 1.2 : 0.02,
          2
        );
        try {
          yield sample;
        } finally {
          sample.close();
        }
      });
    const full = await measureReviewMix(query);
    expect(full.mainStart).toBeCloseTo(1);
    expect(full.mainDuration).toBe(4);
    expect(full.truePeak).toBeGreaterThan(0);
    expect(full.gainDb).toBeLessThan(0);
    expect(presentation).toHaveBeenCalledOnce();
    expect(render).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledOnce();
    query.index.processedVideoCodec = 'vp8';
    deps.writeReviewFrames.mockResolvedValue({
      videoPackets: 10,
      audioPackets: 10,
      resultDuration: 5,
      audioRanges: [],
    });
    await exportReviewedVideo(query, deps);
    expect(deps.writeReviewFrames).toHaveBeenCalledWith(
      expect.objectContaining({
        exportAudio: expect.objectContaining({
          peakDips: dips,
          masterGain: 10 ** (full.gainDb / 20),
        }),
      })
    );
    const excerpt = await measureReviewMix({
      ...query,
      selection: { kind: 'range', start: 4, end: 6 },
    });
    expect(excerpt.mainStart).toBe(0);
    expect(excerpt.gainDb).toBeGreaterThan(0);
    expect(presentation).toHaveBeenCalledOnce();
    expect(open).toHaveBeenCalledTimes(2);
    // On the frame path the presentation mixer maps even the main-only excerpt to stereo.
    const trimmed = {
      ...query,
      selection: { kind: 'range' as const, start: 4, end: 6 },
      renderSettings: { frameRate: 30 as const },
    };
    const composed = await measureReviewMix(trimmed);
    expect(composed.mainStart).toBe(0);
    expect(composed.mainDuration).toBe(2);
    expect(composed.presentationStereo).toBe(true);
    expect(excerpt.gainDb - composed.gainDb).toBeCloseTo(3.01, 2);
    expect(presentation).toHaveBeenCalledTimes(2);
    await exportReviewedVideo({ ...trimmed, destination: 'preview' }, deps);
    expect(presentation).toHaveBeenCalledTimes(2);
    expect(deps.writeReviewFrames).toHaveBeenLastCalledWith(
      expect.objectContaining({
        exportAudio: expect.objectContaining({ masterGain: 10 ** (composed.gainDb / 20) }),
      })
    );
    const wav = await measureReviewMix({ ...trimmed, audioOnly: true });
    expect(wav.presentationStereo).toBeUndefined();
    expect(wav.gainDb).toBeCloseTo(excerpt.gainDb);
    expect(presentation).toHaveBeenCalledTimes(2);
  } finally {
    input.dispose();
  }
});

it('releases the editor sequence view and refuses an incomplete mix when a linked source is missing', async () => {
  const { query, input, open, render } = await fixture();
  try {
    const workspace = query.snapshot.workspace;
    const sequence = sequenceFixture(workspace.source.duration);
    const source = sequence.sources[0]!;
    const document = {
      ...replayReviewHistory([], 0, workspace.source, reviewDocumentBaseline(workspace)),
      sequence,
    };
    const read = vi.fn(async () => {
      throw Object.assign(new Error('Missing audio'), { name: 'ReviewSequenceMediaUnavailable' });
    });
    const release = vi.fn();
    const resource = {
      ...query.resource,
      sequenceSource: source,
      sequenceMedia: { bind: () => ({ generation: 1, read, release }) },
    };
    await expect(
      measureReviewMix({ ...query, document, resource, indexAssetId: source.assetId })
    ).rejects.toMatchObject({ reasons: ['asset-missing'] });
    expect(read).toHaveBeenCalledWith(source.id, query.signal);
    expect(release).toHaveBeenCalledOnce();
    expect(open).not.toHaveBeenCalled();
    expect(render).not.toHaveBeenCalled();
  } finally {
    input.dispose();
  }
});

it('renders an exact draft comparison interval independent of keyframes and master gain', async () => {
  const { query, input, render } = await fixture();
  try {
    vi.stubGlobal(
      'AudioBuffer',
      class {
        private plane: Float32Array;
        constructor(options: AudioBufferOptions) {
          this.plane = new Float32Array(options.length);
        }
        getChannelData() {
          return this.plane;
        }
      }
    );
    query.snapshot.workspace.advanced.audio.normalization = 'tutorial-v1';
    const comparison = await renderReviewMixWindow({
      ...query,
      window: { start: 1.8, end: 2.2 },
    });
    const plane = comparison.getChannelData(0);
    expect(plane).toHaveLength(19_200);
    expect(plane[12]).toBeCloseTo(0.1);
    expect(plane[9612]).toBeCloseTo(0.02);
    expect(render).toHaveBeenCalledTimes(2);
    await expect(
      renderReviewMixWindow({ ...query, window: { start: 0, end: 31 } })
    ).rejects.toThrow('window');
    query.index.audioCodec = null;
    expect((await measureReviewMix(query)).status).toBe('no-audio');
  } finally {
    input.dispose();
  }
});
