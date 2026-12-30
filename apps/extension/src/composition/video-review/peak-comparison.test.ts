import { afterEach, expect, it, vi } from 'vitest';
import { createReviewMixMeter } from '../../features/video/audio/loudness';
import { replayReviewHistory } from '../../features/video/review/document';
import { sequenceFixture } from '../../features/video/review/montage/test-support';
import { Pcm } from '../../workflows/video-review/audio-clip-parity.test-support';
import { createReviewExportFixture } from '../../workflows/video-review/export-lifecycle.test-support';
import { activeReviewPeakDips, createReviewMixCache } from '../../workflows/video-review/mix-cache';
import { peakAudition, peakChoices, peakTrial, readPeakSample } from './peak-comparison';
import type { MixSource } from './use-project-sound';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('skips bookends and cuts, maps an entire double click and bounds the sample by the next cut', async () => {
  const { args, deps } = createReviewExportFixture();
  const { workspace } = args.snapshot;
  const ui = workspace.advanced.ui;
  ui.mode = 'advanced';
  const sequence = sequenceFixture(6);
  sequence.structure = {
    markers: [],
    scenes: [
      { id: 'one', start: 1, end: 2, excluded: true, title: '', chapter: false },
      { id: 'two', start: 3, end: 4, excluded: true, title: '', chapter: false },
    ],
  };
  const document = { ...replayReviewHistory([], 0, workspace.source), sequence };
  const source: MixSource = {
    snapshot: { snapshot: args.snapshot, document },
    resource: await deps.loadVideoReviewSource(),
    index: args.index,
    renderSettings: { frameRate: 0 },
    cache: createReviewMixCache(),
  };
  const dip = (time: number) => ({
    start: Math.round(time * 48000),
    end: Math.round(time * 48000) + 240,
    db: 5,
  });
  const report = {
    ...createReviewMixMeter().finish(),
    mainStart: 1,
    mainDuration: 3.999999,
    peaks: [0.5, 1.5, 1.99, 2.1, 4.9, 5.1].map((time) => ({
      time,
      dips: time === 2.1 ? [dip(time), dip(2.2)] : [dip(time)],
    })),
  };
  const choices = peakChoices(source, report, 5.999999);
  expect(choices.map((c) => c.time)).toEqual([1.5, 2.1, 4.9]);
  expect(choices[0]!.window).toEqual({ start: 0, end: 1 });
  expect(choices[1]!.window).toEqual({ start: 2, end: 3 });
  expect(choices[2]!.window.end).toBe(5.999999);
  const trial = peakTrial(source, [choices[1]!, choices[2]!]);
  expect(trial.advancedContent.audio.peakReduction?.count).toBe(2);
  expect(activeReviewPeakDips(trial, ui)).toEqual([dip(2.1), dip(2.2), dip(5.9)]);
  expect(document.advancedContent.audio.peakReduction).toBeUndefined();
  await expect(
    readPeakSample({ ...source, index: null }, choices[0]!, new AbortController().signal)
  ).rejects.toThrow('unavailable');
  expect(peakChoices(source, { ...report, peaks: [] }, 6)).toEqual([]);
});

it('matches both versions outside a dip and adds identical headroom to two different master gains', () => {
  vi.stubGlobal('AudioBuffer', Pcm);
  const buffer = new AudioBuffer({ numberOfChannels: 2, sampleRate: 48000, length: 4800 });
  buffer.getChannelData(0).fill(0.1);
  buffer.getChannelData(1).fill(-0.2);
  buffer.getChannelData(0)[600] = 1.2;
  const sample = { buffer, start: 48000 };
  const dips = [{ start: 48500, end: 48700, db: 6 }];
  const local = peakAudition(sample, dips);
  expect(local.before.volume).toBeLessThan(1);
  expect(local.before.volume).toBe(local.after.volume);
  expect(local.before.buffer).toBe(buffer);
  for (const channel of [0, 1]) {
    const source = buffer.getChannelData(channel);
    const result = local.after.buffer.getChannelData(channel);
    expect(result[0]).toBe(source[0]);
    expect(result[600]).toBeCloseTo(source[600]! * 10 ** (-6 / 20), 6);
    expect(result.at(-1)).toBe(source.at(-1));
  }
  expect(buffer.getChannelData(0)[600]).toBeCloseTo(1.2);
  const normalized = peakAudition(sample, dips, 1, 7);
  expect(normalized.after.volume / normalized.before.volume).toBeCloseTo(10 ** (6 / 20), 6);
  expect(normalized.after.volume * normalized.after.buffer.getChannelData(0)[600]!).toBeLessThan(
    0.9
  );
  const unselected = peakAudition(sample, []);
  expect(unselected.after.buffer.getChannelData(0)).toEqual(buffer.getChannelData(0));
});
