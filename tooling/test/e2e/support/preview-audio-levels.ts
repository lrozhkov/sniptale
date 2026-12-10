export const previewAudioPilot = {
  amplitude: 0.08,
  frequencies: { voiceover: 1300, music: 3100 },
} as const;

export const previewFadeClips = {
  voiceover: {
    timelineStart: 4,
    duration: 18,
    sourceOffset: 1.5,
    volume: 0.85,
    fadeIn: 1,
    fadeOut: 0.8,
  },
  music: {
    timelineStart: 2,
    duration: 27,
    sourceOffset: 2.25,
    volume: 0.7,
    fadeIn: 0.8,
    fadeOut: 1,
  },
} as const;

type Lane = keyof typeof previewFadeClips;
type Clock = readonly { time: number; elapsedMs: number }[];
export type PreviewAudioLevel = { ms: number; voiceover: number; music: number };
export type PreviewAudioPlateaus = Partial<Record<Lane, number>>;

function median(points: number[]) {
  if (points.length < 5) return null;
  const ordered = points.toSorted((a, b) => a - b);
  return (
    (ordered[Math.floor((ordered.length - 1) / 2)]! + ordered[Math.floor(ordered.length / 2)]!) / 2
  );
}

/** Measure an independent pair of tones on the destination bus at authored envelope phases. */
export function measurePreviewAudioLevels(args: {
  levels: readonly PreviewAudioLevel[];
  displayClock: Clock;
  startMs: number;
  full: boolean;
  clipStart?: number;
  plateaus?: PreviewAudioPlateaus;
}) {
  const { levels, displayClock, startMs, full } = args;
  const first = displayClock[0],
    last = displayClock.at(-1);
  const plateaus = { ...args.plateaus };
  const rows: {
    lane: Lane;
    phase: string;
    time: number;
    expected: number;
    observed: number | null;
  }[] = [];
  let volumeRatio: number | null = null;
  if (!first || !last || first.time >= last.time || !levels.length)
    return { status: 'inconclusive', rows, plateaus, volumeRatio } as const;
  const covered = (time: number) => time > first.time + 0.07 && time < last.time - 0.07;
  const wallTime = (time: number) => {
    const index = displayClock.findIndex((point) => point.time >= time);
    const right = displayClock[index]!,
      left = displayClock[index - 1]!;
    return (
      startMs +
      left.elapsedMs +
      (right.elapsedMs - left.elapsedMs) * ((time - left.time) / (right.time - left.time))
    );
  };
  const sample = (lane: Lane, time: number) => {
    const wall = wallTime(time);
    // A 90 ms window is wider than one browser output period. The median rejects short pulse leakage.
    return median(
      levels.filter((level) => Math.abs(level.ms - wall) <= 45).map((level) => level[lane])
    );
  };
  for (const [lane, clip] of Object.entries(previewFadeClips) as [
    Lane,
    (typeof previewFadeClips)[Lane],
  ][]) {
    if (args.clipStart !== undefined && clip.timelineStart !== args.clipStart) continue;
    const start = clip.timelineStart;
    const end = start + clip.duration;
    const plateauAt = start + clip.fadeIn + 0.45;
    if (covered(plateauAt)) {
      const level = sample(lane, plateauAt);
      if (level && level > previewAudioPilot.amplitude * 0.25) plateaus[lane] = level;
    }
    const plateau = plateaus[lane];
    const references = [
      ['before', start - 0.25, 0],
      ['plateau', plateauAt, 1],
      ['after', end + 0.25, 0],
      ...[0.25, 0.5, 0.75].flatMap((level) => [
        ['fade-in', start + clip.fadeIn * level, level],
        ['fade-out', end - clip.fadeOut * level, level],
      ]),
    ] as readonly (readonly [string, number, number])[];
    for (const [phase, time, expected] of references) {
      if (!full && !covered(time)) continue;
      const observed = covered(time) && plateau ? sample(lane, time) : null;
      rows.push({
        lane,
        phase,
        time,
        expected,
        observed: observed === null ? null : observed / plateau!,
      });
    }
  }
  if (plateaus.voiceover && plateaus.music) volumeRatio = plateaus.voiceover / plateaus.music;
  // One 30 Hz frame of clock error is below five percent of these ramps. Allow headroom for Opus.
  const phaseError = rows.some(
    (row) =>
      row.observed !== null &&
      Math.abs(row.observed - row.expected) > (row.expected === 0 ? 0.12 : 0.15)
  );
  const volumeError =
    volumeRatio !== null &&
    Math.abs(
      volumeRatio / (previewFadeClips.voiceover.volume / previewFadeClips.music.volume) - 1
    ) > 0.15;
  const havePhase = rows.some((row) => row.phase.startsWith('fade-') && row.observed !== null);
  const missing =
    (full && volumeRatio === null) || rows.some((row) => row.observed === null) || !havePhase;
  return {
    status: phaseError || volumeError ? 'failed' : missing ? 'inconclusive' : 'passed',
    rows,
    plateaus,
    volumeRatio,
  } as const;
}
