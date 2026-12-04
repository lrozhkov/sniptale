import type { AudioScene } from './preview-audio-landmarks';

const lanes = ['original', 'voiceover', 'music'] as const;
type Lane = (typeof lanes)[number];
export interface PreviewAudioObservation {
  scene: AudioScene;
  window: { start: number; end: number };
  displayClock: readonly { time: number; elapsedMs: number }[];
  flashesMs: readonly number[];
  nativeFlashFrames?: readonly { mediaTime: number; expectedDisplayMs: number }[];
  output: readonly {
    framesRead: number;
    missingFrames: number;
    clockPairs: number;
    sampleRate: number;
    onsetsMs: Record<Lane, readonly number[]>;
  }[];
}

// These are the authored fixture events. Using independent result times also catches a broken transport map.
export function previewAudioFixtureTimes(scene: AudioScene) {
  const original: number[] = [];
  for (let second = 0; second < 40; second++) {
    if (scene === 'calibration' || second < 10) original.push(second);
    else if (second >= 11.5 && second < 14.5) original.push(second - 1.5);
    else if (second >= 14.5 && second < 20.5) original.push(13 + (second - 14.5) / 2);
    else if (second >= 20.5 && second < 23.5) original.push(16 + second - 20.5);
    else if (second >= 23.5) original.push(20 + second - 23.5);
  }
  // The staggered voice starts at 4 using source 1.5, and music starts at 2 using source 2.25.
  const voiceover =
    scene === 'staggered'
      ? Array.from({ length: 18 }, (_, second) => second + 4.7)
      : Array.from({ length: 32 }, (_, second) => second + 0.2);
  const music =
    scene === 'staggered'
      ? Array.from({ length: 27 }, (_, second) => second + 2.15)
      : Array.from({ length: 32 }, (_, second) => second + 0.4);
  return { original, voiceover, music };
}

type Pair = { time: number; offsetMs: number };

/** Pair observed screen and output landmarks. The transport clock identifies each pulse but does not measure its offset. */
export function observePreviewAudioAlignment(
  input: PreviewAudioObservation,
  validCapture: boolean,
  screenCoverage?: { samplesMs: readonly number[]; frameMs: number }
) {
  const { displayClock, output, scene } = input;
  const first = displayClock[0],
    last = displayClock.at(-1),
    bus = output[0];
  const pairs: Record<Lane, Pair[]> = { original: [], voiceover: [], music: [] };
  const missing: { lane: Lane | 'screen'; time: number }[] = [];
  const extra: { lane: Lane | 'screen'; elapsedMs: number }[] = [];
  const unobserved: number[] = [];
  const nativeScreenOffsetsMs: number[] = [];
  const observed = { scene, pairs, missing, extra, unobserved, nativeScreenOffsetsMs };
  if (
    !validCapture ||
    !first ||
    !last ||
    first.time >= last.time ||
    output.length !== 1 ||
    !bus ||
    bus.framesRead <= 0 ||
    bus.missingFrames !== 0 ||
    bus.sampleRate <= 0 ||
    bus.clockPairs < 2 ||
    !displayClock.every(
      (p, i) =>
        Number.isFinite(p.time) &&
        Number.isFinite(p.elapsedMs) &&
        (!i ||
          (p.time >= displayClock[i - 1]!.time && p.elapsedMs >= displayClock[i - 1]!.elapsedMs))
    )
  )
    return { ...observed, valid: false };
  const wall = (time: number) => {
    const i = displayClock.findIndex((p) => p.time >= time);
    const right = displayClock[i]!,
      left = displayClock[i - 1]!;
    const fraction = (time - left.time) / (right.time - left.time);
    return input.window.start + left.elapsedMs + fraction * (right.elapsedMs - left.elapsedMs);
  };
  function match(lane: Lane | 'screen', times: readonly number[], stamps: readonly number[]) {
    // Leave room for complete pulses at both measurement boundaries, including after a ruler seek.
    const expected = times.filter((t) => t >= first!.time + 0.5 && t <= last!.time - 0.4);
    const found = new Map<number, number>();
    if (!expected.length) return found;
    // The closest two same-channel events in this fixture are 500 ms apart at double speed.
    const radius = 225;
    const candidates = stamps.filter(
      (t) => t >= wall(expected[0]!) - radius && t <= wall(expected.at(-1)!) + radius
    );
    for (const time of expected) {
      const deadline = wall(time);
      const closest = candidates.reduce((best, stamp, index) => {
        const distance = Math.abs(stamp - deadline);
        return distance < radius && (best < 0 || distance < Math.abs(candidates[best]! - deadline))
          ? index
          : best;
      }, -1);
      if (closest >= 0) {
        found.set(time, candidates.splice(closest, 1)[0]!);
        continue;
      }
      const elapsed = deadline - input.window.start;
      const blind =
        lane === 'screen' &&
        screenCoverage &&
        screenCoverage.samplesMs.some(
          (end, i, samples) =>
            i > 0 &&
            end > elapsed - radius &&
            samples[i - 1]! < elapsed + radius &&
            end - samples[i - 1]! >= screenCoverage.frameMs
        );
      if (blind) unobserved.push(time);
      else missing.push({ lane, time });
    }
    for (const stamp of candidates) extra.push({ lane, elapsedMs: stamp - input.window.start });
    return found;
  }
  const grid = previewAudioFixtureTimes(scene);
  const screen = match('screen', grid.original, input.flashesMs);
  for (const frame of input.nativeFlashFrames ?? []) {
    const time = Math.round(frame.mediaTime);
    const pixels = screen.get(time);
    if (
      pixels !== undefined &&
      Math.abs(time - frame.mediaTime) < 0.001 &&
      Number.isFinite(frame.expectedDisplayMs)
    )
      nativeScreenOffsetsMs.push(pixels - frame.expectedDisplayMs);
  }
  for (const lane of lanes) {
    if (
      scene !== 'mix' &&
      scene !== 'staggered' &&
      scene !== lane &&
      !(lane === 'original' && scene === 'calibration')
    ) {
      for (const stamp of bus.onsetsMs[lane])
        extra.push({ lane, elapsedMs: stamp - input.window.start });
      continue;
    }
    let stamps = bus.onsetsMs[lane];
    if (scene === 'staggered' && lane !== 'original') {
      const [start, end] = lane === 'music' ? ([2, 29] as const) : ([4, 22] as const);
      const lower = first.time + 0.5,
        upper = last.time - 0.4;
      if (lower < upper) {
        const from = wall(lower),
          through = wall(upper);
        const boundary = (time: number) =>
          time <= first.time ? -Infinity : time >= last.time ? Infinity : wall(time);
        const before = boundary(start),
          after = boundary(end);
        stamps = stamps.filter((stamp) => {
          if (stamp < from || stamp > through || (stamp >= before && stamp < after)) return true;
          extra.push({ lane, elapsedMs: stamp - input.window.start });
          return false;
        });
      }
    }
    for (const [time, audio] of match(lane, grid[lane], stamps)) {
      let nearest: number | undefined;
      for (const landmark of screen.keys()) {
        if (nearest === undefined || Math.abs(time - landmark) < Math.abs(time - nearest))
          nearest = landmark;
      }
      if (nearest !== undefined)
        pairs[lane].push({
          time,
          offsetMs: screen.get(nearest)! - audio - 1000 * (nearest - time),
        });
    }
  }
  return { ...observed, valid: true };
}

