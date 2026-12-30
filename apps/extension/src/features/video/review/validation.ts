import {
  parseReviewTransitionEffect,
  parseReviewTransitionFreezeStart,
  parseReviewTransitionSettings,
  validReviewTransitionSplit,
} from './transition-edit';
import { parsePaint } from '@sniptale/foundation/paint';
import { speedRamp } from './speed-ramp';
import { parseSpeedRamp, readSpeedRamps, type RampFormat } from './speed-ramp-storage';
import { isReviewSpeedRate, isSequenceRate } from './speed';
import { CANVAS_COMMENT_LIMITS } from './comments';
import { loadQuickEditAdvancedContentState, reviewMotionFits } from './advanced/validation';
import { buildReviewTimeMap } from './timeline';
import { parseReviewSequence, parseSequenceOperation } from './montage/parser';
import { reviewHistoryContent } from './history-value';
import { sequenceBindingsFit } from './montage/anchors';
import { isRecord } from '@sniptale/runtime-contracts/validation/primitives';
import type {
  CanvasComment,
  ReviewNoteContext,
  ReviewAnnotation,
  ReviewEdit,
  ReviewTimelineStep,
  ReviewEditBatchDeleteStep,
  ReviewEditPolicyFlags,
  ReviewOperation,
  ReviewRegion,
  ReviewDocument,
} from './types';

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);
const time = (value: unknown, duration: number): value is number =>
  finite(value) && value >= 0 && value <= duration;
const identity = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value;

/** Admits every field of a retained document baseline; no corrupt prefix is discarded. */
export function parseReviewDocumentBaseline(
  value: unknown,
  duration: number,
  format?: RampFormat
): ReviewDocument | null {
  if (
    !isRecord(value) ||
    Object.keys(value).some(
      (key) =>
        !['annotations', 'edits', 'canvasComments', 'advancedContent', 'sequence'].includes(key)
    )
  )
    return null;
  const annotations = value['annotations'];
  const edits = value['edits'];
  const canvasComments = value['canvasComments'];
  if (!Array.isArray(annotations) || !Array.isArray(edits) || !Array.isArray(canvasComments))
    return null;
  const sequence = 'sequence' in value ? parseReviewSequence(value['sequence'], format) : undefined;
  if (sequence === null || (sequence && edits.length > 0)) return null;
  const advancedContent = loadQuickEditAdvancedContentState(value['advancedContent'], format);
  if (
    !advancedContent ||
    (sequence && !sequenceBindingsFit(sequence, advancedContent)) ||
    (!sequence && format === readSpeedRamps && !reviewMotionFits(advancedContent, duration))
  )
    return null;
  // A free note can outlive a shortened track. New anchors are bounded at their own revision.
  const retainedTime = sequence ? Number.MAX_SAFE_INTEGER : duration;
  const annotationValues: ReviewAnnotation[] = [];
  const editValues: ReviewEdit[] = [];
  const commentValues: CanvasComment[] = [];
  for (const raw of annotations) {
    const parsed = parseReviewAnnotation(raw, retainedTime);
    if (!parsed) return null;
    annotationValues.push(parsed);
  }
  for (const raw of edits) {
    const parsed = parseEdit(raw, duration, format);
    if (!parsed) return null;
    editValues.push(parsed);
  }
  for (const raw of canvasComments) {
    const parsed = parseCanvasComment(raw, retainedTime);
    if (!parsed) return null;
    commentValues.push(parsed);
  }
  try {
    buildReviewTimeMap(duration, editValues);
  } catch {
    return null;
  }
  if (
    editValues
      .filter((edit) => edit.kind === 'cut')
      .reduce((sum, edit) => sum + edit.end - edit.start, 0) >= duration
  )
    return null;
  for (const items of [annotationValues, editValues, commentValues]) {
    if (new Set(items.map((item) => item.id)).size !== items.length) return null;
    items.sort((left, right) => left.id.localeCompare(right.id));
  }
  return {
    ...(sequence ? { sequence } : {}),
    annotations: annotationValues,
    edits: editValues,
    canvasComments: commentValues,
    advancedContent,
  };
}

export { parseReviewSource, sameReviewVideoContainer } from './source-identity';

