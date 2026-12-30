import { followTasks } from './montage/structure';
import {
  reviewTransitionPlacementOccupied,
  sameReviewTransitionPlacement,
} from './transition-edit';
import {
  type ReviewVisualPlacement,
  anchorReviewVisual,
  anchorReviewVisualBounded,
  anchorReviewVisualSource,
  isCanonicalReviewVisualAnchor,
  MAX_REVIEW_VISUAL_ANCHOR_SPANS,
  parseReviewVisualAnchor,
} from './visual-anchor';
import {
  projectReviewVisualRange,
  retimeReviewResultRange,
  retimeReviewResultPoint,
} from './timeline-placement';
import {
  MAX_TOTAL_TEXT_ANCHOR_SPANS,
  reviewAnnotationTextWorkFitsSegments,
} from './annotation-effects/validation';
import {
  anchorReviewInteractionTimelineBounded,
  reviewInteractionWorkFitsSegments,
} from './interaction-timeline';
import { retimeReviewTextDocument } from './text-timing';
import {
  anchorReviewWebcam,
  hasReviewWebcamAnchors,
  reviewWebcamWorkFitsSegments,
} from './webcam-anchors';
import { sameReviewValue } from './history-value';
import { applySequenceChange } from './montage/history';
import { replaySequenceContent } from './montage/links';
import { sequenceBindingsFit } from './montage/anchors';
import { speedRamp, sameSpeedMotion } from './speed-ramp';
import { parseSpeedRamp, readSpeedRamps } from './speed-ramp-storage';
import { loadQuickEditAdvancedContentState, reviewMotionFits } from './advanced/validation';
import {
  timelineAudioFits,
  anchorReviewAudioClipBounded,
  anchorReviewAudioTail,
  anchorReviewVoiceover,
  anchorReviewVoiceoverBounded,
  captureReviewAudioCutPhase,
  normalizeReviewVoiceoverTempo,
  audioBindingBudget,
} from './voiceover-edits';
import { heldAudioProjectionFits } from './voiceover-validation';
import {
  buildReviewAudioTimeMap,
  buildReviewCameraTimeMap,
  buildReviewTimeMap,
  createReviewDisplayMap,
  type ReviewTimeSegment,
} from './timeline';
import { independentReviewAudioDisplay, refitHeldAudioPlacement } from './held-audio-edit';
import { hasReviewBindingConflict, reconcileReviewFocus } from './focus-edits';
import type {
  ReviewDocument,
  ReviewEdit,
  ReviewEditPolicyFlags,
  ReviewTimelineStep,
  ReviewOperation,
  ReviewSource,
} from './types';
import { createQuickEditAdvancedContent } from './advanced/defaults';
import type { QuickEditAdvancedContent, QuickEditCursorMotion } from './advanced/types';
import {
  isAdmittedImmutableReviewValue,
  parseReviewAnnotation,
  parseCanvasComment,
} from './validation';
import { sequenceDuration } from './montage/clock';

const historyMessages = {
  'identity-invalid': 'Review operation identity is invalid.',
  'before-mismatch': 'Review operation does not match the current document.',
  'no-change': 'Review operation has no change.',
  'edit-overlap': 'Review edit ranges overlap.',
  'entire-video-cut': 'Review cuts remove the entire video.',
  'focus-binding-conflict': 'focus-binding-conflict',
  'focus-outside-timeline': 'focus-outside-timeline',
  'audio-outside-timeline': 'audio-outside-timeline',
  'voiceover-invalid': 'Voiceover placement is invalid.',
  'text-invalid': 'Text placement is invalid.',
  'interaction-invalid': 'Interaction placement is invalid.',
  'webcam-invalid': 'Camera placement is invalid.',
  'cursor-invalid': 'Review history cursor is invalid.',
  'unexpected-replay-failure': 'Review history could not be replayed.',
} as const;

export function isReviewPlacementFailure(reason: unknown) {
  return (
    reason === 'audio-outside-timeline' ||
    reason === 'focus-outside-timeline' ||
    reason === 'focus-binding-conflict'
  );
}

/** Content-free invariant failure, optionally located in retained history. */
export class ReviewHistoryError extends Error {
  constructor(
    public readonly reason: keyof typeof historyMessages,
    public readonly operationIndex?: number,
    public readonly target?: ReviewOperation['target'],
    options?: ErrorOptions
  ) {
    super(historyMessages[reason], options);
  }
}

/**
 * The replay baseline for a persisted advanced record: pre-migration content
 * stays frozen while `advancedContent` operations accumulate on top of it.
 */