export type AudioAlignmentSample = {
  group: string;
  recipe: string;
  play: string;
  fps: number;
  nativeReference?: boolean;
  observation: ReturnType<typeof observePreviewAudioAlignment>;
};

function median(values: readonly number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  return sorted.length
    ? (sorted[Math.floor(sorted.length / 2)]! + sorted[Math.floor((sorted.length - 1) / 2)]!) / 2
    : null;
}

/** Use fresh clean controls from the same run and hardware configuration for each result. */
export function previewAudioAlignmentResults(samples: readonly AudioAlignmentSample[]) {
  return samples.map(({ group, recipe, play, fps, observation, nativeReference }) => {
    const clean = samples.filter(
      (s) =>
        s.group === group &&
        s.nativeReference &&
        s.observation.scene === 'calibration' &&
        s.observation.valid &&
        !s.observation.missing.length &&
        !s.observation.extra.length &&
        !s.observation.unobserved.length &&
        s.observation.nativeScreenOffsetsMs.length >= 2 &&
        s.observation.pairs.original.length > 0
    );
    const bothPlays = clean.some((s) => s.play === '1') && clean.some((s) => s.play === '2');
    const offsets = clean.flatMap((s) => s.observation.nativeScreenOffsetsMs);
    const calibrationMs = bothPlays ? median(offsets) : null;
    const referenceAvMs = bothPlays
      ? median(clean.flatMap((s) => s.observation.pairs.original.map((p) => p.offsetMs)))
      : null;
    const toleranceMs = 1000 / fps;
    const referenceStable =
      calibrationMs !== null &&
      offsets.every((value) => Math.abs(value - calibrationMs) <= toleranceMs);
    const offsetsMs = lanes.flatMap((lane) =>
      observation.pairs[lane].map((pair) => ({
        lane,
        time: pair.time,
        rawMs: pair.offsetMs,
        correctedMs: calibrationMs === null ? null : pair.offsetMs - calibrationMs,
      }))
    );
    const status = !observation.valid
      ? 'inconclusive'
      : observation.missing.length || observation.extra.length
        ? 'failed'
        : !referenceStable || !offsetsMs.length
          ? 'inconclusive'
          : !nativeReference && offsetsMs.some((p) => Math.abs(p.correctedMs!) > toleranceMs)
            ? 'failed'
            : observation.unobserved.length
              ? 'inconclusive'
              : 'passed';
    return {
      recipe,
      play,
      status,
      calibrationMs,
      referenceAvMs,
      referenceStable,
      toleranceMs,
      missing: observation.missing,
      extra: observation.extra,
      unobserved: observation.unobserved,
      offsetsMs,
    };
  });
}