function parseAnchor(value: unknown, duration: number): ReviewNoteContext | null {
  if (!isRecord(value)) return null;
  if (value['kind'] === 'project') return { kind: 'project' };
  if (value['kind'] === 'element' && identity(value['id'])) {
    const type = value['type'];
    if (
      type === 'text' ||
      type === 'title' ||
      type === 'zoom' ||
      type === 'edit' ||
      type === 'voiceover' ||
      type === 'music' ||
      type === 'effect' ||
      type === 'canvas-comment'
    )
      return { kind: 'element', type, id: value['id'] };
    return null;
  }
  if (value['kind'] === 'point' && time(value['time'], duration)) {
    return { kind: 'point', time: value['time'] };
  }
  if (
    value['kind'] === 'range' &&
    time(value['start'], duration) &&
    time(value['end'], duration) &&
    value['start'] < value['end']
  ) {
    return { kind: 'range', start: value['start'], end: value['end'] };
  }
  return null;
}

function parseRegion(value: unknown): ReviewRegion | null {
  if (!isRecord(value)) return null;
  const { x, y, width, height } = value;
  if (
    !finite(x) ||
    !finite(y) ||
    !finite(width) ||
    !finite(height) ||
    x < 0 ||
    y < 0 ||
    width <= 0 ||
    height <= 0 ||
    x + width > 1 ||
    y + height > 1
  )
    return null;
  return { x, y, width, height };
}

/** Draft parsing permits empty text; committed comments require meaningful text. */
export function parseReviewAnnotation(
  value: unknown,
  duration: number,
  draft = false
): ReviewAnnotation | null {
  if (
    !isRecord(value) ||
    !identity(value['id']) ||
    typeof value['text'] !== 'string' ||
    value['text'].length > 100_000 ||
    (!draft && !value['text'].trim())
  )
    return null;
  const anchor = parseAnchor(value['anchor'], duration);
  const region = value['region'] === undefined ? undefined : parseRegion(value['region']);
  if (!anchor || region === null) return null;
  const clipId = value['clipId'];
  if (
    clipId !== undefined &&
    (!identity(clipId) || (anchor.kind !== 'point' && anchor.kind !== 'range'))
  )
    return null;
  let telemetryRef: ReviewAnnotation['telemetryRef'];
  if (value['telemetryRef'] !== undefined) {
    const ref = value['telemetryRef'];
    if (
      !isRecord(ref) ||
      !identity(ref['id']) ||
      (ref['kind'] !== 'action' && ref['kind'] !== 'signal' && ref['kind'] !== 'cursor')
    )
      return null;
    telemetryRef = { kind: ref['kind'], id: ref['id'] };
  }
  return {
    id: value['id'],
    text: value['text'],
    anchor,
    ...(region ? { region } : {}),
    ...(clipId ? { clipId } : {}),
    ...(telemetryRef ? { telemetryRef } : {}),
  };
}

