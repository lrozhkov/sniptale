import { projectSequenceVisuals } from './montage/materials';
import { projectReviewAnnotationTextClip } from './annotation-effects/timing';
import { reviewMessageSchema, type ReviewLedger, type ReviewJob } from './ledger';
export type { ReviewLedger, ReviewJob } from './ledger';
import type { ReviewAnchor, ReviewAnnotation, ReviewDocument, ReviewNoteContext } from './types';
import {
  buildReviewAudioTimeMap,
  buildReviewTimeMap,
  mapReviewAnchor,
  reviewSegmentSourceTime,
} from './timeline';
import { projectReviewVisualAnchor } from './visual-anchor';
import { projectReviewTextFragment } from './text-projection';
import { projectReviewFocus } from './focus-edits';
import { projectReviewVoiceover } from './voiceover-edits';
import { sequenceDuration } from './montage/clock';

export type ReviewElement = Extract<ReviewNoteContext, { kind: 'element' }>;
type Span = { start: number; end: number };

function elementSlices(
  document: ReviewDocument,
  target: ReviewElement,
  segments: ReturnType<typeof buildReviewTimeMap>,
  duration: number
) {
  const content = projectSequenceVisuals(document.sequence, document.advancedContent);
  const id = target.id;
  const source = (range: Span) =>
    mapReviewAnchor({ kind: 'range', start: range.start, end: range.end }, segments).ranges;
  switch (target.type) {
    case 'text': {
      const item = content.text?.fragments.find((value) => value.id === id);
      return item && { name: item.text, slices: projectReviewTextFragment(item, segments).ranges };
    }
    case 'title':
    case 'effect': {
      const item =
        target.type === 'title'
          ? content.annotationEffects?.textClips?.find((value) => value.id === id)
          : (content.annotationEffects?.instances.find((value) => value.id === id) ??
            content.annotationEffects?.shapeClips?.find((value) => value.id === id));
      if (!item) return;
      if ('text' in item)
        return { name: item.text, slices: projectReviewAnnotationTextClip(item, segments).slices };
      if ('kind' in item)
        return { name: '', slices: projectReviewAnnotationTextClip(item, segments).slices };
      const slices = item.visualAnchor
        ? projectReviewVisualAnchor(item.visualAnchor, segments)
        : item.timeDomain === 'result'
          ? [item]
          : source(item);
      return { name: '', slices };
    }
    case 'zoom': {
      const item = content.zoom.regions.find((value) => value.id === id);
      return item && { name: '', slices: projectReviewFocus([item], segments) };
    }
    case 'edit': {
      const item = document.edits.find((value) => value.id === id);
      return (
        item && {
          name: '',
          slices: source(item),
          anchor: { kind: 'range' as const, start: item.start, end: item.end },
        }
      );
    }
    case 'canvas-comment': {
      const item = document.canvasComments.find((value) => value.id === id);
      return (
        item && {
          name: item.text,
          slices: source({ start: item.start ?? 0, end: item.end ?? duration }),
        }
      );
    }
    case 'music':
    case 'voiceover': {
      const item = content.audio[target.type].find((value) => value.id === id);
      return (
        item && {
          name: '',
          slices:
            item.dormant || !segments.length
              ? []
              : projectReviewVoiceover(
                  [item],
                  buildReviewAudioTimeMap(duration, document.edits, segments) ?? segments,
                  target.type === 'music' ? 'fill' : 'continue'
                ).map((clip) => ({
                  start: clip.timelineStart,
                  end: clip.timelineStart + clip.duration,
                })),
        }
      );
    }
  }
}

/** Resolve IDs against the current document. Removed slices never snap to a neighbouring frame. */
export function reviewTargets(document: ReviewDocument, sourceDuration: number) {
  const duration = document.sequence
    ? sequenceDuration(document.sequence, document.advancedContent.audio)
    : sourceDuration;
  const segments =
    document.sequence && duration === 0 ? [] : buildReviewTimeMap(duration, document.edits);
  function sourceAnchor(first: Span, last: Span): ReviewAnchor | undefined {
    const startSegment = segments.find(
      (part) => part.resultStart <= first.start && first.start < part.resultEnd
    );
    const endSegment = segments.find(
      (part) => part.resultStart < last.end && last.end <= part.resultEnd
    );
    if (!startSegment || !endSegment) return;
    const start = reviewSegmentSourceTime(startSegment, first.start);
    const end = reviewSegmentSourceTime(endSegment, last.end);
    return end > start ? { kind: 'range', start, end } : { kind: 'point', time: start };
  }
  return (
    context: ReviewNoteContext
  ): { name: string; anchor?: ReviewAnchor | undefined; missing: boolean; slices: Span[] } => {
    if (context.kind === 'project') return { name: '', missing: false, slices: [] };
    if (context.kind !== 'element') {
      const slices = mapReviewAnchor(context, segments).ranges;
      if (document.sequence && !slices.length) return { name: '', missing: false, slices };
      const anchor =
        document.sequence && context.kind === 'range'
          ? { ...context, end: slices.at(-1)!.end }
          : context;
      return { name: '', missing: false, anchor, slices };
    }
    const item = elementSlices(document, context, segments, duration);
    if (!item) return { name: '', missing: true, slices: [] };
    const slices = document.sequence
      ? item.slices.flatMap(({ start, end }) =>
          start < duration && end > start ? [{ start, end: Math.min(duration, end) }] : []
        )
      : item.slices.map(({ start, end }) => ({ start, end }));
    const anchor =
      item.anchor ?? (slices.length ? sourceAnchor(slices[0]!, slices.at(-1)!) : undefined);
    return { name: item.name, missing: false, anchor, slices };
  };
}

