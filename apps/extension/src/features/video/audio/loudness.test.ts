import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { createReviewMixMeter, createReviewPeakComparison } from './loudness';
import { applyReviewPeakEnvelope, reviewPeakEnvelope } from './peak-reduction';

function tone(level = 0.1) {
  return Float32Array.from({ length: 48_000 }, (_, i) => level * Math.sin((i * Math.PI) / 24));
}

async function mono16(path: string) {
  const wav = await readFile(path);
  const start = wav.indexOf('data') + 8;
  return Float32Array.from(
    { length: wav.readUInt32LE(start - 4) / 2 },
    (_, i) => wav.readInt16LE(start + 2 * i) / 32768
  );
}

it('matches the independent EBU R128 reading of the speech fixture and preserves levels across chunks', async () => {
  const voice = await mono16('tooling/test/e2e/fixtures/review-voice-speech.wav');
  const whole = createReviewMixMeter();
  whole.push([voice]);
  // Independent FFmpeg ebur128 measurement rounded to 0.1 LU.
  const report = whole.finish();
  expect(report.peaks).toBeUndefined();
  expect(Math.abs(report.loudness! + 17)).toBeLessThan(0.1);
  // The interpolation filters differ. Bound the estimate against the same FFmpeg readout.
  expect(Math.abs(report.truePeak! + 4.4)).toBeLessThan(0.3);
  expect(report.normalizedLoudness).toBeCloseTo(-18, 3);
  const split = createReviewMixMeter();
  for (let i = 0; i < voice.length; i += 2231) split.push([voice.subarray(i, i + 2231)]);
  expect(split.finish().loudness).toBeCloseTo(report.loudness!, 8);
  expect(split.finish().truePeak).toBe(report.truePeak);
  expect(split.finish().peakTime).toBe(report.peakTime);
  expect(() => split.push([voice])).toThrow('closed');
});

it('keeps the phrase balance of a quiet lesson, detects summed overloads and locates a limiting click', async () => {
  const read = (pcm: Float32Array) => {
    const meter = createReviewMixMeter({ collectPeaks: true });
    meter.push([pcm]);
    return meter.finish();
  };
  const speech = await mono16('tooling/test/e2e/fixtures/review-voice-speech.wav');
  const pause = Math.round(2.44 * 48_000);
  const voice = speech.map((sample, i) => (i < pause ? sample : sample * 10 ** (-8 / 20)));
  const quiet = voice.map((sample) => sample * 10 ** (-6.5 / 20));
  const report = read(quiet);
  expect(report.peaks).toEqual([]);
  // Independent ebur128 readings rounded to tenths, allowing for the PCM16 reference.
  expect(Math.abs(report.loudness! + 26)).toBeLessThan(0.15);
  expect(Math.abs(report.gainDb - 8)).toBeLessThan(0.15);
  const corrected = quiet.map((sample) => sample * 10 ** (report.gainDb / 20));
  expect(Math.abs(read(corrected).loudness! + 18)).toBeLessThan(0.5);
  const difference = (pcm: Float32Array) =>
    read(pcm.subarray(0, pause)).loudness! - read(pcm.subarray(pause)).loudness!;
  expect(difference(corrected)).toBeCloseTo(difference(quiet), 4);
  expect(read(voice).overloadTime).toBeNull();
  const doubled = read(voice.map((sample) => sample + sample));
  expect(doubled.overloadTime).not.toBeNull();
  expect(Math.abs(doubled.loudness! + 13.5)).toBeLessThan(0.15);
  expect(doubled.gainDb).toBeLessThan(0);

  const click = await mono16('apps/extension/public/action-sounds/v1/mouse-click.wav');
  const effect = Float32Array.from(
    { length: Math.floor((click.length * 48_000) / 44_100) },
    (_, i) => {
      const at = (i * 44_100) / 48_000;
      const first = Math.floor(at);
      const sample = click[first]!;
      return sample + ((click[first + 1] ?? 0) - sample) * (at - first);
    }
  );
  const peak = effect.reduce((maximum, sample) => Math.max(maximum, Math.abs(sample)), 0);
  const mixed = quiet.map(
    (sample, i) => sample + ((effect[i - pause] ?? 0) * 10 ** (-3 / 20)) / peak
  );
  const limited = read(mixed);
  expect(limited.limited).toBe(true);
  expect(limited.peakTime).toBeGreaterThanOrEqual((pause - 6) / 48_000);
  expect(limited.peakTime).toBeLessThan((pause + effect.length + 6) / 48_000);
  expect(limited.normalizedLoudness).toBeLessThan(-18.5);
  expect(
    read(mixed.map((sample) => sample * 10 ** (limited.gainDb / 20))).truePeak
  ).toBeLessThanOrEqual(-1);
  expect(limited.peaks).toHaveLength(1);
  const clickGroup = limited.peaks![0]!;
  expect(clickGroup.time).toBe(limited.peakTime);
  expect(clickGroup.dips).toHaveLength(2);
  const [down, up] = clickGroup.dips;
  // The start of each plateau can move one 5 ms window from the peak.
  expect(Math.abs(up!.start - down!.start - 5040)).toBeLessThanOrEqual(480);
  const repaired = mixed.slice();
  applyReviewPeakEnvelope(repaired, 0, reviewPeakEnvelope(clickGroup.dips));
  const between = pause + 2400;
  expect(repaired[between]).toBe(mixed[between]);
  const after = read(repaired);
  const output = read(repaired.map((sample) => sample * 10 ** (after.gainDb / 20)));
  expect(Math.abs(output.loudness! + 18)).toBeLessThan(0.5);
  expect(output.truePeak).toBeLessThanOrEqual(-1);
});