function parseEdit(value: unknown, duration: number, format?: RampFormat): ReviewEdit | null {
  if (
    !isRecord(value) ||
    !identity(value['id']) ||
    !time(value['start'], duration) ||
    !time(value['end'], duration) ||
    speedRamp in value ||
    ('ramp' in value && (format !== readSpeedRamps || value['kind'] !== 'speed')) ||
    !time(value['requestedStart'], duration) ||
    !time(value['requestedEnd'], duration) ||
    value['requestedStart'] > value['requestedEnd']
  )
    return null;
  const range = {
    id: value['id'],
    start: value['start'],
    end: value['end'],
    requestedStart: value['requestedStart'],
    requestedEnd: value['requestedEnd'],
  };
  if (value['kind'] === 'freeze') {
    const shiftCamera = value['shiftCamera'];
    const shiftAudio = value['shiftAudio'];
    if (
      range.start !== range.end ||
      range.requestedStart !== range.requestedEnd ||
      (shiftCamera !== undefined && typeof shiftCamera !== 'boolean') ||
      (shiftAudio !== undefined && typeof shiftAudio !== 'boolean') ||
      !finite(value['duration']) ||
      value['duration'] <= 0 ||
      value['duration'] > 600 ||
      !time(value['frameTime'], duration) ||
      value['frameTime'] >= duration ||
      !finite(value['frameDuration']) ||
      value['frameDuration'] <= 0 ||
      value['frameDuration'] > 172800
    )
      return null;
    return {
      ...range,
      kind: 'freeze',
      duration: value['duration'],
      frameTime: value['frameTime'],
      frameDuration: value['frameDuration'],
      ...(shiftCamera !== undefined ? { shiftCamera } : {}),
      ...(shiftAudio !== undefined ? { shiftAudio } : {}),
    };
  }
  if (range.start >= range.end || range.requestedStart >= range.requestedEnd) return null;
  if (value['kind'] === 'cut') {
    if (value['transition'] === undefined) return { ...range, kind: 'cut' };
    const transition = parseReviewTransitionSettings(value['transition']);
    return transition ? { ...range, kind: 'cut', transition } : null;
  }
  if (value['kind'] === 'transition') {
    const split = value['split'];
    const effect = parseReviewTransitionEffect(value['effect']);
    if (!finite(split) || !validReviewTransitionSplit(range.start, split, range.end) || !effect)
      return null;
    const frozen = value['freezeStart'];
    const displaySourceStart = value['displaySourceStart'];
    if (displaySourceStart !== undefined)
      return frozen === undefined &&
        finite(displaySourceStart) &&
        displaySourceStart >= range.start &&
        displaySourceStart <= range.end
        ? { ...range, kind: 'transition', split, effect, displaySourceStart }
        : null;
    if (frozen === undefined) return { ...range, kind: 'transition', split, effect };
    const freezeStart = parseReviewTransitionFreezeStart(frozen);
    return freezeStart ? { ...range, kind: 'transition', split, effect, freezeStart } : null;
  }
  const rate = value['rate'];
  const audio = value['audio'];
  if (value['kind'] !== 'speed' || (audio !== 'speed' && audio !== 'mute')) return null;
  if (!('ramp' in value))
    return isReviewSpeedRate(rate) ? { ...range, kind: 'speed', rate, audio } : null;
  if (!isSequenceRate(rate)) return null;
  const ramp = parseSpeedRamp(value['ramp'], rate, range.start, range.end, duration);
  return ramp ? { ...range, kind: 'speed', rate, audio, ramp } : null;
}

/** Parses shared marker and bubble metadata against its native clock bound. */
export function parseCanvasComment(value: unknown, duration: number): CanvasComment | null {
  if (
    !isRecord(value) ||
    !identity(value['id']) ||
    typeof value['text'] !== 'string' ||
    value['text'].length > CANVAS_COMMENT_LIMITS.maxTextLength ||
    !isRecord(value['position']) ||
    !finite(value['position']['x']) ||
    !finite(value['position']['y']) ||
    value['position']['x'] < 0 ||
    value['position']['x'] > 1 ||
    value['position']['y'] < 0 ||
    value['position']['y'] > 1 ||
    (value['attachment'] !== 'content' && value['attachment'] !== 'viewport')
  )
    return null;
  const start = value['start'] === undefined ? undefined : value['start'];
  const end = value['end'] === undefined ? undefined : value['end'];
  if (start !== undefined && !time(start, duration)) return null;
  if (end !== undefined && !time(end, duration)) return null;
  if (start !== undefined && end !== undefined && start >= end) return null;
  if (typeof value['visible'] !== 'boolean' || typeof value['renderToVideo'] !== 'boolean')
    return null;
  const annotationId =
    value['annotationId'] === undefined || value['annotationId'] === null
      ? undefined
      : value['annotationId'];
  if (annotationId !== undefined && !identity(annotationId)) return null;
  const placement =
    value['placement'] === undefined || value['placement'] === null
      ? undefined
      : value['placement'];
  if (placement !== undefined && placement !== 'above' && placement !== 'below') return null;
  const style = value['style'];
  if (
    !isRecord(style) ||
    typeof style['textColor'] !== 'string' ||
    style['textColor'].length === 0 ||
    style['textColor'].length > 64 ||
    !finite(style['radius']) ||
    style['radius'] < 0 ||
    style['radius'] > 64 ||
    (style['width'] !== undefined &&
      (!finite(style['width']) || style['width'] < 80 || style['width'] > 640)) ||
    (style['fontSize'] !== undefined &&
      (!finite(style['fontSize']) || style['fontSize'] < 10 || style['fontSize'] > 48)) ||
    (style['padding'] !== undefined &&
      (!finite(style['padding']) || style['padding'] < 0 || style['padding'] > 32)) ||
    parsePaint(style['fillPaint']) === null
  )
    return null;
  return {
    id: value['id'],
    ...(annotationId === undefined ? {} : { annotationId }),
    text: value['text'],
    ...(start === undefined ? {} : { start }),
    ...(end === undefined ? {} : { end }),
    visible: value['visible'],
    renderToVideo: value['renderToVideo'],
    attachment: value['attachment'],
    position: { x: value['position']['x'], y: value['position']['y'] },
    ...(placement === undefined ? {} : { placement }),
    style: {
      fillPaint: parsePaint(style['fillPaint'])!,
      textColor: style['textColor'],
      radius: style['radius'],
      ...(style['width'] === undefined ? {} : { width: style['width'] }),
      ...(style['fontSize'] === undefined ? {} : { fontSize: style['fontSize'] }),
      ...(style['padding'] === undefined ? {} : { padding: style['padding'] }),
    },
  };
}

