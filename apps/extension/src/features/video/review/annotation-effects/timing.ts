import type { AnimationTemplate } from '@sniptale/runtime-contracts/animation-template';
import {
  projectReviewVisualAnchor,
  visualPhaseAt,
  visualPhaseRateAt,
  type ProjectedVisualClock,
  resolveReviewVisualAnchorTime,
  VISUAL_EDGE_TOLERANCE,
} from '../visual-anchor';
import { reviewSegmentResultTime, type ReviewTimeSegment } from '../time-segment';
import {
  REVIEW_ANNOTATION_PHASE_TEMPO_MAX,
  REVIEW_ANNOTATION_PHASE_TEMPO_MIN,
  type ReviewAnnotationEffect,
  type ReviewAnnotationPhaseTempo,
  type ReviewAnnotationPhaseKey,
  type ReviewAnnotationTextClip,
} from './types';

export interface ReviewAnnotationPhaseTiming {
  enterEnd: number;
  exitStart: number;
  tempo?: ReviewAnnotationPhaseTempo | undefined;
}

interface LegacyBundledPhaseRecord {
  readonly id: string;
  readonly enterEnd: number;
  readonly exitStart: number;
}

const LEGACY_BUNDLED_PHASE_BY_SHA256: Readonly<Record<string, LegacyBundledPhaseRecord>> = {
  b17b459cf113a64724ffe4eda1dfb8c8b5c2c7a5595dde6bafff81244d6b96bb: {
    id: 'sniptale-lower-third',
    enterEnd: 26,
    exitStart: 132,
  },
  '5dd4bdd697fa9448c61c29a2644991ba4206932f7b20ab7871fcaf900ba5f156': {
    id: 'sniptale-chapters',
    enterEnd: 24,
    exitStart: 132,
  },
  b36c7f557c72d4d2329f85b86a91ce0d959a1432476a0f64b20377104636e3d5: {
    id: 'sniptale-title',
    enterEnd: 24,
    exitStart: 132,
  },
  d4a52d535d3fc657ca5387b8ec97bcfdde6e8dae2b8e0e8f29871477c18a42a3: {
    id: 'sniptale-frame',
    enterEnd: 8,
    exitStart: 80,
  },
  a1f6826d445fe2cdf0031da694da11a79d625ef294f0c66242f832fbc0cc02b4: {
    id: 'sniptale-corners',
    enterEnd: 8,
    exitStart: 80,
  },
  '79f181cc9688ba40a2c8f909ce676cf20720083d42dedc5879819b33367b4ed0': {
    id: 'sniptale-arrow',
    enterEnd: 22,
    exitStart: 130,
  },
  '7b91ef1e0b0bb3d21852ef0b11277a21398afd577d758382d4995eab0383114d': {
    id: 'interview-tag',
    enterEnd: 26,
    exitStart: 132,
  },
  e2451fec7f6b7b4e045ff89f7f6eed80cf5fa28884254c281f1d6e883a90bec5: {
    id: 'interview-rule',
    enterEnd: 24,
    exitStart: 132,
  },
  '4a5cbfe04c12fab3543faa7a7d5cc9720d72957e28b0f6cad73fc4cdea92a7be': {
    id: 'interview-center',
    enterEnd: 24,
    exitStart: 132,
  },
  d0dce7cc72a7200002e8f1e707228af11e5f8062fb42bd17e80769a0e50073c1: {
    id: 'sniptale-leader-labels',
    enterEnd: 22,
    exitStart: 130,
  },
  '7638aac7a193c14792950668081a780685c2995a12206e4b446c5c600ef17cce': {
    id: 'sniptale-callout',
    enterEnd: 8,
    exitStart: 80,
  },
};

const LEGACY_BUNDLED_PHASE_IDS = new Set(
  Object.values(LEGACY_BUNDLED_PHASE_BY_SHA256).map((entry) => entry.id)
);

const verifiedAnnotationSourceDigests = new WeakMap<AnimationTemplate, string>();

/** Records a cryptographically verified UTF-8 source SHA-256 for a parsed template instance. */
export function recordVerifiedAnnotationSourceDigest(
  document: AnimationTemplate,
  sha256Hex: string
): void {
  verifiedAnnotationSourceDigests.set(document, sha256Hex);
}