export function reviewAdvancedContentBaseline(state: {
  schemaVersion: QuickEditAdvancedContent['schemaVersion'];
  zoom: QuickEditAdvancedContent['zoom'];
  background: QuickEditAdvancedContent['background'];
  audio: QuickEditAdvancedContent['audio'];
  actionsEnabled?: boolean;
  keyAnimations?: QuickEditAdvancedContent['keyAnimations'];
  clickAnimations?: QuickEditAdvancedContent['clickAnimations'];
  actionAudio?: QuickEditAdvancedContent['actionAudio'];
  interactionTimeline?: QuickEditAdvancedContent['interactionTimeline'];
  cursorFocusPath?: QuickEditAdvancedContent['cursorFocusPath'];
  cursorAppearance?: QuickEditAdvancedContent['cursorAppearance'];
  cursorMotions?: QuickEditAdvancedContent['cursorMotions'];
  cursorMotionEnabled?: boolean;
  sourceFilters?: QuickEditAdvancedContent['sourceFilters'];
  sourceStyles?: QuickEditAdvancedContent['sourceStyles'];
  canvas?: QuickEditAdvancedContent['canvas'];
  windowHeader?: QuickEditAdvancedContent['windowHeader'];
  webcam?: QuickEditAdvancedContent['webcam'];
  watermark?: QuickEditAdvancedContent['watermark'];
  presentation?: QuickEditAdvancedContent['presentation'];
  text?: QuickEditAdvancedContent['text'];
  captions?: QuickEditAdvancedContent['captions'];
  annotationEffects?: QuickEditAdvancedContent['annotationEffects'];
}): QuickEditAdvancedContent {
  return {
    schemaVersion: state.schemaVersion,
    zoom: state.zoom,
    background: state.background,
    audio: state.audio,
    ...(state.sourceFilters ? { sourceFilters: state.sourceFilters } : {}),
    ...(state.sourceStyles ? { sourceStyles: state.sourceStyles } : {}),
    ...(state.actionsEnabled === undefined ? {} : { actionsEnabled: state.actionsEnabled }),
    ...(state.keyAnimations ? { keyAnimations: state.keyAnimations } : {}),
    ...(state.clickAnimations ? { clickAnimations: state.clickAnimations } : {}),
    ...(state.actionAudio ? { actionAudio: state.actionAudio } : {}),
    ...(state.interactionTimeline ? { interactionTimeline: state.interactionTimeline } : {}),
    ...(state.cursorFocusPath ? { cursorFocusPath: state.cursorFocusPath } : {}),
    ...(state.cursorAppearance ? { cursorAppearance: state.cursorAppearance } : {}),
    ...(state.cursorMotions ? { cursorMotions: state.cursorMotions } : {}),
    ...(state.cursorMotionEnabled === undefined
      ? {}
      : { cursorMotionEnabled: state.cursorMotionEnabled }),
    ...(state.canvas ? { canvas: state.canvas } : {}),
    ...(state.windowHeader ? { windowHeader: state.windowHeader } : {}),
    ...(state.webcam ? { webcam: state.webcam } : {}),
    ...(state.watermark ? { watermark: state.watermark } : {}),
    ...(state.presentation ? { presentation: state.presentation } : {}),
    ...(state.text ? { text: state.text } : {}),
    ...(state.captions ? { captions: state.captions } : {}),
    ...(state.annotationEffects ? { annotationEffects: state.annotationEffects } : {}),
  };
}

/** Keep the legacy encoding for ordinary entries. A draft has no durable identity. */
function itemComparisonValue(item: { id: string } | null) {
  if (item && speedRamp in item) throw new ReviewHistoryError('identity-invalid');
  return item && 'ramp' in item ? item : JSON.stringify(item);
}

function replaceItem<T extends { id: string }>(items: T[], before: T | null, after: T | null): T[] {
  const id = before?.id ?? after?.id;
  if (!id || (before && after && before.id !== after.id)) {
    throw new ReviewHistoryError('identity-invalid');
  }
  const existing = items.find((item) => item.id === id) ?? null;
  const prior = itemComparisonValue(before);
  if (!sameReviewValue(itemComparisonValue(existing), prior)) {
    throw new ReviewHistoryError('before-mismatch');
  }
  if (sameReviewValue(prior, itemComparisonValue(after))) {
    throw new ReviewHistoryError('no-change');
  }
  return [...items.filter((item) => item.id !== id), ...(after ? [after] : [])].sort((a, b) =>
    a.id.localeCompare(b.id)
  );
}

function replaceAdvancedContent(
  current: QuickEditAdvancedContent,
  before: QuickEditAdvancedContent,
  after: QuickEditAdvancedContent
): QuickEditAdvancedContent {
  if (!equalAdvancedContentValue(current, before)) {
    throw new ReviewHistoryError('before-mismatch');
  }
  if (equalAdvancedContentValue(before, after)) {
    throw new ReviewHistoryError('no-change');
  }
  return after;
}

const immutableContentComparisons = new WeakMap<object, WeakMap<object, boolean>>();

/** Compares validated advanced history values, including properties absent in older entries. */
export function equalAdvancedContentValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object')
    return sameReviewValue(left, right);
  const immutable = isAdmittedImmutableReviewValue(left) && isAdmittedImmutableReviewValue(right);
  const previous = immutable ? immutableContentComparisons.get(left)?.get(right) : undefined;
  if (previous !== undefined) return previous;
  const equal = sameReviewValue(left, right);
  if (immutable) {
    let comparisons = immutableContentComparisons.get(left);
    if (!comparisons) {
      comparisons = new WeakMap();
      immutableContentComparisons.set(left, comparisons);
    }
    comparisons.set(right, equal);
  }
  return equal;
}

/** Encodes admitted source gain edits without unchanged content; compound edits retain a full snapshot. */
export function createReviewAdvancedContentOperation(args: {
  id: string;
  at: number;
  before: QuickEditAdvancedContent;
  after: QuickEditAdvancedContent;
}): ReviewOperation | null {
  if (equalAdvancedContentValue(args.before, args.after)) return null;
  const beforeOriginal = args.before.audio.original;
  const afterOriginal = args.after.audio.original;
  if (
    beforeOriginal.muted === afterOriginal.muted &&
    beforeOriginal.volume === afterOriginal.volume
  ) {
    return { ...args, target: 'advancedContent' };
  }
  const { muted, volume } = afterOriginal;
  const gainOnly = {
    ...args.before,
    audio: {
      ...args.before.audio,
      original: { ...beforeOriginal, muted, volume },
    },
  };
  if (sameReviewValue(gainOnly, args.after)) {
    return {
      id: args.id,
      at: args.at,
      target: 'sourceAudio',
      before: {
        muted: beforeOriginal.muted,
        volume: beforeOriginal.volume,
      },
      after: { muted, volume },
    };
  }
  return { ...args, target: 'advancedContent' };
}

function admitWebcamProjection(
  content: QuickEditAdvancedContent,
  source: ReviewSource,
  edits: ReviewDocument['edits']
) {
  const webcam = content.webcam;
  if (
    webcam &&
    hasReviewWebcamAnchors(webcam) &&
    !reviewWebcamWorkFitsSegments(webcam, buildReviewCameraTimeMap(source.duration, edits))
  )
    throw new ReviewHistoryError('webcam-invalid');
}