/** One-shot projections validate values without retaining immutable operation copies. */
export type ReviewOperationLifetime = 'retained' | 'transient';

const admittedOperations = new WeakMap<
  object,
  { operation: ReviewOperation; duration: number; format: RampFormat | undefined; bytes?: number }
>();
const admittedImmutableValues = new WeakSet<object>();
const operationEncoder = new TextEncoder();

function freezeOperationValue(value: unknown): void {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return;
  for (const child of Object.values(value)) freezeOperationValue(child);
  Object.freeze(value);
}

/** Reports whether a value is a detached, deeply frozen advanced-content root from an admitted retained operation. */
export function isAdmittedImmutableReviewValue(value: unknown): boolean {
  return value !== null && typeof value === 'object' && admittedImmutableValues.has(value);
}

/** Finds a detached immutable operation already admitted for this exact source duration. */
export function getAdmittedReviewOperation(
  value: unknown,
  duration: number,
  format?: RampFormat
): ReviewOperation | null {
  if (!isRecord(value)) return null;
  // Only this parser's outputs enter the memo. External frozen objects are not admitted.
  const admitted = admittedOperations.get(value);
  return admitted?.duration === duration && admitted.format === format ? admitted.operation : null;
}

/** Reuses only detached immutable outputs admitted for the same source duration. */
export function parseReviewOperation(
  value: unknown,
  duration: number,
  lifetime: ReviewOperationLifetime = 'retained',
  format?: RampFormat
): ReviewOperation | null {
  const admitted = getAdmittedReviewOperation(value, duration, format);
  if (admitted) return admitted;
  const parsed = parseReviewOperationValue(value, duration, format);
  if (!parsed || lifetime === 'transient') return parsed;
  const detached = structuredClone(parsed);
  freezeOperationValue(detached);
  // Register only deeply frozen before/after roots (O(1) WeakSet entries per operation);
  // marking every nested node bloats V8 ephemeron tables and regresses freeze/GC latency.
  const content = reviewHistoryContent(detached);
  if (content) {
    admittedImmutableValues.add(content.before);
    admittedImmutableValues.add(content.after);
  }
  admittedOperations.set(detached, { operation: detached, duration, format });
  return detached;
}

/** Measures the canonical JSON encoding once for immutable admitted operations. */
export function reviewOperationEncodedBytes(operation: ReviewOperation): number {
  const admitted = admittedOperations.get(operation);
  if (admitted?.bytes !== undefined) return admitted.bytes;
  const bytes = operationEncoder.encode(JSON.stringify(operation)).byteLength;
  if (admitted) admitted.bytes = bytes;
  return bytes;
}