it('matches overloads by time, channel and interpolation phase even across windows', () => {
  const known = new Float32Array(400);
  known[10] = 1.3;
  known[200] = 1.3;
  const quiet = new Float32Array(400);
  const later = quiet.slice();
  later[200] = 1.1;
  expect(createReviewPeakComparison()([known, quiet], [known, quiet])).toBeUndefined();
  expect(createReviewPeakComparison()([known, quiet], [known, later])).toBeCloseTo(200 / 48000, 4);
  const old = quiet.slice();
  old[10] = 1.3;
  const added = old.slice();
  added.set([0.96, 0.96], 199);
  const compare = createReviewPeakComparison();
  expect(compare([old.subarray(0, 200)], [added.subarray(0, 200)], false)).toBeUndefined();
  expect(compare([old.subarray(200)], [added.subarray(200)])).toBeCloseTo(200 / 48000, 4);
  expect(() => compare([old], [quiet.subarray(1)])).toThrow('Unaligned');
});

it('uses K weighting and relative gating across all channels, preserving antiphase energy', () => {
  const left = tone();
  const right = tone(-0.1);
  const mono = createReviewMixMeter();
  mono.push([left]);
  expect(Math.abs(mono.finish().loudness! + 23)).toBeLessThan(0.1);
  const stereo = createReviewMixMeter();
  stereo.push([left, right]);
  expect(stereo.finish().loudness! - mono.finish().loudness!).toBeCloseTo(3.0103, 3);
  const gated = createReviewMixMeter();
  const low = tone(0.001);
  gated.push([left]);
  gated.push([low]);
  const reference = gated.finish().loudness;
  const longer = createReviewMixMeter();
  longer.push([left]);
  for (let i = 0; i < 4; i++) longer.push([low]);
  expect(longer.finish().loudness).toBeCloseTo(reference!, 5);
  const surround = createReviewMixMeter();
  const zero = new Float32Array(left.length);
  surround.push([zero, zero, zero, tone(0.9), left, zero]);
  expect(surround.finish().loudness! - mono.finish().loudness!).toBeCloseTo(1.49, 2);
  expect(surround.finish().peakChannel).toBe(3);
});

it('protects against an intersample peak spanning two chunks even when no sample exceeds 1', () => {
  const meter = createReviewMixMeter({ collectPeaks: true });
  const speech = tone(0.03);
  speech.set([0, 0.96, 0.96, 0], 24_000);
  meter.push([speech.subarray(0, 24_002)]);
  meter.push([speech.subarray(24_002)]);
  const report = meter.finish();
  expect(report.overloadTime).toBeNull();
  expect(report.truePeak).toBeGreaterThan(0);
  expect(report.peakTime).toBeCloseTo(0.5, 3);
  expect(report.peaks).toHaveLength(1);
  expect(report.peaks![0]!.time).toBe(report.peakTime);
  expect(report.peaks![0]!.dips[0]!.db).toBe(9);
  expect(report.gainDb).toBeLessThan(0);
  expect(report.limited).toBe(true);
  expect(report.normalizedTruePeak).toBeLessThanOrEqual(-1);
  expect(report.normalizedLoudness).toBeLessThan(-18);
  const output = createReviewMixMeter();
  output.push([speech.map((value) => value * 10 ** (report.gainDb / 20))]);
  expect(output.finish().truePeak).toBeLessThanOrEqual(-1);
  expect(output.finish().loudness).toBeCloseTo(report.normalizedLoudness!, 5);
});