function admitAdvancedContentProjection(
  advancedContent: QuickEditAdvancedContent,
  source: ReviewSource,
  edits: ReviewDocument['edits']
) {
  if (
    advancedContent.annotationEffects?.textClips?.some((clip) => clip.visualAnchor) &&
    !reviewAnnotationTextWorkFitsSegments(
      advancedContent.annotationEffects.textClips,
      buildReviewTimeMap(source.duration, edits)
    )
  ) {
    throw new ReviewHistoryError('text-invalid');
  }
  if (
    advancedContent.interactionTimeline &&
    !reviewInteractionWorkFitsSegments(
      advancedContent.interactionTimeline,
      buildReviewTimeMap(source.duration, edits)
    )
  ) {
    throw new ReviewHistoryError('interaction-invalid');
  }
  admitWebcamProjection(advancedContent, source, edits);
  admitHeldAudioProjection(
    advancedContent.audio,
    () => buildReviewTimeMap(source.duration, edits),
    () => buildReviewAudioTimeMap(source.duration, edits)
  );
}

function admitHeldAudioProjection(
  audio: QuickEditAdvancedContent['audio'],
  map: () => readonly ReviewTimeSegment[],
  independent?: () => readonly ReviewTimeSegment[] | undefined
) {
  const { music, voiceover } = audio;
  if (
    !music.some((clip) => clip.freezePlacement) &&
    !voiceover.some((clip) => clip.freezePlacement)
  )
    return;
  const clips = [...music, ...voiceover];
  const separate = independent?.();
  if (
    !heldAudioProjectionFits(clips, map()) ||
    (separate && !heldAudioProjectionFits(clips, separate))
  )
    throw new ReviewHistoryError('voiceover-invalid');
}

function deduplicateReviewEdits(edits: readonly ReviewEdit[]): ReviewEdit[] {
  const unique: ReviewEdit[] = [];
  const seen = new Set<string>();
  for (const edit of edits) {
    if (seen.has(edit.id)) continue;
    seen.add(edit.id);
    unique.push(edit);
  }
  return unique;
}

/** Builds one canonical delete operation: single edit stays `edit`, 2+ unique edits become `editBatch`. */
export function createReviewEditDeleteOperation(args: {
  id: string;
  at: number;
  edits: readonly ReviewEdit[];
}): Extract<ReviewOperation, { target: 'edit' | 'editBatch' }> | null {
  const unique = deduplicateReviewEdits(args.edits);
  if (unique.length === 0) return null;
  if (unique.length === 1) {
    return {
      id: args.id,
      at: args.at,
      target: 'edit',
      before: unique[0]!,
      after: null,
    };
  }
  return {
    id: args.id,
    at: args.at,
    target: 'editBatch',
    operations: unique.map((before) => ({ before, after: null })),
  };
}

/** Builds one atomic mixed delete operation: 1+ distinct source edits followed by an advanced change. */
export function createReviewTimelineDeleteOperation(args: {
  id: string;
  at: number;
  edits: readonly ReviewEdit[];
  before: QuickEditAdvancedContent;
  after: QuickEditAdvancedContent;
}): Extract<ReviewOperation, { target: 'timelineDeleteBatch' }> | null {
  const unique = deduplicateReviewEdits(args.edits);
  if (unique.length === 0 || equalAdvancedContentValue(args.before, args.after)) return null;
  return {
    id: args.id,
    at: args.at,
    target: 'timelineDeleteBatch',
    edits: unique.map((before) => ({ before, after: null })),
    before: args.before,
    after: args.after,
  };
}

/** Canonical preservation flags attached by the session when committing an edit. */
export const CANONICAL_REVIEW_EDIT_FLAGS = {
  preserveFocusAnchors: true,
  preserveUnderCuts: true,
  preserveVisualAnchors: true,
  preserveAnnotationTextAnchors: true,
  preserveInteractionAnchors: true,
  preserveWebcamAnchors: true,
  preserveVoiceoverAnchors: true,
  preserveAudioAnchors: true,
  preserveHeldAudioAnchors: true,
  preserveTextAnchors: true,
  preserveResultText: true,
  preserveHeldResultText: true,
  normalizeVoiceoverTempo: true,
} as const;

/** Applies a validated operation without changing its inputs or the original media. */
export function applyReviewOperation(
  document: ReviewDocument,
  operation: ReviewOperation,
  source: ReviewSource,
  legacyGaps?: 'none' | 'empty' | 'focus'
): ReviewDocument {
  let next = applyOperation(document, operation, source);
  if (operation.target === 'sequence' && document.sequence && next.sequence) {
    const annotations = followTasks(
      document.sequence,
      next.sequence,
      document.annotations,
      durationOf(next, source)
    );
    if (annotations !== document.annotations) next = { ...next, annotations };
  }
  // A targeted content edit already carries its accepted bindings in the sequence delta.
  const targeted =
    legacyGaps === undefined &&
    operation.target === 'sequence' &&
    operation.action === 'target' &&
    operation.content;
  if (!targeted && next.sequence && next.advancedContent !== document.advancedContent) {
    try {
      const sequence = replaySequenceContent(
        next.sequence,
        document.advancedContent,
        next.advancedContent,
        legacyGaps
      );
      if (sequence !== next.sequence) next = { ...next, sequence };
    } catch (error) {
      if (error instanceof RangeError) throw new ReviewHistoryError('identity-invalid');
      throw error;
    }
  }
  if (
    next.sequence &&
    (next.sequence !== document.sequence || next.advancedContent !== document.advancedContent) &&
    !sequenceBindingsFit(next.sequence, next.advancedContent)
  )
    throw new ReviewHistoryError('identity-invalid');
  if (
    next.edits !== document.edits ||
    next.advancedContent.annotationEffects !== document.advancedContent.annotationEffects ||
    next.advancedContent.zoom !== document.advancedContent.zoom ||
    next.advancedContent.audio !== document.advancedContent.audio
  )
    checkTimelinePlacement(next, source, document);
  return next;
}

export function durationOf(document: ReviewDocument, source: Pick<ReviewSource, 'duration'>) {
  return document.sequence
    ? sequenceDuration(document.sequence, document.advancedContent.audio)
    : source.duration;
}

