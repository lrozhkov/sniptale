import { expect, it } from 'vitest';
import {
  createSpeechProbe,
  enhanceSpeechPlane,
  proposeSpeechLevel,
  speechChangeWindow,
} from './speech-levels';

const rate = 16000;

it('covers changes to either fade and both slopes of a shortened phrase', () => {
  const phrases = [{ start: 1, end: 3, gain: 0.75, clarity: false }];
  expect(speechChangeWindow(phrases, { start: 0, end: 1 })).toEqual({ start: 0, end: 1 });
  expect(speechChangeWindow(phrases, { start: 1.06, end: 2.94 })).toEqual({ start: 1, end: 3 });
  const middle = speechChangeWindow(phrases, { start: 1.5, end: 2.5 });
  expect(middle.start).toBeLessThanOrEqual(1.46);
  expect(middle.start).toBeGreaterThan(1.45);
  expect(middle.end).toBeGreaterThanOrEqual(2.54);
  expect(middle.end).toBeLessThan(2.55);
});

function take() {
  const pcm = new Float32Array(2 * rate);
  for (let i = 0; i < pcm.length; i++) {
    const t = i / rate;
    if (t % 1 >= 0.8) continue;
    const gain = 0.25 * (t < 1 ? 1 : 10 ** (-8 / 20));
    const vowel = Math.floor(t * 50) % 4 < 2 ? 0.5 : 1;
    pcm[i] = gain * vowel * Math.sin(2 * Math.PI * 200 * t);
  }
  return pcm;
}

it('matches two voiced phrases across a decoder boundary without flattening the syllables', () => {
  const source = take();
  const probe = createSpeechProbe(rate, 0);
  probe.push([source.subarray(0, 14921)]);
  probe.push([source.subarray(14921)]);
  const { phrases, background } = probe.finish();
  expect(background).toBe(false);
  expect(phrases).toHaveLength(2);
  const a = phrases[0]!,
    b = phrases[1]!;
  expect(a.db - b.db).toBeCloseTo(8, 3);
  const target = (a.db + b.db) / 2;
  const levels = phrases.map((phrase) => ({
    ...phrase,
    gain: proposeSpeechLevel(phrase.db, target, phrase.peak, false),
    clarity: false,
  }));
  const matched = enhanceSpeechPlane(source, 0, rate, levels, 3);
  const result = createSpeechProbe(rate, 0);
  result.push([matched]);
  const final = result.finish().phrases;
  expect(final[0]!.db).toBeCloseTo(final[1]!.db, 2);
  expect(matched[rate + 3420]! / source[rate + 3420]!).toBeCloseTo(levels[1]!.gain, 5);
  expect(matched[rate + 3020]! / source[rate + 3020]!).toBeCloseTo(levels[1]!.gain, 5);
  expect(matched.subarray(13000, 16000)).toEqual(source.subarray(13000, 16000));
});

it('rejects silence, a click, a stationary alert and high frequency noise', () => {
  for (const sample of [
    () => 0,
    (i: number) => (i === 100 ? 0.9 : 0),
    (i: number) => 0.5 * Math.sin((2 * Math.PI * 800 * i) / rate),
    (i: number) => (i % 2 ? 0.2 : -0.2) * (i < 8000 ? 1 : 0.4),
  ]) {
    const probe = createSpeechProbe(rate, 2);
    probe.push([Float32Array.from({ length: rate }, (_, i) => sample(i))]);
    expect(probe.finish().phrases).toEqual([]);
  }
});

it('protects peaks and limits a mixed source to three dB and a separate take to six', () => {
  expect(proposeSpeechLevel(-30, -15, 0.95, false)).toBe(1);
  expect(proposeSpeechLevel(-30, -15, 0.1, true)).toBeCloseTo(10 ** (3 / 20));
  expect(proposeSpeechLevel(-30, -15, 0.1, false)).toBeCloseTo(10 ** (6 / 20));
  expect(proposeSpeechLevel(-21, -21.5, 0.2, false)).toBe(1);
  expect(proposeSpeechLevel(-15, -30, 0.1, false)).toBeCloseTo(10 ** (-6 / 20));
});

it('reconstructs the same presence boost at a seek using only bounded filter context', () => {
  const input = take();
  const levels = [{ start: 0.1, end: 0.7, gain: 1.2, clarity: true }];
  const output = enhanceSpeechPlane(input, 0, rate, levels, 3);
  const seek = enhanceSpeechPlane(input.subarray(3997, 6003), 3997, rate, levels, 3);
  expect(output.subarray(4000, 6000)).toEqual(seek.subarray(3, -3));
  expect(output[1600]).toBe(input[1600]);
  expect(output[1601]! / input[1601]!).toBeCloseTo(1, 2);
  expect(output[4020]).toBeGreaterThan(input[4020]! * levels[0]!.gain);
  expect(output[16020]).toBe(input[16020]);
});