/** True when a template id belongs to a shipped pre-phases bundled document. */
export function isLegacyBundledPhaseTemplateId(id: string): boolean {
  return LEGACY_BUNDLED_PHASE_IDS.has(id);
}

/** Resolves source-frame phases from explicit metadata or verified legacy bundled digests. */
export function resolveReviewAnnotationEffectPhases(
  document: AnimationTemplate,
  sourceDigest?: string
): { enterEnd: number; exitStart: number } | null {
  const { ip, op } = document.animation;
  if (document.phases !== undefined) {
    const { enterEnd, exitStart } = document.phases;
    const segments = Number(enterEnd > ip) + Number(exitStart > enterEnd) + Number(op > exitStart);
    if (
      !Number.isFinite(enterEnd) ||
      !Number.isFinite(exitStart) ||
      enterEnd < ip ||
      exitStart < enterEnd ||
      exitStart > op ||
      segments < 2
    )
      return null;
    return { enterEnd, exitStart };
  }
  const verifiedDigest = verifiedAnnotationSourceDigests.get(document);
  if (!verifiedDigest) return null;
  if (sourceDigest !== undefined && sourceDigest !== verifiedDigest) return null;
  const legacy = LEGACY_BUNDLED_PHASE_BY_SHA256[verifiedDigest];
  if (!legacy || legacy.id !== document.id) return null;
  return { enterEnd: legacy.enterEnd, exitStart: legacy.exitStart };
}

export function annotationPhaseKeys(
  document: AnimationTemplate,
  digest?: string
): ReviewAnnotationPhaseKey[] {
  const phases = resolveReviewAnnotationEffectPhases(document, digest);
  if (!phases) return [];
  const keys: ReviewAnnotationPhaseKey[] = [];
  if (phases.enterEnd > document.animation.ip) keys.push('enter');
  if (phases.exitStart > phases.enterEnd) keys.push('hold');
  if (document.animation.op > phases.exitStart) keys.push('exit');
  return keys;
}
export function changeAnnotationPhaseTempo(
  current: ReviewAnnotationPhaseTempo | undefined,
  phase: ReviewAnnotationPhaseKey,
  value: number
) {
  const next = { ...current };
  if (value === 1) delete next[phase];
  else next[phase] = value;
  return Object.keys(next).length ? next : undefined;
}

/** Resolves second-domain phase boundaries and tempo for a template, or undefined when unavailable. */
export function resolveReviewAnnotationPhaseTiming(
  document: AnimationTemplate,
  tempo: ReviewAnnotationPhaseTempo | undefined,
  sourceDigest?: string
): ReviewAnnotationPhaseTiming | undefined {
  if (!tempo) return undefined;
  const phases = resolveReviewAnnotationEffectPhases(document, sourceDigest);
  if (!phases) return undefined;
  const { ip, fr } = document.animation;
  return {
    enterEnd: (phases.enterEnd - ip) / fr,
    exitStart: (phases.exitStart - ip) / fr,
    tempo,
  };
}

/** A retained result interval carries its phase in the complete annotation, including fragment export. */
interface ReviewAnnotationEffectSlice extends ProjectedVisualClock {
  sourceStart: number;
  sourceEnd: number;
}

/** Projects a source interval without changing its authored anchor or restarting animation after cuts. */
export function projectReviewAnnotationEffect(
  annotation: Pick<ReviewAnnotationEffect, 'start' | 'end' | 'timeDomain' | 'visualAnchor'>,
  segments: readonly ReviewTimeSegment[]
) {
  if (annotation.visualAnchor)
    return {
      slices: projectReviewVisualAnchor(annotation.visualAnchor, segments),
      duration: annotation.end - annotation.start,
    };
  if (annotation.timeDomain === 'result')
    return {
      slices: [
        { sourceStart: 0, sourceEnd: 0, start: annotation.start, end: annotation.end, offset: 0 },
      ],
      duration: annotation.end - annotation.start,
    };
  const slices: ReviewAnnotationEffectSlice[] = [];
  let duration = 0;
  for (const segment of segments) {
    if (segment.kind === 'cut') continue;
    if (segment.kind === 'freeze') {
      const source = segment.sourceStart;
      if (annotation.start <= source && source < annotation.end) {
        slices.push({
          sourceStart: source,
          sourceEnd: source,
          start: segment.resultStart,
          end: segment.resultEnd,
          offset: duration,
        });
        duration += segment.resultEnd - segment.resultStart;
      }
      continue;
    }
    const sourceStart = Math.max(annotation.start, segment.sourceStart);
    const sourceEnd = Math.min(annotation.end, segment.sourceEnd);
    if (sourceEnd <= sourceStart) continue;
    const start = reviewSegmentResultTime(segment, sourceStart);
    const end = reviewSegmentResultTime(segment, sourceEnd);
    slices.push({ sourceStart, sourceEnd, start, end, offset: duration });
    duration += end - start;
  }
  return { slices, duration };
}