function projectionSource(document: ReviewDocument, source: ReviewSource) {
  if (!document.sequence) return source;
  const duration = durationOf(document, source);
  // A retained baseline may have no remaining video while its undoable objects survive.
  return duration ? { ...source, duration } : source;
}

export function checkTimelinePlacement(
  document: ReviewDocument,
  source: ReviewSource,
  previous?: ReviewDocument
) {
  const duration = durationOf(document, source);
  if (!document.sequence && !reviewMotionFits(document.advancedContent, duration))
    throw new ReviewHistoryError('identity-invalid');
  const old = document.sequence ? previous?.advancedContent : undefined;
  const retained = !!document.sequence && !previous;
  function stays(
    item: { id: string; start: number; end: number },
    items: readonly { id: string; start: number; end: number }[] | undefined
  ) {
    return (
      retained ||
      items?.some(
        (before) => before.id === item.id && before.start === item.start && before.end === item.end
      )
    );
  }
  const regions = document.advancedContent.zoom.regions;
  const graphics = document.advancedContent.annotationEffects;
  if (
    graphics?.shapeClips?.some((c) => c.binding === 'timeline') ||
    graphics?.textClips?.some((c) => c.binding === 'timeline')
  ) {
    const end = document.sequence
      ? duration
      : (buildReviewTimeMap(duration, document.edits).at(-1)?.resultEnd ?? 0);
    const outside = (c: { binding?: string; end: number }) =>
      c.binding === 'timeline' && c.end > end + 1e-7;
    if (
      graphics.shapeClips?.some(
        (item) => outside(item) && !stays(item, old?.annotationEffects?.shapeClips)
      ) ||
      graphics.textClips?.some(
        (item) => outside(item) && !stays(item, old?.annotationEffects?.textClips)
      )
    )
      throw new ReviewHistoryError('text-invalid');
  }
  if (regions.some((r) => r.binding === 'timeline')) {
    const map = duration ? buildReviewTimeMap(duration, document.edits) : [];
    const limit = map.at(-1)?.resultEnd ?? 0;
    // Use the same rounding tolerance as persisted visual spans.
    if (
      regions.some(
        (r) => r.binding === 'timeline' && r.end > limit + 1e-7 && !stays(r, old?.zoom.regions)
      )
    )
      throw new ReviewHistoryError('focus-outside-timeline');
    if (map.length && hasReviewBindingConflict(regions, map, document.sequence))
      throw new ReviewHistoryError('focus-binding-conflict');
  }
  if (
    !document.sequence &&
    !timelineAudioFits(
      document.advancedContent.audio,
      () => buildReviewTimeMap(duration, document.edits).at(-1)?.resultEnd ?? 0
    )
  )
    throw new ReviewHistoryError('audio-outside-timeline');
}

function applyOperation(
  document: ReviewDocument,
  operation: ReviewOperation,
  source: ReviewSource
): ReviewDocument {
  if (operation.target === 'sequence') {
    if (!document.sequence || document.edits.length)
      throw new ReviewHistoryError('before-mismatch');
    try {
      const sequence = applySequenceChange(document.sequence, operation.change, 'redo');
      if (sameReviewValue(document.sequence, sequence)) throw new ReviewHistoryError('no-change');
      if (!operation.content) return { ...document, sequence };
      const advancedContent = replaceAdvancedContent(
        document.advancedContent,
        operation.content.before,
        operation.content.after
      );
      const next = { ...document, sequence, advancedContent };
      admitAdvancedContentProjection(
        advancedContent,
        projectionSource(next, source),
        document.edits
      );
      return next;
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      throw new ReviewHistoryError(
        error.message === 'before-mismatch' ? 'before-mismatch' : 'identity-invalid'
      );
    }
  }
  if (
    document.sequence &&
    (operation.target === 'edit' ||
      operation.target === 'editBatch' ||
      operation.target === 'timelineInsertBatch' ||
      operation.target === 'timelineDeleteBatch')
  )
    throw new ReviewHistoryError('before-mismatch');
  if (operation.target === 'annotation') {
    if (
      document.sequence &&
      operation.after &&
      !parseReviewAnnotation(operation.after, durationOf(document, source))
    )
      throw new ReviewHistoryError('identity-invalid');
    return {
      ...document,
      annotations: replaceItem(document.annotations, operation.before, operation.after),
    };
  }
  if (operation.target === 'canvasComment') {
    if (
      document.sequence &&
      operation.after &&
      !parseCanvasComment(operation.after, durationOf(document, source))
    )
      throw new ReviewHistoryError('identity-invalid');
    return {
      ...document,
      canvasComments: replaceItem(document.canvasComments, operation.before, operation.after),
    };
  }
  if (operation.target === 'sourceAudio') {
    const original = document.advancedContent.audio.original;
    const beforeJson = JSON.stringify(operation.before);
    if (JSON.stringify({ muted: original.muted, volume: original.volume }) !== beforeJson)
      throw new ReviewHistoryError('before-mismatch');
    if (beforeJson === JSON.stringify(operation.after)) throw new ReviewHistoryError('no-change');
    return {
      ...document,
      advancedContent: {
        ...document.advancedContent,
        audio: {
          ...document.advancedContent.audio,
          original: {
            ...original,
            muted: operation.after.muted,
            volume: operation.after.volume,
          },
        },
      },
    };
  }
  if (operation.target === 'advancedContent') {
    const advancedContent = replaceAdvancedContent(
      document.advancedContent,
      operation.before,
      operation.after
    );
    admitAdvancedContentProjection(
      advancedContent,
      projectionSource({ ...document, advancedContent }, source),
      document.edits
    );
    return {
      ...document,
      advancedContent,
    };
  }
  if (operation.target === 'editBatch') {
    if (operation.operations.length < 2) throw new ReviewHistoryError('identity-invalid');
    const seen = new Set<string>();
    let current = document;
    for (const step of operation.operations) {
      if (seen.has(step.before.id)) throw new ReviewHistoryError('identity-invalid');
      seen.add(step.before.id);
      current = applyReviewEditStep(current, step.before, step.after, operation, source);
    }
    return current;
  }
  if (operation.target === 'timelineInsertBatch') {
    if (!operation.edits.length || operation.edits.length > 512)
      throw new ReviewHistoryError('identity-invalid');
    const current = projectReviewTimeline(document, operation.edits, source, operation);
    if (!equalAdvancedContentValue(current.advancedContent, operation.before))
      throw new ReviewHistoryError('before-mismatch');
    if (equalAdvancedContentValue(operation.before, operation.after)) return current;
    admitAdvancedContentProjection(operation.after, source, current.edits);
    return { ...current, advancedContent: operation.after };
  }
  if (operation.target === 'timelineDeleteBatch') {
    if (operation.edits.length < 1) throw new ReviewHistoryError('identity-invalid');
    const seen = new Set<string>();
    let current = document;
    for (const step of operation.edits) {
      if (seen.has(step.before.id)) throw new ReviewHistoryError('identity-invalid');
      seen.add(step.before.id);
      current = applyReviewEditStep(current, step.before, step.after, operation, source);
    }
    const advancedContent = replaceAdvancedContent(
      current.advancedContent,
      operation.before,
      operation.after
    );
    admitAdvancedContentProjection(advancedContent, source, current.edits);
    return {
      ...current,
      advancedContent,
    };
  }
  return applyReviewEditStep(document, operation.before, operation.after, operation, source);
}

