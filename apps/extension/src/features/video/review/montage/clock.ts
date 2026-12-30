import { movingTimeAt, speedRamp, SpeedRamp, type RampInput } from '../speed-ramp';
import { reviewSegmentAtResult, reviewSegmentSourceTime } from '../timeline';
import type { ReviewTimeSegment } from '../time-segment';
import type { ReviewSequence, SequenceClip, SequenceMediaSpan, SequenceTrack } from './model';

type ClockSpan = SequenceMediaSpan & RampInput;
type ClockClip = SequenceClip & RampInput;

/** Greatest representable time below a positive, exclusive endpoint (before decoder rounding). */
export function previousInstant(time: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, time);
  view.setBigUint64(0, view.getBigUint64(0) - 1n);
  return view.getFloat64(0);
}

function spanMotion(span: ClockSpan) {
  return span.ramp
    ? SpeedRamp.restore(span.ramp, span.rate, span.sourceStart, span.sourceEnd)
    : span[speedRamp];
}

/** Holds add wall time and never receive the clip's playback rate. */
export function spanDuration(span: ClockSpan): number {
  const movement = spanMotion(span)?.window(span.sourceStart, span.sourceEnd);
  return span.holds.reduce(
    (duration, hold) => duration + hold.duration,
    movement?.duration ?? (span.sourceEnd - span.sourceStart) / span.rate
  );
}

export function clipEnd(clip: ClockSpan & Pick<SequenceClip, 'cut'>): number {
  return clip.cut?.mode === 'ripple' ? clip.start : clip.start + spanDuration(clip);
}

/** Keep the requested durations on the clip. Fit only the visible ramps to the
 * time left by joins, so extending the clip restores the original settings. */
export function prepareClipFades(track: Pick<SequenceTrack, 'clips' | 'joins'>) {
  const windows = new Map<string, { fadeIn: number; fadeOut: number }>();
  const incoming = new Map(track.joins.map((join) => [join.rightId, join.settings.after]));
  const outgoing = new Map(track.joins.map((join) => [join.leftId, join.settings.before]));
  for (const clip of track.clips) {
    if (clip.cut || (!clip.fadeIn && !clip.fadeOut)) continue;
    const start = incoming.get(clip.id);
    const end = outgoing.get(clip.id);
    const fadeIn = start === undefined ? (clip.fadeIn ?? 0) : 0;
    const fadeOut = end === undefined ? (clip.fadeOut ?? 0) : 0;
    if (!fadeIn && !fadeOut) continue;
    const available = Math.max(0, spanDuration(clip) - (start ?? 0) - (end ?? 0));
    const scale = Math.min(1, available / (fadeIn + fadeOut));
    windows.set(clip.id, { fadeIn: fadeIn * scale, fadeOut: fadeOut * scale });
  }
  return { windows, starts: incoming, ends: outgoing };
}

export function clipFadeWindows(track: Pick<SequenceTrack, 'clips' | 'joins'>) {
  return prepareClipFades(track).windows;
}

/** Bound round-off from file subtraction, scaling, and accumulated holds, only when joining endpoints. */
export function endsAt(clip: ClockSpan & Pick<SequenceClip, 'cut'>, time: number): boolean {
  const end = clipEnd(clip);
  const scale = Math.max(end, clip.sourceEnd / clip.rate);
  return Math.abs(time - end) <= (4 + clip.holds.length) * Number.EPSILON * scale;
}

/** End of authored material, before intro/outro and independent of mute or layer visibility. */
export function sequenceDuration(
  sequence: ReviewSequence,
  audio?: import('../advanced/types').QuickEditAdvancedContent['audio']
): number {
  let duration = 0;
  for (const track of sequence.tracks) {
    for (const gap of track.gaps ?? []) duration = Math.max(duration, gap.end);
    for (const clip of track.clips) {
      if (clip.cut?.mode !== 'ripple') duration = Math.max(duration, clipEnd(clip));
    }
  }
  for (const sound of sequence.sounds)
    duration = Math.max(duration, sound.start + spanDuration(sound));
  if (audio)
    for (const lane of [audio.voiceover, audio.music])
      for (const sound of lane) {
        if (sound.binding !== 'timeline' || sound.dormant) continue;
        duration = Math.max(duration, sound.timelineStart + sound.duration / (sound.tempo ?? 1));
      }
  for (const gap of sequence.backgrounds) duration = Math.max(duration, gap.end);
  return duration;
}