export function activeReviewAnnotationSlice(
  projection: ReturnType<typeof projectReviewAnnotationEffect>,
  resultTime: number
): ReviewAnnotationEffectSlice | undefined {
  if (projection.duration <= 0) return undefined;
  return projection.slices.find((slice) => resultTime >= slice.start && resultTime < slice.end);
}

export function projectAnchoredAnnotationSlices(
  anchor: NonNullable<ReviewAnnotationTextClip['visualAnchor']>,
  start: number,
  segments: readonly ReviewTimeSegment[]
) {
  const slices = projectReviewVisualAnchor(anchor, segments);
  const first = slices[0];
  // Inverse speed mapping may have no source coordinate for the exact first frame.
  if (
    first &&
    first.start < start &&
    start < first.end &&
    start - first.start <= VISUAL_EDGE_TOLERANCE
  )
    return [{ ...first, start }, ...slices.slice(1)];
  return slices;
}

/** Projects a text clip onto the result clock without restarting animation across cuts. */
export function projectReviewAnnotationTextClip(
  clip: Pick<ReviewAnnotationTextClip, 'start' | 'end' | 'visualAnchor'>,
  segments?: readonly ReviewTimeSegment[]
) {
  if (clip.visualAnchor && segments)
    return {
      slices: projectAnchoredAnnotationSlices(clip.visualAnchor, clip.start, segments),
      duration: clip.end - clip.start,
    };
  return {
    slices: [{ sourceStart: 0, sourceEnd: 0, start: clip.start, end: clip.end, offset: 0 }],
    duration: clip.end - clip.start,
  };
}

/** Resolves the elapsed phase and authored duration for a text clip at one result timestamp. */
export function resolveReviewAnnotationTextTime(
  clip: Pick<ReviewAnnotationTextClip, 'start' | 'end' | 'visualAnchor'>,
  resultTime: number,
  segments?: readonly ReviewTimeSegment[]
): { elapsed: number; duration: number } | null {
  if (!Number.isFinite(resultTime)) return null;
  const duration = clip.end - clip.start;
  if (duration <= 0) return null;
  if (clip.visualAnchor && segments) {
    const elapsed = resolveReviewVisualAnchorTime(clip.visualAnchor, segments, resultTime);
    if (elapsed === null) return null;
    // Only trim the validated interval. Expanding it could exceed the text paint budget.
    if (resultTime < clip.start && clip.start - resultTime <= VISUAL_EDGE_TOLERANCE) {
      const first = projectReviewAnnotationTextClip(clip, segments).slices[0];
      if (first?.start === clip.start) return null;
    }
    return { elapsed, duration };
  }
  if (resultTime < clip.start || resultTime >= clip.end) return null;
  return {
    elapsed: resultTime - clip.start,
    duration,
  };
}

function validatePhaseTiming(
  phaseTiming: ReviewAnnotationPhaseTiming,
  documentDuration: number
): { enterRate: number; holdRate: number; exitRate: number } {
  const { enterEnd, exitStart, tempo } = phaseTiming;
  if (
    !Number.isFinite(enterEnd) ||
    !Number.isFinite(exitStart) ||
    enterEnd < 0 ||
    exitStart < enterEnd ||
    exitStart > documentDuration
  )
    throw new Error('Invalid annotation phase boundaries.');
  const check = (value: number | undefined): number => {
    if (value === undefined) return 1;
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value < REVIEW_ANNOTATION_PHASE_TEMPO_MIN ||
      value > REVIEW_ANNOTATION_PHASE_TEMPO_MAX
    )
      throw new Error('Invalid annotation phase tempo.');
    return value;
  };
  return {
    enterRate: check(tempo?.enter),
    holdRate: check(tempo?.hold),
    exitRate: check(tempo?.exit),
  };
}