function applyReviewEditStep(
  document: ReviewDocument,
  before: ReviewEdit | null,
  after: ReviewEdit | null,
  flags: ReviewEditPolicyFlags,
  source: ReviewSource
): ReviewDocument {
  return projectEditChanges(document, [{ before, after }], flags, source);
}

type EditChange = { before: ReviewEdit | null; after: ReviewEdit | null };

/** Revisions use the original document as their common basis. Keep legacy insert replay ordered. */
export function projectReviewTimeline(
  document: ReviewDocument,
  steps: readonly ReviewTimelineStep[],
  source: ReviewSource,
  flags: ReviewEditPolicyFlags = CANONICAL_REVIEW_EDIT_FLAGS
): ReviewDocument {
  if (steps.some((step) => step.kind === 'replace')) {
    const changes = steps.map((step) =>
      step.kind === 'replace' ? step : { before: null, after: step }
    );
    return projectEditChanges(document, changes, flags, source);
  }
  let current = document;
  for (const [index, step] of steps.entries()) {
    if (step.kind === 'replace') throw new ReviewHistoryError('identity-invalid', index);
    try {
      current = applyReviewEditStep(current, null, step, flags, source);
    } catch (error) {
      if (!(error instanceof ReviewHistoryError)) throw error;
      throw new ReviewHistoryError(error.reason, index, error.target, { cause: error });
    }
  }
  return current;
}