/** Physical file ranges on the absolute result clock. Holds are ordered by source position. */
export function spanSegments(span: ClockSpan): ReviewTimeSegment[] {
  const segments: ReviewTimeSegment[] = [];
  const motion = spanMotion(span);
  let source = span.sourceStart;
  let result = span.start;
  const advance = (end: number) => {
    if (source === end) return;
    const ramp = motion?.window(source, end);
    const next = result + (ramp?.duration ?? (end - source) / span.rate);
    segments.push({
      sourceStart: source,
      sourceEnd: end,
      resultStart: result,
      resultEnd: next,
      kind: !ramp && span.rate === 1 ? 'keep' : 'speed',
      rate: ramp?.profile.rate ?? span.rate,
      ...(ramp && { ramp }),
    });
    source = end;
    result = next;
  };
  for (const hold of span.holds) {
    advance(hold.at);
    segments.push({
      sourceStart: source,
      sourceEnd: source,
      resultStart: result,
      resultEnd: result + hold.duration,
      kind: 'freeze',
      rate: 0,
      freezeId: hold.id,
      frameTime: hold.frameTime,
      frameDuration: hold.frameDuration,
    });
    result += hold.duration;
  }
  advance(span.sourceEnd);
  const last = segments.at(-1);
  if (last) last.resultEnd = span.start + spanDuration(span);
  return segments;
}

export interface ClipAddress {
  clipId: string;
  sourceTime: number;
  hold?: { id: string; offset: number };
}

/** A file coordinate alone cannot select one of two expanded halves of the same insertion. */
export function resultAtAddress(
  clip: ClockClip,
  address: ClipAddress,
  fileOffset = 0
): number | undefined {
  if (address.clipId !== clip.id || clip.cut || !Number.isFinite(address.sourceTime)) return;
  for (const part of spanSegments(clip)) {
    if (part.kind === 'freeze') {
      const hold = address.hold;
      if (
        hold &&
        hold.id === part.freezeId &&
        part.frameTime !== undefined &&
        address.sourceTime === part.frameTime - fileOffset &&
        hold.offset >= 0 &&
        part.resultStart + hold.offset < part.resultEnd
      )
        return part.resultStart + hold.offset;
    } else if (
      !address.hold &&
      part.sourceStart - fileOffset <= address.sourceTime &&
      address.sourceTime < part.sourceEnd - fileOffset
    ) {
      const distance = address.sourceTime - (part.sourceStart - fileOffset);
      const elapsed = part.ramp
        ? movingTimeAt(part.ramp, Math.min(part.sourceEnd, part.sourceStart + distance))
        : distance / part.rate;
      const result = part.resultStart + elapsed;
      return result < part.resultEnd ? result : previousInstant(part.resultEnd);
    }
  }
}

/** Prepare a single set of normalized, half-open windows for media and dependent objects. */
export function prepareTrackClock(clips: readonly ClockClip[]) {
  const entries = clips.flatMap((clip, index) => {
    if (clip.cut?.mode === 'ripple') return [];
    const next = clips[index + 1];
    const end = next && endsAt(clip, next.start) ? next.start : clipEnd(clip);
    const segments = spanSegments(clip);
    const last = segments.at(-1);
    if (last) last.resultEnd = end;
    return [{ clip, end, segments }];
  });
  function entryAt(time: number) {
    let lo = 0;
    let hi = entries.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (entries[mid]!.end <= time) lo = mid + 1;
      else hi = mid;
    }
    const entry = entries[lo];
    return entry && entry.clip.start <= time ? entry : undefined;
  }

  function sample(time: number) {
    const entry = entryAt(time);
    if (!entry || entry.clip.cut) return;
    const part = reviewSegmentAtResult(entry.segments, time);
    if (!part) return;
    const sample = reviewSegmentSourceTime(part, time);
    const address: ClipAddress = {
      clipId: entry.clip.id,
      sourceTime:
        part.kind !== 'freeze' && sample >= part.sourceEnd
          ? previousInstant(part.sourceEnd)
          : sample,
      ...(part.freezeId ? { hold: { id: part.freezeId, offset: time - part.resultStart } } : {}),
    };
    return { clip: entry.clip, address, segment: part, time };
  }
  return { entries, entryAt, sample };
}

/** Media samples exclude both ripple cuts and retained background intervals. */
export function trackClock(clips: readonly ClockClip[]) {
  return prepareTrackClock(clips).sample;
}
