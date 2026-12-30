import { sourceAudioGainAtTime, type AudioGainRange } from '../../audio/source-attenuation';
import type { ReviewTimeSegment } from '../time-segment';
import { movingTimeAt, sourceAtMovingTime, type SpeedWindow } from '../speed-ramp';
import type { ReviewEdit } from '../types';
import type { ReviewSpeechProcessing } from '../speech-enhancement';
import { buildAudioLevelEnvelope } from '../../audio/fades';
import type { QuickEditOriginalAudio, QuickEditAudioClip } from './types';
import type { ActionSoundSampleId } from '../action-audio-catalog';
import { iterateReviewActionAudioCues, type ReviewActionAudioPlan } from '../action-audio';

/** Project assets, mounted media and bundled samples have separate resolution authorities. */
type QuickEditAudioSource =
  | { kind: 'project'; assetId: string }
  | { kind: 'sequence'; sourceId: string }
  | { kind: 'bundled'; sampleId: ActionSoundSampleId };

/** Namespaces decoder/cache identities without manufacturing project asset IDs. */
export function quickEditAudioSourceKey(source: QuickEditAudioSource): string {
  return JSON.stringify([
    source.kind,
    source.kind === 'project'
      ? source.assetId
      : source.kind === 'sequence'
        ? source.sourceId
        : source.sampleId,
  ]);
}

/** Compact full-main plan plus a single main-to-fragment offset; bounds are global, never query-local. */
export interface QuickEditActionAudioSchedule {
  plan: ReviewActionAudioPlan;
  busGain: number;
  offset: number;
  bounds?: { start: number; end: number };
}

/** One scheduled external-audio entry in output time; consumed by preview and export. */
export interface QuickEditAudioPlanEntry {
  /** Absolute levels in clip-local result seconds. Repeated times encode a step. */
  sequenceGain?: QuickEditAudioEnvelope;
  gainPoints?: QuickEditAudioClip['gainPoints'];
  audioProcessing?: import('@sniptale/runtime-contracts/audio-effects').AudioProcessing;
  lane: 'voiceover' | 'music' | 'action' | 'original';
  role?: NonNullable<QuickEditAudioClip['role']>;
  sourceGainRanges?: readonly AudioGainRange[];
  clipId: string;
  source: QuickEditAudioSource;
  timelineStart: number;
  duration: number;
  sourceOffset: number;
  volume: number;
  fadeIn: number;
  fadeOut: number;
  playbackRate?: number;
  /** Resolved file clock for a variable-rate entry. Offsets and clip duration stay in seconds. */
  ramp?: SpeedWindow;
  fadePhase?: { offset: number; duration: number };
}

/** WSOLA requests elapsed input seconds relative to the selected source span. */
export function audioTempoClock(ramp: SpeedWindow | undefined) {
  if (!ramp) return undefined;
  return (time: number) =>
    sourceAtMovingTime(ramp, Math.min(time, ramp.duration)) - ramp.sourceStart;
}

/** Keep the content of each shared speech envelope once in a playback fingerprint. */
export function reviewVoiceoverKey(clips: readonly QuickEditAudioClip[]) {
  const seen = new Map<NonNullable<ReviewSpeechProcessing['speechLevels']>, number>();
  return clips.map((clip, index) => {
    const processing: ReviewSpeechProcessing | undefined = clip.audioProcessing;
    if (!processing?.speechLevels) return clip;
    const previous = seen.get(processing.speechLevels);
    if (previous !== undefined)
      return { ...clip, audioProcessing: { ...processing, speechLevels: previous } };
    seen.set(processing.speechLevels, index);
    return clip;
  });
}

/**
 * Derives the applied external-audio schedule from effective clips; dormant clips
 * are not applied and muted clips contribute silence.
 */
export function buildQuickEditAudioPlan(args: {
  voiceover: readonly QuickEditAudioClip[];
  music: readonly QuickEditAudioClip[];
}): readonly QuickEditAudioPlanEntry[] {
  return (['voiceover', 'music'] as const).flatMap((lane) => {
    // Clone the graph once so repeated windows share immutable speech data in the snapshot.
    const settings = args[lane].some((clip) => clip.audioProcessing)
      ? structuredClone(args[lane].map((clip) => clip.audioProcessing))
      : undefined;
    return args[lane].map((clip, index) => ({
      lane,
      ...(clip.role ? { role: clip.role } : {}),
      ...(settings?.[index] ? { audioProcessing: settings[index] } : {}),
      ...(clip.gainPoints ? { gainPoints: clip.gainPoints } : {}),
      clipId: clip.id,
      source: { kind: 'project' as const, assetId: clip.assetId },
      timelineStart: clip.timelineStart,
      duration: clip.duration,
      sourceOffset: clip.sourceOffset,
      volume: clip.muted ? 0 : clip.volume,
      fadeIn: clip.fadeIn,
      fadeOut: clip.fadeOut,
      ...(clip.playbackRate ? { playbackRate: clip.playbackRate } : {}),
      ...(clip.fadePhase ? { fadePhase: clip.fadePhase } : {}),
    }));
  });
}