function parseReviewEditPolicyFlags(value: Record<string, unknown>): ReviewEditPolicyFlags | null {
  if (value['preserveFocusAnchors'] !== undefined && value['preserveFocusAnchors'] !== true)
    return null;
  if (value['preserveVisualAnchors'] !== undefined && value['preserveVisualAnchors'] !== true)
    return null;
  if (
    (value['preserveAnnotationTextAnchors'] !== undefined &&
      value['preserveAnnotationTextAnchors'] !== true) ||
    (value['preserveAnnotationTextAnchors'] === true && value['preserveVisualAnchors'] !== true)
  )
    return null;
  if (
    (value['preserveInteractionAnchors'] !== undefined &&
      value['preserveInteractionAnchors'] !== true) ||
    (value['preserveInteractionAnchors'] === true && value['preserveVisualAnchors'] !== true)
  )
    return null;
  if (
    value['preserveWebcamAnchors'] !== undefined &&
    (value['preserveWebcamAnchors'] !== true || value['preserveVisualAnchors'] !== true)
  )
    return null;
  if (value['preserveUnderCuts'] !== undefined && value['preserveUnderCuts'] !== true) return null;
  if (value['preserveUnderCuts'] === true && value['preserveFocusAnchors'] !== true) return null;
  if (value['preserveVoiceoverAnchors'] !== undefined && value['preserveVoiceoverAnchors'] !== true)
    return null;
  if (
    (value['preserveAudioAnchors'] !== undefined && value['preserveAudioAnchors'] !== true) ||
    (value['preserveAudioAnchors'] === true && value['preserveVoiceoverAnchors'] !== true)
  )
    return null;
  if (
    value['preserveHeldAudioAnchors'] !== undefined &&
    (value['preserveHeldAudioAnchors'] !== true || value['preserveAudioAnchors'] !== true)
  )
    return null;
  if (value['preserveTextAnchors'] !== undefined && value['preserveTextAnchors'] !== true)
    return null;
  if (
    (value['preserveResultText'] !== undefined && value['preserveResultText'] !== true) ||
    (value['preserveResultText'] === true && value['preserveTextAnchors'] !== true)
  )
    return null;
  if (
    value['preserveHeldResultText'] !== undefined &&
    (value['preserveHeldResultText'] !== true || value['preserveResultText'] !== true)
  )
    return null;
  if (
    (value['normalizeVoiceoverTempo'] !== undefined && value['normalizeVoiceoverTempo'] !== true) ||
    (value['normalizeVoiceoverTempo'] === true && value['preserveVoiceoverAnchors'] !== true)
  )
    return null;
  return {
    ...(value['preserveFocusAnchors'] === true ? { preserveFocusAnchors: true as const } : {}),
    ...(value['preserveVisualAnchors'] === true ? { preserveVisualAnchors: true as const } : {}),
    ...(value['preserveAnnotationTextAnchors'] === true
      ? { preserveAnnotationTextAnchors: true as const }
      : {}),
    ...(value['preserveInteractionAnchors'] === true
      ? { preserveInteractionAnchors: true as const }
      : {}),
    ...(value['preserveWebcamAnchors'] === true ? { preserveWebcamAnchors: true as const } : {}),
    ...(value['preserveUnderCuts'] === true ? { preserveUnderCuts: true as const } : {}),
    ...(value['preserveVoiceoverAnchors'] === true
      ? { preserveVoiceoverAnchors: true as const }
      : {}),
    ...(value['preserveAudioAnchors'] === true ? { preserveAudioAnchors: true as const } : {}),
    ...(value['preserveHeldAudioAnchors'] === true
      ? { preserveHeldAudioAnchors: true as const }
      : {}),
    ...(value['preserveTextAnchors'] === true ? { preserveTextAnchors: true as const } : {}),
    ...(value['preserveResultText'] === true ? { preserveResultText: true as const } : {}),
    ...(value['preserveHeldResultText'] === true ? { preserveHeldResultText: true as const } : {}),
    ...(value['normalizeVoiceoverTempo'] === true
      ? { normalizeVoiceoverTempo: true as const }
      : {}),
  };
}

function parseReviewEditBatchDeleteSteps(
  rawSteps: unknown,
  minLength: number,
  duration: number,
  format?: RampFormat
): ReviewEditBatchDeleteStep[] | null {
  if (!Array.isArray(rawSteps) || rawSteps.length < minLength) return null;
  const steps: ReviewEditBatchDeleteStep[] = [];
  const seenIds = new Set<string>();
  for (const step of rawSteps) {
    if (
      !isRecord(step) ||
      Object.keys(step).some((key) => key !== 'before' && key !== 'after') ||
      step['after'] !== null
    )
      return null;
    const before = parseEdit(step['before'], duration, format);
    if (!before || seenIds.has(before.id)) return null;
    seenIds.add(before.id);
    steps.push({ before, after: null });
  }
  return steps;
}