function projectEditChanges(
  document: ReviewDocument,
  changes: readonly EditChange[],
  flags: ReviewEditPolicyFlags,
  source: ReviewSource
): ReviewDocument {
  let edits = document.edits;
  for (const [index, { before, after }] of changes.entries()) {
    try {
      for (const edit of [before, after]) {
        if (
          edit?.kind === 'speed' &&
          'ramp' in edit &&
          !parseSpeedRamp(edit.ramp, edit.rate, edit.start, edit.end, source.duration)
        )
          throw new ReviewHistoryError('identity-invalid');
      }
      edits = replaceItem(edits, before, after);
    } catch (error) {
      if (!(error instanceof ReviewHistoryError)) throw error;
      throw new ReviewHistoryError(error.reason, index, error.target, { cause: error });
    }
  }
  const ordered = [...edits].sort((a, b) => a.start - b.start);
  const priorByKind: Partial<Record<'cut' | 'speed', ReviewEdit>> = {};
  let removed = 0;
  for (const edit of ordered) {
    if (edit.kind === 'freeze' || edit.kind === 'transition') continue;
    const prior = priorByKind[edit.kind];
    if (prior && edit.start < prior.end) {
      const index = changes.findLastIndex(
        ({ after }) => after?.id === edit.id || after?.id === prior.id
      );
      throw new ReviewHistoryError('edit-overlap', index);
    }
    priorByKind[edit.kind] = edit;
    if (edit.kind === 'cut') removed += edit.end - edit.start;
  }
  if (removed >= source.duration) throw new ReviewHistoryError('entire-video-cut');
  for (const { before, after } of changes) {
    if (
      after?.kind === 'transition' &&
      (before?.kind !== 'transition' || !sameReviewTransitionPlacement(before, after)) &&
      reviewTransitionPlacementOccupied(after, edits, source.duration)
    )
      throw new ReviewHistoryError(
        'edit-overlap',
        changes.findIndex((c) => c.after === after)
      );
  }
  const changed = changes
    .flatMap(({ before, after }) => [before, after])
    .filter((e): e is ReviewEdit => !!e);
  if (changed.every((edit) => edit.kind === 'transition')) return { ...document, edits };
  const cutChanged = changed.some((edit) => edit.kind === 'cut');
  const speeds = changes.flatMap(({ before, after }) => {
    if (
      before?.kind === 'speed' &&
      after?.kind === 'speed' &&
      before.start === after.start &&
      before.end === after.end &&
      sameSpeedMotion(before, after)
    )
      return [];
    return [before, after].filter(
      (edit): edit is Extract<ReviewEdit, { kind: 'speed' }> => edit?.kind === 'speed'
    );
  });
  const rampChanged = speeds.some((edit) => edit.ramp);
  const visualMap =
    flags.preserveVisualAnchors && (cutChanged || rampChanged)
      ? buildReviewTimeMap(source.duration, document.edits)
      : undefined;
  const initial = document.advancedContent;
  const needsSourceVisualMap =
    visualMap &&
    (initial.annotationEffects?.instances.some((item) => !item.timeDomain && !item.visualAnchor) ||
      initial.cursorMotions?.some((motion) => !motion.timeDomain && !motion.visualAnchor));
  const sourceVisualMap = needsSourceVisualMap
    ? buildReviewTimeMap(
        source.duration,
        document.edits.filter((edit) => edit.kind !== 'cut')
      )
    : visualMap;
  let advancedContent = flags.preserveFocusAnchors
    ? {
        ...document.advancedContent,
        zoom: {
          ...document.advancedContent.zoom,
          regions: reconcileReviewFocus({
            regions: document.advancedContent.zoom.regions,
            duration: source.duration,
            before: document.edits,
            after: edits,
            edit: changes[0]!.after,
            ...(visualMap ? { preserveVisualAnchors: true as const } : {}),
            ...(flags.preserveUnderCuts ? { preserveUnderCuts: true as const } : {}),
          }),
        },
      }
    : document.advancedContent;
  if (advancedContent.annotationEffects) {
    const previous = buildReviewTimeMap(source.duration, document.edits);
    const next = buildReviewTimeMap(source.duration, edits);
    let { textClips, shapeClips } = advancedContent.annotationEffects;
    let remainingSpans = MAX_TOTAL_TEXT_ANCHOR_SPANS;
    function anchorClip<T extends ReviewVisualPlacement & { binding?: string }>(clip: T): T {
      if (clip.binding === 'timeline') return clip;
      const anchored = anchorReviewVisualBounded(
        clip,
        previous,
        Math.min(MAX_REVIEW_VISUAL_ANCHOR_SPANS, remainingSpans)
      );
      if (!anchored) throw new ReviewHistoryError('text-invalid');
      const generated = anchored.item.visualAnchor;
      if (
        !clip.visualAnchor &&
        generated &&
        (!parseReviewVisualAnchor(generated, clip.end - clip.start, { format: readSpeedRamps }) ||
          !isCanonicalReviewVisualAnchor(generated) ||
          generated.some(
            (span) =>
              span.freezeId === undefined && (span.ramp?.sourceEnd ?? span.end) > source.duration
          ))
      ) {
        throw new ReviewHistoryError('text-invalid');
      }
      remainingSpans -= anchored.spanCount;
      return anchored.item;
    }
    if (flags.preserveAnnotationTextAnchors && visualMap && textClips) {
      textClips = textClips.map(anchorClip);
    } else if (shapeClips) {
      for (const clip of textClips ?? []) remainingSpans -= clip.visualAnchor?.length ?? 0;
    }
    if (shapeClips) shapeClips = shapeClips.map(anchorClip);
    if (
      textClips?.some((clip) => clip.visualAnchor) &&
      !reviewAnnotationTextWorkFitsSegments(textClips, next)
    ) {
      throw new ReviewHistoryError('text-invalid');
    }
    advancedContent = {
      ...advancedContent,
      annotationEffects: {
        ...advancedContent.annotationEffects,
        instances: advancedContent.annotationEffects.instances.flatMap((item) => {
          if (item.visualAnchor) return [item];
          if (visualMap) {
            if (item.timeDomain === 'result') return [anchorReviewVisual(item, visualMap)];
            if (!sourceVisualMap) return [item];
            const interval = projectReviewVisualRange(item, sourceVisualMap);
            return interval
              ? [
                  anchorReviewVisual(
                    { ...item, ...interval, timeDomain: 'result' as const },
                    sourceVisualMap
                  ),
                ]
              : [item];
          }
          if (item.timeDomain !== 'result') return [item];
          const range = retimeReviewResultRange(item, previous, next);
          return range.end > range.start ? [{ ...item, ...range }] : [];
        }),
        ...(textClips ? { textClips } : {}),
        ...(shapeClips ? { shapeClips } : {}),
      },
    };
  }
  if (advancedContent.cursorMotions?.length) {
    const previous = buildReviewTimeMap(source.duration, document.edits);
    const next = buildReviewTimeMap(source.duration, edits);
    const resultCursorClock =
      (sourceVisualMap ?? previous).some((part) => part.kind === 'freeze') ||
      advancedContent.cursorMotions.some((motion) => motion.timeDomain === 'result');
    advancedContent = {
      ...advancedContent,
      cursorMotions: advancedContent.cursorMotions.flatMap<QuickEditCursorMotion>((motion) => {
        if (motion.visualAnchor) return [motion];
        if (visualMap) {
          if (motion.timeDomain === 'result') return [anchorReviewVisual(motion, visualMap)];
          const resultMotion = { ...motion, timeDomain: 'result' as const };
          if (!resultCursorClock)
            return [{ ...resultMotion, visualAnchor: anchorReviewVisualSource(motion) }];
          if (!sourceVisualMap) return [motion];
          const interval = projectReviewVisualRange(motion, sourceVisualMap);
          return interval
            ? [anchorReviewVisual({ ...resultMotion, ...interval }, sourceVisualMap)]
            : [motion];
        }
        if (motion.timeDomain !== 'result') return [motion];
        const range = retimeReviewResultRange(motion, previous, next);
        return range.end > range.start ? [{ ...motion, ...range }] : [];
      }),
    };
  }
  const camera = advancedContent.webcam;
  const editsFreeze = changed.some((edit) => edit.kind === 'freeze');
  if (camera && flags.preserveWebcamAnchors && (visualMap || editsFreeze)) {
    const cameraMap =
      (rampChanged ? undefined : visualMap) ??
      (camera.timeDomain === 'result' && !hasReviewWebcamAnchors(camera)
        ? buildReviewCameraTimeMap(source.duration, document.edits)
        : []);
    const webcam = anchorReviewWebcam(camera, cameraMap);
    if (!webcam) throw new ReviewHistoryError('webcam-invalid');
    if (webcam !== camera) advancedContent = { ...advancedContent, webcam };
  } else if (camera?.timeDomain === 'result' && !hasReviewWebcamAnchors(camera)) {
    const previous = buildReviewTimeMap(source.duration, document.edits);
    const next = buildReviewTimeMap(source.duration, edits);
    advancedContent = {
      ...advancedContent,
      webcam: {
        ...camera,
        hiddenRanges: camera.hiddenRanges.flatMap((item) => {
          const range = retimeReviewResultRange(item, previous, next);
          return range.end > range.start ? [{ ...item, ...range }] : [];
        }),
        positions: camera.positions
          .flatMap((item) => {
            const time = retimeReviewResultPoint(item.time, previous, next);
            if (time === null) return [];
            const range = retimeReviewResultRange(
              { start: item.time, end: item.time + Math.max(1e-7, item.transition.duration) },
              previous,
              next
            );
            return [
              {
                ...item,
                time,
                transition: {
                  ...item.transition,
                  duration: item.transition.duration
                    ? Math.min(60, Math.max(0, range.end - range.start))
                    : 0,
                },
              },
            ];
          })
          .sort((a, b) => a.time - b.time)
          .filter(
            (item, index, items) => index === items.length - 1 || item.time < items[index + 1]!.time
          ),
      },
    };
  }
  if (advancedContent.interactionTimeline) {
    if (flags.preserveInteractionAnchors && visualMap) {
      const anchored = anchorReviewInteractionTimelineBounded(
        advancedContent.interactionTimeline,
        visualMap,
        source.duration
      );
      if (!anchored) throw new ReviewHistoryError('interaction-invalid');
      advancedContent = {
        ...advancedContent,
        interactionTimeline: anchored,
      };
    } else {
      const previous = buildReviewTimeMap(source.duration, document.edits);
      const next = buildReviewTimeMap(source.duration, edits);
      const limit = next.at(-1)?.resultEnd ?? 0;
      const retime = <
        T extends {
          start: number;
          end: number;
          timeDomain?: 'result';
          visualAnchor?: unknown;
        },
      >(
        items: T[]
      ) =>
        items.flatMap((item) => {
          if (item.visualAnchor || item.timeDomain !== 'result') return [item];
          const time = retimeReviewResultPoint(item.start, previous, next);
          return time !== null && time < limit
            ? [
                {
                  ...item,
                  start: time,
                  end: Math.min(limit, time + item.end - item.start),
                },
              ]
            : [];
        });
      advancedContent = {
        ...advancedContent,
        interactionTimeline: {
          presses: retime(advancedContent.interactionTimeline.presses),
          overrides: retime(advancedContent.interactionTimeline.overrides),
        },
      };
    }
    if (
      !reviewInteractionWorkFitsSegments(
        advancedContent.interactionTimeline,
        buildReviewTimeMap(source.duration, edits)
      )
    ) {
      throw new ReviewHistoryError('interaction-invalid');
    }
  }
  if (flags.preserveTextAnchors && advancedContent.text) {
    advancedContent = {
      ...advancedContent,
      text: retimeReviewTextDocument(
        advancedContent.text,
        buildReviewTimeMap(source.duration, document.edits),
        buildReviewTimeMap(source.duration, edits),
        null,
        null,
        flags.preserveResultText === true,
        flags.preserveHeldResultText === true,
        speeds
      ),
    };
    const admitted = loadQuickEditAdvancedContentState(advancedContent, readSpeedRamps);
    if (!admitted) throw new ReviewHistoryError('text-invalid');
    advancedContent = admitted;
  }
  const preserveCutAudio = flags.preserveAudioAnchors === true && cutChanged;
  const next = buildReviewTimeMap(source.duration, edits);
  const previous = buildReviewTimeMap(source.duration, document.edits);
  const previousAudio =
    buildReviewAudioTimeMap(source.duration, document.edits, previous) ?? previous;
  const nextAudio = buildReviewAudioTimeMap(source.duration, edits, next) ?? next;
  const independentAudio = previousAudio !== previous || nextAudio !== next;
  const independentAudioClockChanged =
    independentAudio && !sameReviewValue(previousAudio, nextAudio);
  const previousAudioEnd = previousAudio.at(-1)?.resultEnd ?? 0;
  const audioBudget = audioBindingBudget();
  {
    admitWebcamProjection(advancedContent, source, edits);
    const clockChanges = changes.flatMap(({ before, after }) => {
      if (
        before?.kind === 'speed' &&
        after?.kind === 'speed' &&
        before.ramp &&
        after.ramp &&
        before.start === after.start &&
        before.end === after.end &&
        sameSpeedMotion(before, after)
      )
        return [];
      if (
        before?.kind === 'freeze' &&
        after?.kind === 'freeze' &&
        before.id === after.id &&
        before.start === after.start &&
        before.duration === after.duration
      )
        return [];
      return [before, after].filter(
        (edit): edit is Extract<ReviewEdit, { kind: 'speed' | 'freeze' }> =>
          edit?.kind === 'speed' || (edit?.kind === 'freeze' && edit.shiftAudio !== false)
      );
    });
    let display: ReturnType<typeof createReviewDisplayMap> | undefined;
    const retime = (clips: QuickEditAdvancedContent['audio']['music']) => {
      const nextClips: QuickEditAdvancedContent['audio']['music'] = [];
      for (const raw of clips) {
        if (raw.binding === 'timeline') {
          nextClips.push(raw);
          continue;
        }
        // A result-clock tail has no physical source positions past the independent audio end.
        if (
          independentAudio &&
          raw.timeDomain === 'result' &&
          !raw.freezePlacement &&
          !raw.sourceAnchor &&
          raw.timelineStart + raw.duration / (raw.tempo ?? 1) > previousAudioEnd
        ) {
          if (preserveCutAudio && raw.timelineStart < previousAudioEnd) {
            const anchored = anchorReviewAudioTail(raw, previousAudio, audioBudget);
            if (!anchored) throw new ReviewHistoryError('voiceover-invalid');
            nextClips.push(anchored);
            continue;
          }
          const timelineStart = independentAudioClockChanged
            ? retimeReviewResultRange(
                { start: raw.timelineStart, end: raw.timelineStart },
                previousAudio,
                nextAudio
              ).start
            : raw.timelineStart;
          nextClips.push(timelineStart === raw.timelineStart ? raw : { ...raw, timelineStart });
          continue;
        }
        let clip = raw;
        const placement = raw.freezePlacement;
        if (placement && clockChanges.length) {
          const first = placement[0]!;
          const last = placement.at(-1)!;
          const start = first.sourceTime ?? first.start;
          const end = last.sourceTime ?? last.end;
          const affected = clockChanges.some((edit) =>
            edit.kind === 'freeze'
              ? (edit.start > start && edit.start < end) ||
                placement.some((span) => span.freezeId === edit.id)
              : edit.start < end && edit.end > start
          );
          if (affected) {
            display ??=
              independentReviewAudioDisplay(nextAudio) ??
              createReviewDisplayMap(
                source.duration,
                edits.filter((edit) => edit.kind !== 'cut')
              );
            audioBudget.remainingSteps -= display.parts.length * 2;
            if (audioBudget.remainingSteps < 0) throw new ReviewHistoryError('voiceover-invalid');
            clip = refitHeldAudioPlacement(raw, display) ?? raw;
            audioBudget.remainingSpans -= clip.freezePlacement!.length;
            if (audioBudget.remainingSpans < 0) throw new ReviewHistoryError('voiceover-invalid');
          }
        }
        if (preserveCutAudio || (independentAudioClockChanged && clip.timeDomain === 'result')) {
          const anchored = anchorReviewAudioClipBounded(
            clip,
            previousAudio,
            audioBudget,
            independentAudioClockChanged || flags.preserveHeldAudioAnchors === true
          );
          if (!anchored) throw new ReviewHistoryError('voiceover-invalid');
          const phased = preserveCutAudio
            ? captureReviewAudioCutPhase(anchored, previousAudio, nextAudio, audioBudget)
            : anchored;
          if (!phased) throw new ReviewHistoryError('voiceover-invalid');
          clip = phased;
        }
        if (clip.freezePlacement || clip.timeDomain !== 'result') {
          nextClips.push(clip);
          continue;
        }
        const range = retimeReviewResultRange(
          { start: clip.timelineStart, end: clip.timelineStart + clip.duration },
          previousAudio,
          nextAudio
        );
        const limit = nextAudio.at(-1)?.resultEnd ?? 0;
        if (range.start >= limit || range.end <= range.start) continue;
        nextClips.push({
          ...clip,
          timelineStart: range.start,
          duration: Math.min(clip.duration, limit - range.start),
        });
      }
      return nextClips;
    };
    advancedContent = {
      ...advancedContent,
      audio: {
        ...advancedContent.audio,
        music: retime(advancedContent.audio.music),
        voiceover: retime(advancedContent.audio.voiceover),
      },
    };
  }
  if (flags.preserveVoiceoverAnchors) {
    const anchorLane = (
      clips: QuickEditAdvancedContent['audio']['music'],
      shouldAnchor: (clip: QuickEditAdvancedContent['audio']['music'][number]) => boolean,
      normalize: boolean
    ) => {
      const nextClips: QuickEditAdvancedContent['audio']['music'] = [];
      for (const clip of clips) {
        const anchored = shouldAnchor(clip)
          ? preserveCutAudio
            ? anchorReviewVoiceoverBounded(clip, previousAudio, audioBudget)
            : anchorReviewVoiceover(clip, previousAudio)
          : clip;
        if (!anchored) throw new ReviewHistoryError('voiceover-invalid');
        nextClips.push(
          normalize && flags.normalizeVoiceoverTempo
            ? normalizeReviewVoiceoverTempo(anchored, null, null, speeds)
            : anchored
        );
      }
      return nextClips;
    };
    const content = loadQuickEditAdvancedContentState(
      {
        ...advancedContent,
        audio: {
          ...advancedContent.audio,
          voiceoverSegments: next,
          music: anchorLane(
            advancedContent.audio.music,
            (clip) => Boolean(clip.sourceAnchor) || preserveCutAudio || editsFreeze,
            false
          ),
          voiceover: anchorLane(advancedContent.audio.voiceover, () => true, true),
        },
      },
      readSpeedRamps
    );
    if (!content) throw new ReviewHistoryError('voiceover-invalid');
    if (nextAudio !== next) admitHeldAudioProjection(content.audio, () => nextAudio);
    return { ...document, edits, advancedContent: content };
  }
  admitHeldAudioProjection(
    advancedContent.audio,
    () => next,
    () => (nextAudio === next ? undefined : nextAudio)
  );
  return { ...document, edits, advancedContent };
}

