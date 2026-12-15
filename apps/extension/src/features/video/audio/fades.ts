import { firstGainPointAfter, audioGainAt, type AudioGainPoint } from './source-envelope';
/** Shared authoring limit. Rendering preserves the phase of existing longer fades. */
export const MAX_AUDIO_FADE_SECONDS = 60;
export const audioFadeField = {
  min: 0,
  max: MAX_AUDIO_FADE_SECONDS,
  step: 0.1,
  initial: 0,
  unit: 'seconds',
  clock: 'asset',
} as const;

/** The numeric field accepts long fades while the contextual scrub remains compact. */
export function getAudioFadeLimitSeconds(duration: number): number {
  return Number.isFinite(duration) ? Math.max(0, Math.min(MAX_AUDIO_FADE_SECONDS, duration)) : 0;
}

interface AudioFadePhase {
  duration: number;
  fadeIn: number;
  fadeOut: number;
}

/** Linear fades overlap by their minimum, independently from the manual gain. */
export function getAudioFadeFactor(phase: AudioFadePhase, time: number): number {
  return Math.max(
    0,
    Math.min(
      1,
      phase.fadeIn > 0 ? time / phase.fadeIn : 1,
      phase.fadeOut > 0 ? (phase.duration - time) / phase.fadeOut : 1
    )
  );
}

/** Exact local-time knots, including the crossing of overlapping phase ramps. */
export function buildAudioFadeEnvelope(
  args: AudioFadePhase & {
    intervalDuration: number;
    elapsed: number;
    offset?: number;
    rate?: number;
  }
): readonly (readonly [number, number])[] {
  const duration = Math.max(0, args.intervalDuration);
  const elapsed = Math.max(0, Math.min(duration, args.elapsed));
  const offset = args.offset ?? 0;
  const rate = args.rate ?? 1;
  const points = [elapsed, duration];
  const phases = [];
  if (args.fadeIn > 0) phases.push(args.fadeIn);
  if (args.fadeOut > 0) phases.push(args.duration - args.fadeOut);
  if (args.fadeIn > 0 && args.fadeOut > 0 && args.fadeIn + args.fadeOut > args.duration)
    phases.push((args.duration * args.fadeIn) / (args.fadeIn + args.fadeOut));
  for (const phase of phases) {
    const local = (phase - offset) / rate;
    if (local > elapsed && local < duration) points.push(local);
  }
  return [...new Set(points)]
    .sort((left, right) => left - right)
    .map((time) => [time, getAudioFadeFactor(args, offset + time * rate)] as const);
}

/** Compose two linear ramps. The error of a chord of their product peaks at its midpoint. */
export function buildAudioLevelEnvelope(
  args: Parameters<typeof buildAudioFadeEnvelope>[0] & {
    gainPoints?: readonly AudioGainPoint[] | undefined;
    sourceStart: number;
    sourceRate?: number | undefined;
    until?: number | undefined;
  }
) {
  const fade = buildAudioFadeEnvelope(args);
  const points = args.gainPoints;
  if (!points?.length) return fade;
  const start = fade[0]![0];
  const end = Math.max(start, Math.min(args.until ?? args.intervalDuration, args.intervalDuration));
  const rate = args.sourceRate ?? 1;
  const times = new Set([start, end]);
  for (const [at] of fade) if (at < end) times.add(at);
  for (
    let i = firstGainPointAfter(points, args.sourceStart + start * rate);
    i < points.length;
    i++
  ) {
    const at = (points[i]!.at - args.sourceStart) / rate;
    if (at >= end) break;
    if (at > start) times.add(at);
  }
  const output: Array<readonly [number, number]> = [];
  let previous = start,
    f0 = 0,
    g0 = 0;
  for (const at of [...times].sort((a, b) => a - b)) {
    const f = getAudioFadeFactor(args, (args.offset ?? 0) + at * (args.rate ?? 1));
    const g = audioGainAt(points, args.sourceStart + at * rate);
    // For N equal subdivisions, max absolute error = |Δfade × Δgain| / (4 N²).
    const n = Math.ceil(Math.sqrt(Math.abs((f - f0) * (g - g0)) / 0.004));
    if (at > previous)
      for (let j = 1; j < n; j++) {
        const t = j / n;
        output.push([previous + (at - previous) * t, (f0 + (f - f0) * t) * (g0 + (g - g0) * t)]);
      }
    output.push([at, f * g]);
    previous = at;
    f0 = f;
    g0 = g;
  }
  return output;
}