export function reviewOrder(ledger: ReviewLedger) {
  return ledger.jobs.filter((item) => item.state === 'queued').sort((a, b) => a.sent - b.sent);
}

export function reviewDraft(ledger: ReviewLedger, id: string) {
  const entry: ReviewJob = {
    id,
    state: 'draft',
    created: ++ledger.clock,
    revision: ledger.clock,
    sent: 0,
    completed: 0,
    messages: [],
    applied: [],
  };
  ledger.jobs.push(entry);
  return entry;
}

export type ReviewAction =
  | { kind: 'submit' | 'withdraw' | 'stop' | 'reopen' | 'claim' | 'remove' | 'retry' | 'interrupt' }
  | {
      kind: 'answer' | 'clarification' | 'question' | 'summary' | 'problem' | 'uncertain';
      text: string;
    }
  | { kind: 'applied'; requestId: string };

/** Call inside the session's ordered writer on a private ledger copy. */
export function advanceReviewJob(
  ledger: ReviewLedger,
  id: string,
  revision: number,
  action: ReviewAction
) {
  const entry = ledger.jobs.find((value) => value.id === id);
  if (!entry || entry.revision !== revision) throw new Error('stale-review');
  const requireState = (...allowed: ReviewJob['state'][]) => {
    if (!allowed.includes(entry.state)) throw new Error('stale-review');
  };
  if ('text' in action) {
    entry.messages.push(
      reviewMessageSchema.parse({
        role: action.kind === 'uncertain' ? 'problem' : action.kind,
        text: action.text,
      })
    );
  }
  entry.revision = ++ledger.clock;
  switch (action.kind) {
    case 'retry':
    case 'answer':
    case 'submit':
      requireState(
        action.kind === 'answer' ? 'question' : action.kind === 'retry' ? 'check' : 'draft'
      );
      if (entry.missing || entry.uncertain) throw new Error('review-required');
      entry.state = 'queued';
      entry.sent = ledger.clock;
      break;
    case 'claim':
      requireState('queued');
      if (
        ledger.jobs.some((value) => value.state === 'working') ||
        reviewOrder(ledger)[0] !== entry ||
        entry.missing
      )
        throw new Error('stale-review');
      entry.state = 'working';
      break;
    case 'withdraw':
    case 'stop':
    case 'reopen':
      requireState(
        ...(action.kind === 'withdraw'
          ? (['queued'] as const)
          : action.kind === 'stop'
            ? (['working'] as const)
            : (['done', 'check', 'question'] as const))
      );
      entry.state = 'draft';
      delete entry.uncertain;
      break;
    case 'remove':
      ledger.jobs.splice(ledger.jobs.indexOf(entry), 1);
      break;
    case 'clarification':
      requireState('working');
      break;
    case 'applied':
      requireState('working');
      if (entry.applied.includes(action.requestId)) throw new Error('already-applied');
      entry.applied.push(action.requestId);
      break;
    case 'uncertain':
    case 'interrupt':
      requireState('working');
      entry.state = 'check';
      entry.uncertain = true;
      break;
    case 'question':
    case 'problem':
    case 'summary':
      requireState('working');
      entry.state =
        action.kind === 'question' ? 'question' : action.kind === 'summary' ? 'done' : 'check';
      if (entry.state === 'done') entry.completed = ledger.clock;
      break;
  }
  return entry;
}

/** Reconcile history and ordinary edits in the same publication, including undo and redo. */
export function reconcileReviewJobs(
  ledger: ReviewLedger,
  previous: ReviewDocument,
  document: ReviewDocument,
  duration: number
) {
  const prior = new Map(previous.annotations.map((note) => [note.id, note]));
  const notes = new Map(document.annotations.map((note) => [note.id, note]));
  ledger.jobs = ledger.jobs.filter((entry) => notes.has(entry.id));
  const jobs = new Map(ledger.jobs.map((entry) => [entry.id, entry]));
  const resolve = reviewTargets(document, duration);
  for (const note of document.annotations) {
    const job = jobs.get(note.id) ?? reviewDraft(ledger, note.id);
    const before = prior.get(note.id);
    if (
      before &&
      (note.text !== before.text || JSON.stringify(note.anchor) !== JSON.stringify(before.anchor))
    ) {
      job.revision = ++ledger.clock;
      job.state = 'draft';
      delete job.missing;
      delete job.uncertain;
    }
    if (note.anchor.kind !== 'element') continue;
    const target = resolve(note.anchor);
    if (target.missing && !job.missing) {
      job.missing = true;
      job.revision = ++ledger.clock;
      if (job.state !== 'done') job.state = 'check';
    } else if (!job.missing && target.slices[0]) job.lastTime = target.slices[0].start;
  }
}

/** Marker selection uses a projection. The original annotation remains authoritative for edits. */
export function visibleReviewNotes(
  document: ReviewDocument,
  duration: number,
  ledger?: ReviewLedger
): ReviewAnnotation[] {
  const hidden = new Set(
    ledger?.jobs.filter((entry) => entry.state === 'done' || entry.missing).map((entry) => entry.id)
  );
  const resolve = reviewTargets(document, duration);
  return document.annotations.flatMap((note) => {
    if (hidden.has(note.id)) return [];
    const { anchor } = resolve(note.anchor);
    return anchor ? [{ ...note, anchor }] : [];
  });
}