/** Original audio retains each visible source interval for processing or clocked preview. */
export function buildQuickEditOriginalAudioPlan(args: {
  original: QuickEditOriginalAudio;
  segments: readonly ReviewTimeSegment[];
  edits: readonly ReviewEdit[];
  sourceId: string;
  includeDry?: boolean;
}): QuickEditAudioPlanEntry[] {
  // One snapshot for the source. Its read-only speech automation is shared by every interval.
  const processing =
    args.original.audioProcessing && structuredClone(args.original.audioProcessing);
  if (!processing && !args.includeDry) return [];
  return args.segments
    .filter((segment) => segment.kind !== 'cut' && segment.kind !== 'freeze')
    .map((segment) => ({
      lane: 'original',
      clipId: `original:${segment.sourceStart}:${segment.sourceEnd}:${segment.rate}`,
      source: { kind: 'project', assetId: args.sourceId },
      timelineStart: segment.resultStart,
      duration: segment.resultEnd - segment.resultStart,
      sourceOffset: segment.sourceStart,
      playbackRate: segment.rate,
      ...(segment.ramp && { ramp: segment.ramp }),
      volume:
        args.original.muted ||
        args.edits.some(
          (edit) =>
            edit.kind === 'speed' &&
            edit.audio === 'mute' &&
            edit.start <= segment.sourceStart &&
            edit.end >= segment.sourceEnd
        )
          ? 0
          : args.original.volume,
      fadeIn: 0,
      fadeOut: 0,
      ...(processing ? { audioProcessing: processing } : {}),
      ...(args.original.ranges
        ? {
            sourceGainRanges: args.original.ranges.map(({ start, end, volume }) => ({
              start,
              end,
              volume,
            })),
          }
        : {}),
    }));
}

/** Exhaust every bounded batch; seeking and window partitioning preserve cue identity and phase. */
export function* iterateQuickEditActionAudioPlan(
  action: QuickEditActionAudioSchedule,
  window: { start: number; end: number }
): Generator<readonly QuickEditAudioPlanEntry[], void> {
  const lower = action.bounds?.start ?? 0;
  const upper = action.bounds?.end ?? action.plan.duration;
  const start = Math.max(lower, window.start + action.offset);
  const end = Math.min(upper, window.end + action.offset);
  if (end <= start) return;
  for (const batch of iterateReviewActionAudioCues(action.plan, { start, end })) {
    const entries: QuickEditAudioPlanEntry[] = [];
    for (const cue of batch) {
      const from = Math.max(lower, cue.start),
        to = Math.min(upper, cue.end);
      if (to <= from) continue;
      const duration = to - from;
      const fade = Math.min(0.01, duration / 4);
      entries.push({
        lane: 'action',
        clipId: cue.id,
        source: { kind: 'bundled', sampleId: cue.sampleId },
        timelineStart: from - action.offset,
        duration,
        sourceOffset: cue.sourceOffset + from - cue.start,
        volume: cue.volume * action.busGain,
        fadeIn: from > cue.start ? fade : Math.min(cue.fadeIn, duration / 4),
        fadeOut: to < cue.end ? fade : Math.min(cue.fadeOut, duration / 4),
        playbackRate: 1,
      });
    }
    if (entries.length) yield entries;
  }
}

/** Presence uses the same clipped native cues as scheduling, including pre-window tails. */
export function hasQuickEditActionAudio(
  action: QuickEditActionAudioSchedule,
  window: { start: number; end: number }
): boolean {
  return !iterateQuickEditActionAudioPlan(action, window).next().done;
}

/** Gain automation [second, value] pairs over the clip interval, clipped to [0, duration]. */
type QuickEditAudioEnvelope = readonly (readonly [number, number])[];