/** Reconstructs the selected history position. Redo entries remain in the stored history. */
export function replayReviewHistory(
  history: readonly ReviewOperation[],
  cursor: number,
  source: ReviewSource,
  advancedBaseline?: QuickEditAdvancedContent | ReviewDocument
): ReviewDocument {
  if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > history.length) {
    throw new ReviewHistoryError('cursor-invalid');
  }
  let document: ReviewDocument =
    advancedBaseline && 'edits' in advancedBaseline
      ? advancedBaseline
      : {
          annotations: [],
          edits: [],
          canvasComments: [],
          advancedContent: advancedBaseline ?? createQuickEditAdvancedContent(),
        };
  checkTimelinePlacement(document, source);
  admitAdvancedContentProjection(
    document.advancedContent,
    projectionSource(document, source),
    document.edits
  );
  for (const [index, operation] of history.slice(0, cursor).entries()) {
    try {
      document = applyReviewOperation(document, operation, source);
    } catch (error) {
      throw new ReviewHistoryError(
        error instanceof ReviewHistoryError ? error.reason : 'unexpected-replay-failure',
        index,
        operation.target
      );
    }
  }
  return document;
}

/** Complete retained baseline, with the existing advanced-only seed for supported legacy input. */
export function reviewDocumentBaseline(workspace: {
  baseline?: ReviewDocument;
  advanced: QuickEditAdvancedContent;
}): ReviewDocument | QuickEditAdvancedContent {
  return workspace.baseline ?? reviewAdvancedContentBaseline(workspace.advanced);
}
