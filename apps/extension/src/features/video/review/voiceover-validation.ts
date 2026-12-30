import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import {
  parseSpeedRamp,
  parseSpeedWindow,
  readSpeedRamps,
  type RampFormat,
} from './speed-ramp-storage';
import { isReviewSpeedRate, isSequenceRate } from './speed';
import type { QuickEditAudioClip, QuickEditVoiceoverAnchor } from './advanced/types';
import type { ReviewTimeSegment } from './timeline';

/** Per-clip anchor span limit, matching persisted time-map segment bounds. */
export const MAX_AUDIO_ANCHOR_SPANS_PER_CLIP = 20_001;
/** Aggregate generated anchor span budget across one flagged Cut replay operation. */
export const MAX_TOTAL_AUDIO_ANCHOR_SPANS = 16_384;
/** Aggregate segment-visit step budget across one flagged Cut replay operation. */
export const MAX_AUDIO_ANCHOR_CONVERSION_STEPS = 65_536;

const number = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 172800;
const equal = (left: number, right: number) => Math.abs(left - right) < 1e-7;

/** Bounds the segment walks and slice allocations of held audio before projection. */
export function heldAudioProjectionFits(
  clips: readonly QuickEditAudioClip[],
  segments: readonly ReviewTimeSegment[] | undefined
): boolean {
  let work = 0;
  for (const clip of clips) {
    if (!clip.freezePlacement) continue;
    if (!segments) return false;
    work += segments.length + clip.freezePlacement.length;
    if (work > MAX_AUDIO_ANCHOR_CONVERSION_STEPS) return false;
  }
  if (!segments || work === 0) return true;

  // The parsed source map is ordered and non-overlapping. Each Freeze must also
  // occupy a single interval, so its matching spans cannot be visited repeatedly.
  const freezeIds = new Set<string>();
  for (const segment of segments) {
    if (
      segment.kind === 'speed' &&
      !(segment.ramp ? isSequenceRate(segment.rate) : isReviewSpeedRate(segment.rate))
    )
      return false;
    if (segment.kind !== 'freeze') continue;
    if (!segment.freezeId || freezeIds.has(segment.freezeId)) return false;
    freezeIds.add(segment.freezeId);
  }
  return true;
}

interface ParseVoiceoverAnchorsOptions {
  allowRate?: boolean;
  format?: RampFormat | undefined;
}

/** Validates complete, ordered anchor coverage; optional audio rate reception is opt-in. */
export function parseVoiceoverAnchors(
  value: unknown,
  start: number,
  duration: number,
  options?: ParseVoiceoverAnchorsOptions
): QuickEditVoiceoverAnchor[] | null {
  if (!Array.isArray(value) || !value.length || value.length > MAX_AUDIO_ANCHOR_SPANS_PER_CLIP)
    return null;
  const allowRate = options?.allowRate === true;
  const result: QuickEditVoiceoverAnchor[] = [];
  let offset = 0;
  let previousEnd = start;
  for (const raw of value) {
    if (
      !isRecord(raw) ||
      !number(raw['start']) ||
      !number(raw['end']) ||
      !number(raw['offset']) ||
      !number(raw['duration'])
    )
      return null;
    const rate = allowRate ? raw['rate'] : undefined;
    const hasRamp = 'ramp' in raw;
    if (rate !== undefined && !(hasRamp ? isSequenceRate(rate) : isReviewSpeedRate(rate)))
      return null;
    const ramp =
      hasRamp && options?.format === readSpeedRamps && isSequenceRate(rate)
        ? parseSpeedRamp(raw['ramp'], rate, raw['start'], raw['end'], 172800)
        : undefined;
    // A later narration tempo edit keeps the native duration but changes its video footprint.
    if (hasRamp && !ramp) return null;
    if (
      raw['start'] < previousEnd ||
      raw['end'] <= raw['start'] ||
      raw['duration'] <= 0 ||
      !equal(raw['offset'], offset)
    )
      return null;
    result.push({
      start: raw['start'],
      end: raw['end'],
      offset: raw['offset'],
      duration: raw['duration'],
      ...(typeof rate === 'number' ? { rate } : {}),
      ...(ramp && { ramp }),
    });
    previousEnd = raw['end'];
    offset += raw['duration'];
  }
  return equal(result[0]!.start, start) && equal(offset, duration) ? result : null;
}

/** Accepts only contiguous time-map segments with a consistent source/result rate. */
export function parseVoiceoverSegments(
  value: unknown,
  format?: RampFormat
): ReviewTimeSegment[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 20001) return null;
  const result: ReviewTimeSegment[] = [];
  let sourceEnd = 0;
  let resultEnd = 0;
  for (const raw of value) {
    if (
      !isRecord(raw) ||
      !number(raw['sourceStart']) ||
      !number(raw['sourceEnd']) ||
      !number(raw['resultStart']) ||
      !number(raw['resultEnd']) ||
      !number(raw['rate'])
    )
      return null;
    const kind = raw['kind'];
    if ('ramp' in raw && (kind !== 'speed' || format !== readSpeedRamps)) return null;
    if (kind === 'freeze') {
      if (
        raw['sourceStart'] !== sourceEnd ||
        raw['sourceEnd'] !== sourceEnd ||
        raw['resultStart'] !== resultEnd ||
        raw['resultEnd'] <= resultEnd ||
        raw['resultEnd'] - resultEnd > 600 ||
        raw['rate'] !== 0 ||
        typeof raw['freezeId'] !== 'string' ||
        !raw['freezeId'].length ||
        raw['freezeId'].length > 128 ||
        !number(raw['frameTime']) ||
        !number(raw['frameDuration']) ||
        raw['frameDuration'] <= 0
      )
        return null;
      result.push({
        sourceStart: sourceEnd,
        sourceEnd,
        resultStart: resultEnd,
        resultEnd: raw['resultEnd'],
        rate: 0,
        kind,
        freezeId: raw['freezeId'],
        frameTime: raw['frameTime'],
        frameDuration: raw['frameDuration'],
      });
      resultEnd = raw['resultEnd'];
      continue;
    }
    if (kind !== 'cut' && kind !== 'speed' && kind !== 'keep') return null;
    if (
      raw['sourceStart'] !== sourceEnd ||
      raw['resultStart'] !== resultEnd ||
      raw['sourceEnd'] <= sourceEnd ||
      raw['rate'] <= 0 ||
      (kind !== 'speed' && raw['rate'] !== 1)
    )
      return null;
    const ramp =
      'ramp' in raw
        ? parseSpeedWindow(raw['ramp'], raw['rate'], sourceEnd, raw['sourceEnd'])
        : undefined;
    if (ramp === null) return null;
    const movement = ramp?.duration ?? (raw['sourceEnd'] - sourceEnd) / raw['rate'];
    const expected = resultEnd + (kind === 'cut' ? 0 : movement);
    if (!equal(raw['resultEnd'], expected)) return null;
    result.push({
      sourceStart: sourceEnd,
      sourceEnd: raw['sourceEnd'],
      resultStart: resultEnd,
      resultEnd: raw['resultEnd'],
      rate: raw['rate'],
      ...(ramp && { ramp }),
      kind,
    });
    sourceEnd = raw['sourceEnd'];
    resultEnd = raw['resultEnd'];
  }
  if (
    format === readSpeedRamps &&
    result.some((part) => part.ramp && part.ramp.profile.sourceEnd > sourceEnd)
  )
    return null;
  return result;
}
