import { expect, it } from 'vitest';
import {
  observePreviewAudioAlignment,
  previewAudioAlignmentResults,
  type PreviewAudioObservation,
} from './preview-audio-alignment';

function observed(scene: 'calibration' | 'voiceover', soundDelay = 0): PreviewAudioObservation {
  const seconds = [1, 2, 3];
  return {
    scene,
    window: { start: 10000, end: 14000 },
    displayClock: [
      { time: 0, elapsedMs: 0 },
      { time: 4, elapsedMs: 4000 },
    ],
    flashesMs: seconds.map((t) => 10000 + t * 1000 + 55),
    ...(scene === 'calibration'
      ? {
          nativeFlashFrames: seconds.map((t) => ({
            mediaTime: t,
            expectedDisplayMs: 10000 + t * 1000,
          })),
        }
      : {}),
    output: [
      {
        framesRead: 192000,
        missingFrames: 0,
        clockPairs: 80,
        sampleRate: 48000,
        onsetsMs: {
          original: scene === 'calibration' ? seconds.map((t) => 10000 + t * 1000) : [],
          voiceover: scene === 'voiceover' ? seconds.map((t) => 10200 + t * 1000 + soundDelay) : [],
          music: [],
        },
      },
    ],
  };
}

it('requires the trimmed music pulse and rejects voice or music outside its authored clip', () => {
  const expected = observed('calibration');
  const bus = expected.output[0]!;
  const sample: PreviewAudioObservation = {
    ...expected,
    scene: 'staggered',
    output: [
      { ...bus, onsetsMs: { ...bus.onsetsMs, music: [11000, 12150, 13150], voiceover: [12500] } },
    ],
  };
  const result = observePreviewAudioAlignment(sample, true);
  expect(result.missing).toEqual([]);
  expect(result.pairs.music.map((p) => p.time)).toEqual([2.15, 3.15]);
  expect(result.extra).toEqual([
    { lane: 'voiceover', elapsedMs: 2500 },
    { lane: 'music', elapsedMs: 1000 },
  ]);
  const premature = observePreviewAudioAlignment(
    { ...sample, output: [{ ...bus, onsetsMs: { ...bus.onsetsMs, music: [11980, 13150] } }] },
    true
  );
  expect(premature.missing).toEqual([{ lane: 'music', time: 2.15 }]);
  expect(premature.extra).toEqual([{ lane: 'music', elapsedMs: 1980 }]);
});

it('separates lookup by transport time from calibrated screen and audio output time', () => {
  const sample = (play: string, input: PreviewAudioObservation, group = 'device') => ({
    group,
    play,
    recipe: input.scene,
    fps: 30,
    nativeReference: input.scene === 'calibration',
    observation: observePreviewAudioAlignment(input, true),
  });
  const results = previewAudioAlignmentResults([
    sample('1', observed('calibration')),
    sample('2', observed('calibration')),
    sample('1', observed('voiceover')),
    sample('2', observed('voiceover', 67)),
    sample('1', observed('voiceover'), 'other screen'),
  ]);
  expect(results.map((r) => r.status)).toEqual([
    'passed',
    'passed',
    'passed',
    'failed',
    'inconclusive',
  ]);
  expect(results[3]).toMatchObject({
    calibrationMs: 55,
    offsetsMs: expect.arrayContaining([
      {
        lane: 'voiceover',
        time: 1.2,
        rawMs: expect.closeTo(-12, 8),
        correctedMs: expect.closeTo(-67, 8),
      },
    ]),
  });
});

it('keeps lost, unexpected and muted events and refuses incomplete observations', () => {
  const input = observed('voiceover');
  const bus = input.output[0]!;
  const observation = observePreviewAudioAlignment(
    {
      ...input,
      flashesMs: input.flashesMs.slice(1),
      output: [
        { ...bus, onsetsMs: { original: [11100], voiceover: [11200, 11240, 13200], music: [] } },
      ],
    },
    true
  );
  expect(observation.missing).toEqual([
    { lane: 'screen', time: 1 },
    { lane: 'voiceover', time: 2.2 },
  ]);
  expect(observation.extra).toEqual([
    { lane: 'original', elapsedMs: 1100 },
    { lane: 'voiceover', elapsedMs: 1240 },
  ]);
  expect(
    observePreviewAudioAlignment({ ...input, output: [{ ...bus, missingFrames: 480 }] }, true).valid
  ).toBe(false);
  expect(
    observePreviewAudioAlignment(
      { ...input, displayClock: [...input.displayClock].reverse() },
      true
    ).valid
  ).toBe(false);
  expect(observePreviewAudioAlignment(input, false).valid).toBe(false);
});

it('distinguishes a flash missed by the observer from a missing flash on a sampled screen', () => {
  const input = observed('calibration');
  const scene = { ...input, flashesMs: input.flashesMs.slice(2) };
  const samplesMs = Array.from({ length: 401 }, (_, i) => i * 10).filter(
    (time) => time < 975 || time > 1075
  );
  const result = observePreviewAudioAlignment(scene, true, { samplesMs, frameMs: 1000 / 30 });
  expect(result.unobserved).toEqual([1]);
  expect(result.missing).toEqual([{ lane: 'screen', time: 2 }]);
  expect(
    observePreviewAudioAlignment(
      {
        ...input,
        flashesMs: [...input.flashesMs, input.flashesMs[0]!],
      },
      true
    ).extra
  ).toEqual([{ lane: 'screen', elapsedMs: 1055 }]);
});

it('requires two independently stable reference plays before accepting the product', () => {
  const sample = (play: string, soundDelay: number, nativeReference: boolean) => {
    const input = observed('calibration');
    input.flashesMs = input.flashesMs.map((time) => time + soundDelay);
    return {
      play,
      group: 'device',
      fps: 30,
      recipe: 'calibration',
      nativeReference,
      observation: observePreviewAudioAlignment(input, true),
    };
  };
  const product = sample('1', 40, false);
  expect(previewAudioAlignmentResults([sample('1', 0, true), product])[1]?.status).toBe(
    'inconclusive'
  );
  const unstable = previewAudioAlignmentResults([
    sample('1', 0, true),
    sample('2', 80, true),
    product,
  ]);
  expect(unstable[2]).toMatchObject({ status: 'inconclusive', referenceStable: false });
});

it('calibrates the screen against expectedDisplayTime independently of the native audio route', () => {
  const native = observed('calibration');
  const bus = native.output[0]!;
  const capture = {
    ...native,
    nativeFlashFrames: [1, 2, 3].map((time) => ({
      mediaTime: time,
      expectedDisplayMs: 10000 + 1000 * time + 55,
    })),
    output: [
      { ...bus, onsetsMs: { ...bus.onsetsMs, original: bus.onsetsMs.original.map((t) => t + 85) } },
    ],
  };
  const sample = (play: string, input: PreviewAudioObservation, nativeReference: boolean) => ({
    group: 'device',
    play,
    fps: 30,
    recipe: input.scene,
    nativeReference,
    observation: observePreviewAudioAlignment(input, true),
  });
  const product = observed('voiceover', 35);
  const results = previewAudioAlignmentResults([
    sample('1', capture, true),
    sample('2', capture, true),
    sample('1', product, false),
  ]);
  expect(results[2]).toMatchObject({ calibrationMs: 0, referenceAvMs: -30, status: 'passed' });
  expect(results[2]!.offsetsMs[0]!.correctedMs).toBeCloseTo(20);
});