it('retains the first sample overload separately from the strongest later peak and flushes the tail', () => {
  const meter = createReviewMixMeter({ collectPeaks: true });
  const left = tone();
  const right = tone();
  left[300] = 1;
  right[400] = -1.02;
  left.set([1.2, 1.2], 47_998);
  meter.push([left, right]);
  const report = meter.finish();
  expect(report.peakChannel).toBe(0);
  expect(report.peakTime).toBeGreaterThan(0.999);
  expect(report.overloadTime).toBe(400 / 48_000);
  expect(report.truePeak).toBeGreaterThan(20 * Math.log10(1.2));
  expect(report.normalizedTruePeak).toBeLessThanOrEqual(-1);
  expect(report.peaks).toHaveLength(2);
  expect(report.peaks!.at(-1)!.time).toBe(report.peakTime);
  expect(report.peaks!.at(-1)!.dips[0]!.end).toBe(left.length);
});

it('distinguishes no source, silence and insufficient duration and rejects invalid PCM', () => {
  expect(createReviewMixMeter().finish().status).toBe('no-audio');
  const silent = createReviewMixMeter();
  silent.push([tone(0)]);
  expect(silent.finish()).toMatchObject({
    status: 'silent',
    loudness: null,
    truePeak: null,
    gainDb: 0,
  });
  const short = createReviewMixMeter();
  short.push([tone().subarray(0, 19_199)]);
  expect(short.finish()).toMatchObject({ status: 'too-short', loudness: null, gainDb: 0 });
  expect(short.finish().truePeak).not.toBeNull();
  const invalid = createReviewMixMeter();
  expect(() => invalid.push([])).toThrow('layout');
  expect(() => invalid.push([new Float32Array([NaN])])).toThrow('PCM');
  expect(() => invalid.push([tone(), tone()])).toThrow('layout');
});

it('combines coincident channels and the click pair independently of block and channel order', () => {
  const left = tone(0.06);
  const right = tone(-0.06);
  left[2399] = 0.72;
  right[2399] = -0.65;
  right[7439] = 0.85;
  left[12479] = -0.76;
  right[36000] = 0.8;
  const meter = createReviewMixMeter({ collectPeaks: true });
  meter.push([left, right]);
  const report = meter.finish();
  const groups = report.peaks!;
  expect(groups.map((group) => group.dips.length)).toEqual([2, 1, 1]);
  expect(groups[0]!.time).toBe(report.peakTime);
  expect(Math.abs(groups[0]!.time * 48_000 - 7439)).toBeLessThan(1);
  const split = createReviewMixMeter({ collectPeaks: true });
  for (let i = 0; i < right.length; i += 239) {
    split.push([right.subarray(i, i + 239), left.subarray(i, i + 239)]);
  }
  expect(split.finish().peaks).toEqual(groups);

  const selected = reviewPeakEnvelope(groups[0]!.dips);
  const wetLeft = left.slice();
  const wetRight = right.slice();
  applyReviewPeakEnvelope(wetLeft, 0, selected);
  applyReviewPeakEnvelope(wetRight, 0, selected);
  expect(wetLeft[2399]!).toBeLessThan(left[2399]!);
  expect(wetRight[7439]!).toBeLessThan(right[7439]!);
  expect(wetLeft[2399]! / left[2399]!).toBeCloseTo(wetRight[2399]! / right[2399]!, 6);
  expect(wetLeft.subarray(4000, 6000)).toEqual(left.subarray(4000, 6000));
  expect(wetLeft[12479]).toBe(left[12479]);
  expect(wetRight[36000]).toBe(right[36000]);
});

it('ignores a sustained overload but locates a separate transient before negative master gain', () => {
  const signal = tone(0.3);
  signal.set(tone(1.1).subarray(0, 14_400));
  signal[24_000] = 1.18;
  const meter = createReviewMixMeter({ collectPeaks: true });
  meter.push([signal]);
  const report = meter.finish();
  expect(report.gainDb).toBeLessThan(0);
  expect(report.limited).toBe(false);
  expect(report.peaks).toHaveLength(1);
  const group = report.peaks![0]!;
  expect(group.time).toBeCloseTo(0.5, 4);
  applyReviewPeakEnvelope(signal, 0, reviewPeakEnvelope(group.dips));
  expect(signal[12]).toBeCloseTo(1.1, 6);
  expect(signal[24_000]!).toBeLessThan(1);
});

it('requires a limiting mix or an overload and keeps the original meters on overflow', () => {
  for (const plane of [tone(0), tone(0.4), tone(1.1), Float32Array.of(0.45)]) {
    const meter = createReviewMixMeter({ collectPeaks: true });
    meter.push([plane]);
    expect(meter.finish().peaks).toEqual([]);
  }

  const signal = new Float32Array(513 * 1440);
  for (let i = 0; i < signal.length; i += 1440) signal[i + 120] = 1.25;
  const meter = createReviewMixMeter({ collectPeaks: true });
  meter.push([signal]);
  const report = meter.finish();
  expect(report).toMatchObject({
    peaks: [],
    peakOverflow: true,
    status: 'measured',
    overloadTime: 120 / 48_000,
  });
  expect(report.truePeak).toBeGreaterThan(0);
});
