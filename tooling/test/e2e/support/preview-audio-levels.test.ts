import { expect, it } from 'vitest';
import { measurePreviewAudioLevels } from './preview-audio-levels';

const phase = (time: number, start: number, end: number, enter: number, leave: number) =>
  Math.max(0, Math.min(1, (time - start) / enter, (end - time) / leave));
const levels = Array.from({ length: 3001 }, (_, step) => ({
  ms: 10000 + step * 10,
  voiceover: 0.08 * 0.85 * phase(step / 100, 4, 22, 1, 0.8),
  music: 0.08 * 0.7 * phase(step / 100, 2, 29, 0.8, 1),
}));
const args = {
  levels,
  displayClock: [
    { time: 0, elapsedMs: 0 },
    { time: 30, elapsedMs: 30000 },
  ],
  startMs: 10000,
  full: true,
};

it('separately measures audible fades, trimmed boundaries, and relative track volume', () => {
  const result = measurePreviewAudioLevels(args);
  expect(result).toMatchObject({ status: 'passed', volumeRatio: expect.closeTo(0.85 / 0.7) });
  expect(result.rows).toHaveLength(18);
  const noFade = levels.map((point) => ({ ...point, voiceover: point.voiceover ? 0.068 : 0 }));
  expect(measurePreviewAudioLevels({ ...args, levels: noFade }).status).toBe('failed');
  const badVolume = levels.map((point) => ({ ...point, music: point.music * 1.35 }));
  expect(measurePreviewAudioLevels({ ...args, levels: badVolume }).status).toBe('failed');
  const continuous = levels.map((point) => ({ ...point, music: point.music || 0.056 }));
  expect(measurePreviewAudioLevels({ ...args, levels: continuous }).status).toBe('failed');
});

it('checks the phase after a seek inside a fade with the captured plateau', () => {
  const result = measurePreviewAudioLevels({
    ...args,
    full: false,
    clipStart: 2,
    plateaus: { music: 0.056 },
    displayClock: [
      { time: 28.1, elapsedMs: 28100 },
      { time: 30, elapsedMs: 30000 },
    ],
  });
  expect(result.status).toBe('passed');
  expect(result.rows.map((row) => row.phase)).toEqual([
    'after',
    'fade-out',
    'fade-out',
    'fade-out',
  ]);
  expect(measurePreviewAudioLevels({ ...args, levels: levels.slice(0, 50) }).status).toBe(
    'inconclusive'
  );
});