/** Parses both undo values, preserving no unvalidated extension properties. */
function parseReviewOperationValue(
  value: unknown,
  duration: number,
  format?: RampFormat
): ReviewOperation | null {
  if (!isRecord(value) || !identity(value['id']) || !finite(value['at']) || value['at'] < 0)
    return null;
  if (value['target'] === 'sequence') return parseSequenceOperation(value, format);
  const metadata = { id: value['id'], at: value['at'] };
  if (value['target'] === 'annotation') {
    const before =
      value['before'] === null ? null : parseReviewAnnotation(value['before'], duration);
    const after = value['after'] === null ? null : parseReviewAnnotation(value['after'], duration);
    if (
      (!before && value['before'] !== null) ||
      (!after && value['after'] !== null) ||
      (!before && !after)
    )
      return null;
    return { ...metadata, target: 'annotation', before, after };
  }
  if (value['target'] === 'edit') {
    const before = value['before'] === null ? null : parseEdit(value['before'], duration, format);
    const after = value['after'] === null ? null : parseEdit(value['after'], duration, format);
    if (
      (!before && value['before'] !== null) ||
      (!after && value['after'] !== null) ||
      (!before && !after)
    )
      return null;
    const flags = parseReviewEditPolicyFlags(value);
    if (!flags) return null;
    return {
      ...metadata,
      target: 'edit',
      before,
      after,
      ...flags,
    };
  }
  if (value['target'] === 'editBatch') {
    const flags = parseReviewEditPolicyFlags(value);
    if (!flags) return null;
    const operations = parseReviewEditBatchDeleteSteps(value['operations'], 2, duration, format);
    if (!operations) return null;
    return {
      ...metadata,
      target: 'editBatch',
      operations,
      ...flags,
    };
  }
  if (value['target'] === 'timelineInsertBatch') {
    const flags = parseReviewEditPolicyFlags(value);
    const raw = value['edits'];
    if (!flags || !Array.isArray(raw) || !raw.length || raw.length > 512) return null;
    const edits: ReviewTimelineStep[] = [];
    const ids = new Set<string>();
    for (const input of raw) {
      if (isRecord(input) && input['kind'] === 'replace') {
        const before = parseEdit(input['before'], duration, format);
        const after = input['after'] === null ? null : parseEdit(input['after'], duration, format);
        if (
          !before ||
          ids.has(before.id) ||
          !flags.preserveUnderCuts ||
          (!after && input['after'] !== null) ||
          (after && (after.id !== before.id || after.kind !== before.kind))
        )
          return null;
        edits.push({ kind: 'replace', before, after });
        ids.add(before.id);
        continue;
      }
      const edit = parseEdit(input, duration, format);
      if (!edit || ids.has(edit.id)) return null;
      ids.add(edit.id);
      edits.push(edit);
    }
    const before = loadQuickEditAdvancedContentState(value['before'], format);
    const after = loadQuickEditAdvancedContentState(value['after'], format);
    if (!before || !after) return null;
    return { ...metadata, target: 'timelineInsertBatch', edits, before, after, ...flags };
  }
  if (value['target'] === 'timelineDeleteBatch') {
    const flags = parseReviewEditPolicyFlags(value);
    if (!flags) return null;
    const edits = parseReviewEditBatchDeleteSteps(value['edits'], 1, duration, format);
    if (!edits) return null;
    const before = loadQuickEditAdvancedContentState(value['before'], format);
    const after = loadQuickEditAdvancedContentState(value['after'], format);
    if (!before || !after) return null;
    return {
      ...metadata,
      target: 'timelineDeleteBatch',
      edits,
      before,
      after,
      ...flags,
    };
  }
  if (value['target'] === 'canvasComment') {
    const before = value['before'] === null ? null : parseCanvasComment(value['before'], duration);
    const after = value['after'] === null ? null : parseCanvasComment(value['after'], duration);
    if (
      (!before && value['before'] !== null) ||
      (!after && value['after'] !== null) ||
      (!before && !after)
    )
      return null;
    return { ...metadata, target: 'canvasComment', before, after };
  }
  if (value['target'] === 'sourceAudio') {
    const parseGain = (gain: unknown) => {
      if (
        !isRecord(gain) ||
        typeof gain['muted'] !== 'boolean' ||
        !finite(gain['volume']) ||
        gain['volume'] < 0 ||
        gain['volume'] > 2
      )
        return null;
      return { muted: gain['muted'], volume: gain['volume'] };
    };
    const before = parseGain(value['before']);
    const after = parseGain(value['after']);
    if (!before || !after) return null;
    return { ...metadata, target: 'sourceAudio', before, after };
  }
  if (value['target'] === 'advancedContent') {
    const before = loadQuickEditAdvancedContentState(value['before'], format);
    const after = loadQuickEditAdvancedContentState(value['after'], format);
    if (!before || !after) return null;
    return { ...metadata, target: 'advancedContent', before, after };
  }
  return null;
}