/** Samples the full main-video clock; callers shift/filter fragments only after this calculation. */
export function sampleReviewAnnotationEffect(
  projection: ReturnType<typeof projectReviewAnnotationEffect>,
  documentDuration: number,
  globalResultTime: number,
  phaseTiming?: ReviewAnnotationPhaseTiming
): { time: number; progress: number; playbackRate: number } | null {
  if (!(documentDuration > 0) || !Number.isFinite(documentDuration))
    throw new Error('Invalid annotation document duration.');
  const rates = phaseTiming ? validatePhaseTiming(phaseTiming, documentDuration) : null;
  const slice = activeReviewAnnotationSlice(projection, globalResultTime);
  if (!slice) return null;
  const rate = visualPhaseRateAt(slice, globalResultTime);
  const elapsed = Math.max(0, visualPhaseAt(slice, globalResultTime));
  if (!phaseTiming || !rates) {
    const time = Math.min(documentDuration, elapsed);
    return {
      time,
      progress: time / documentDuration,
      playbackRate: rate,
    };
  }
  const enterSpan = phaseTiming.enterEnd;
  const holdSpan = phaseTiming.exitStart - phaseTiming.enterEnd;
  const exitSpan = documentDuration - phaseTiming.exitStart;
  const enterElapsed = enterSpan / rates.enterRate;
  const holdElapsed = holdSpan / rates.holdRate;
  const exitElapsed = exitSpan / rates.exitRate;
  let time = documentDuration;
  let phaseRate = 1;
  if (enterSpan > 0 && elapsed < enterElapsed) {
    time = elapsed * rates.enterRate;
    phaseRate = rates.enterRate;
  } else if (holdSpan > 0 && elapsed < enterElapsed + holdElapsed) {
    time = phaseTiming.enterEnd + (elapsed - enterElapsed) * rates.holdRate;
    phaseRate = rates.holdRate;
  } else if (exitSpan > 0 && elapsed < enterElapsed + holdElapsed + exitElapsed) {
    time = phaseTiming.exitStart + (elapsed - enterElapsed - holdElapsed) * rates.exitRate;
    phaseRate = rates.exitRate;
  }
  const clamped = Math.min(documentDuration, Math.max(0, time));
  return {
    time: clamped,
    progress: clamped / documentDuration,
    playbackRate: rate * phaseRate,
  };
}

/** Select one future result slice without evaluating a graph or reading media. */
export function resolveUpcomingReviewAnnotationEffectSlice<
  T extends Pick<
    ReviewAnnotationEffect,
    'id' | 'enabled' | 'order' | 'start' | 'end' | 'timeDomain' | 'visualAnchor'
  >,
>(
  instances: readonly T[],
  segments: readonly ReviewTimeSegment[],
  resultTime: number,
  lookaheadSeconds = 1
): { instance: T; start: number; end: number } | null {
  if (
    !Number.isFinite(resultTime) ||
    !Number.isFinite(lookaheadSeconds) ||
    lookaheadSeconds <= 0 ||
    lookaheadSeconds > 2
  )
    return null;
  const candidates = instances
    .filter((instance) => instance.enabled)
    .flatMap((instance) =>
      projectReviewAnnotationEffect(instance, segments)
        .slices.filter(
          (slice) => slice.start > resultTime && slice.start <= resultTime + lookaheadSeconds
        )
        .map(({ start, end }) => ({ instance, start, end }))
    );
  candidates.sort(
    (a, b) =>
      a.start - b.start ||
      a.instance.order - b.instance.order ||
      a.instance.id.localeCompare(b.instance.id)
  );
  return candidates[0] ?? null;
}

/** True when at least one enabled raster annotation slice covers the half-open result timestamp. */
export function hasActiveReviewAnnotationEffectAt(
  lane:
    | {
        enabled: boolean;
        instances: readonly Pick<
          ReviewAnnotationEffect,
          'enabled' | 'start' | 'end' | 'timeDomain' | 'visualAnchor'
        >[];
      }
    | undefined,
  segments: readonly ReviewTimeSegment[],
  resultTime: number
): boolean {
  if (!lane?.enabled || !Number.isFinite(resultTime)) return false;
  for (const instance of lane.instances) {
    if (!instance.enabled) continue;
    if (activeReviewAnnotationSlice(projectReviewAnnotationEffect(instance, segments), resultTime))
      return true;
  }
  return false;
}