/** A seek at a step starts on the right. The preceding window ends at the left limit. */
function sequenceEnvelope(points: QuickEditAudioEnvelope, start: number, end: number) {
  const result: [number, number][] = [];
  for (let i = 1; i < points.length; i++) {
    const [left, from] = points[i - 1]!;
    const [right, to] = points[i]!;
    if (left >= end && result.length) break;
    if (right <= start || right <= left) continue;
    const level = (time: number) => from + ((time - left) / (right - left)) * (to - from);
    const a = Math.max(start, left);
    const b = Math.min(end, right);
    const first = a === left ? from : level(a);
    if (!result.length || result.at(-1)![1] !== first) result.push([a, first]);
    if (b > a) result.push([b, b === right ? to : level(b)]);
  }
  return result.length ? result : [points.at(-1)!];
}

/** Clip-local gain envelope; a mid-clip start resumes at the matching gain. */
export function buildQuickEditClipEnvelope(args: {
  entry: Pick<
    QuickEditAudioPlanEntry,
    'volume' | 'fadeIn' | 'fadeOut' | 'playbackRate' | 'fadePhase' | 'gainPoints' | 'sequenceGain'
  > & { sourceOffset?: number };
  until?: number;
  duration: number;
  elapsed: number;
}): QuickEditAudioEnvelope {
  if (args.entry.sequenceGain)
    return sequenceEnvelope(args.entry.sequenceGain, args.elapsed, args.until ?? args.duration);
  return buildAudioLevelEnvelope({
    gainPoints: args.entry.gainPoints,
    sourceStart: args.entry.sourceOffset ?? 0,
    sourceRate: args.entry.playbackRate,
    until: args.until,
    duration: args.entry.fadePhase?.duration ?? Math.max(0, args.duration),
    fadeIn: args.entry.fadeIn,
    fadeOut: args.entry.fadeOut,
    intervalDuration: args.duration,
    elapsed: args.elapsed,
    offset: args.entry.fadePhase?.offset ?? 0,
    rate: args.entry.playbackRate ?? 1,
  }).map(([time, factor]) => [time, args.entry.volume * factor] as const);
}

export interface QuickEditClipSchedule {
  /** Audio-clock start time; already in the future or now. */
  when: number;
  /** Read position inside the decoded asset. */
  offset: number;
  /** Seconds of asset to play. */
  duration: number;
  playbackRate?: number;
  /** The prepared ramp buffer is on the result clock, without a second speed conversion. */
  result?: { offset: number; duration: number };
  /** Audio-clock gain automation points. */
  envelope: QuickEditAudioEnvelope;
  /** Original authored gain ranges change at their exact half-open source boundary. */
  envelopeMode?: 'step';
}

/**
 * Scheduling math for one external clip at the current output time: elapsed
 * output time becomes an asset offset, future starts become lead-in, and ended
 * clips produce nothing.
 */
export function planQuickEditClipPlayback(args: {
  entry: QuickEditAudioPlanEntry;
  outputTime: number;
  audioNow: number;
}): QuickEditClipSchedule | null {
  const elapsed = args.outputTime - args.entry.timelineStart;
  if (args.entry.volume <= 0 || elapsed >= args.entry.duration) return null;
  const offset = Math.max(0, elapsed);
  const remaining = args.entry.duration - offset;
  const { ramp, playbackRate = 1 } = args.entry;
  const first = ramp
    ? sourceAtMovingTime(ramp, Math.min(offset, ramp.duration))
    : args.entry.sourceOffset + offset * playbackRate;
  const last = ramp ? ramp.sourceEnd : first + remaining * playbackRate;
  const when = args.audioNow + Math.max(0, -elapsed);
  let envelope = buildQuickEditClipEnvelope({
    entry: args.entry,
    duration: args.entry.duration,
    elapsed: Math.max(0, elapsed),
  }).map(([local, value]) => [when + (local - Math.max(0, elapsed)), value] as const);
  const step = args.entry.lane === 'original' && !args.entry.sequenceGain;
  if (step) {
    const ranges = args.entry.sourceGainRanges ?? [];
    const boundaries = [...new Set(ranges.flatMap((range) => [range.start, range.end]))]
      .filter((at) => at > first && at < last)
      .sort((a, b) => a - b);
    envelope = [first, ...boundaries].map(
      (sourceTime) =>
        [
          sourceTime === first
            ? when
            : when +
              (ramp
                ? movingTimeAt(ramp, sourceTime) - offset
                : (sourceTime - first) / playbackRate),
          args.entry.volume * sourceAudioGainAtTime(ranges, sourceTime),
        ] as const
    );
  }
  return {
    when,
    ...(step ? { envelopeMode: 'step' as const } : {}),
    offset: first,
    duration: ramp ? last - first : remaining * playbackRate,
    ...(ramp && { result: { offset, duration: remaining } }),
    ...(args.entry.playbackRate ? { playbackRate: args.entry.playbackRate } : {}),
    envelope,
  };
}
