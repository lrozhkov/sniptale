import { renderTempoBuffer } from '../../features/video/audio/tempo-buffer';
import { audioTempoClock } from '../../features/video/review/advanced/audio-plan';
import { SpeedRamp } from '../../features/video/review/speed-ramp';
import { afterEach, beforeEach, it, vi } from 'vitest';
import { Pcm, createParitySource, expectAudioClipWindows } from './audio-clip-parity.test-support';

beforeEach(() => vi.stubGlobal('AudioBuffer', Pcm));
afterEach(() => vi.unstubAllGlobals());

it('preserves bitwise streaming parity for late windows in a 170-second native-rate stereo source', async () => {
  const source = createParitySource({
    sampleRate: 44100,
    sourceOffset: 70.25,
    duration: 5,
    rate: 1.5,
    sourceSeconds: 170,
  });
  await expectAudioClipWindows({
    source,
    clip: {
      lane: 'voiceover',
      clipId: 'voice',
      source: { kind: 'project' as const, assetId: 'voice' },
      timelineStart: 0,
      sourceOffset: 70.25,
      duration: 5,
      playbackRate: 1.5,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
    },
    windows: [
      [3.1, 3.7],
      [3.7, 4.5],
    ],
  });
}, 30_000);

it('keeps the same samples through both edges of a speed ramp after a backward seek', async () => {
  const shape = {
    sourceStart: 2,
    sourceEnd: 6,
    inSeconds: 0.2,
    outSeconds: 0.4,
    curve: 'smooth',
  } as const;
  const ramp = SpeedRamp.create(shape, { mode: 'speed', rate: 4 }).window(
    shape.sourceStart,
    shape.sourceEnd
  );
  const duration = shape.sourceEnd - shape.sourceStart;
  const source = createParitySource({ sampleRate: 48000, sourceOffset: 2, duration, rate: 1 });
  const preview = await renderTempoBuffer(source, {
    start: 2,
    duration,
    rate: 4,
    motion: { duration: ramp.duration, sourceSeconds: audioTempoClock(ramp)! },
  });
  await expectAudioClipWindows({
    source,
    preview,
    clip: {
      lane: 'original',
      clipId: 'ramp',
      source: { kind: 'sequence', sourceId: 'screen' },
      timelineStart: 0,
      sourceOffset: 2,
      duration: ramp.duration,
      playbackRate: 4,
      ramp,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
    },
    windows: [
      // Cross the entry at 200 ms and exit at 825 ms, then seek back across the entry.
      [0.075, 0.425],
      [0.425, 0.9],
      [0.9, 1.19],
      [0.14, 0.3],
    ],
  });
});
