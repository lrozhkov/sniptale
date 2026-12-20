import { createReviewRectangle } from './annotation-effects/shape';
import { it, expect } from 'vitest';
import {
  canvasCommentBubble,
  createCanvasComment,
  switchCanvasCommentAttachment,
  clampCanvasCommentTimes,
  showOnVideoWindow,
  resolveOverlayComments,
} from './comments';
import {
  advanceReviewJob,
  reviewDraft,
  reviewOrder,
  reviewTargets,
  reconcileReviewJobs,
  visibleReviewNotes,
  type ReviewLedger,
} from './jobs';
import { createQuickEditAdvancedContent, createQuickEditAdvancedState } from './advanced/defaults';
import { loadQuickEditAdvancedState } from './advanced/validation';
import type { ReviewDocument } from './types';
import { sequenceFixture } from './montage/test-support';
import { planSequenceEdit } from './montage/history';

it('retains the ledger but hides timed markers while a sequence has no result frames', () => {
  const sequence = sequenceFixture();
  const removed = planSequenceEdit(
    sequence,
    { kind: 'remove', trackId: 'screen', clipId: 'a1', ripple: true },
    () => 'unused'
  )!;
  const document: ReviewDocument = {
    sequence,
    edits: [],
    advancedContent: createQuickEditAdvancedContent(),
    annotations: [
      { id: 'zero', text: 'Start', anchor: { kind: 'point', time: 0 } },
      { id: 'range', text: 'Middle', anchor: { kind: 'range', start: 5, end: 8 } },
      { id: 'p', text: 'General', anchor: { kind: 'project' } },
      { id: 'box', text: 'Marker', anchor: { kind: 'element', type: 'canvas-comment', id: 'c' } },
      { id: 'audio', text: 'Voice', anchor: { kind: 'element', type: 'voiceover', id: 'take' } },
    ],
    canvasComments: [createCanvasComment({ id: 'c', at: 2 })],
  };
  document.advancedContent.audio.voiceover = [
    {
      id: 'take',
      assetId: 'asset',
      timelineStart: 2,
      duration: 1,
      sourceOffset: 0,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
    },
  ];
  const ledger: ReviewLedger = { clock: 0, jobs: [] };
  reconcileReviewJobs(ledger, document, document, 12);
  advanceReviewJob(ledger, 'range', ledger.jobs[1]!.revision, { kind: 'submit' });
  const tasks = structuredClone(ledger);
  const visible = visibleReviewNotes(document, 12, ledger);
  expect(visible.map((note) => note.id)).toEqual(['zero', 'range', 'box', 'audio']);
  const empty = { ...document, sequence: removed.after };
  reconcileReviewJobs(ledger, document, empty, 0);
  expect(visibleReviewNotes(empty, 12, ledger)).toEqual([]);
  expect(ledger).toEqual(tasks);
  for (const note of document.annotations) {
    const target = reviewTargets(empty, 0)(note.anchor);
    expect(target).toMatchObject({ missing: false, slices: [] });
    expect(target.anchor).toBeUndefined();
  }
  reconcileReviewJobs(ledger, empty, document, 12);
  expect(visibleReviewNotes(document, 12, ledger)).toEqual(visible);
  expect(ledger).toEqual(tasks);
});

it('addresses free notes on the sequence clock independently of the opening file duration', () => {
  const document: ReviewDocument = {
    sequence: sequenceFixture(16),
    edits: [],
    advancedContent: createQuickEditAdvancedContent(),
    annotations: [
      { id: 'b', text: 'On B', anchor: { kind: 'point', time: 14 } },
      { id: 'r', text: 'Across', anchor: { kind: 'range', start: 11, end: 15 } },
    ],
    canvasComments: [],
  };
  const resolve = reviewTargets(document, 12);
  expect(resolve(document.annotations[0]!.anchor).slices).toEqual([{ start: 14, end: 14 }]);
  const reduced = { ...document, sequence: sequenceFixture(12) };
  expect(visibleReviewNotes(reduced, 16)).toEqual([
    { id: 'r', text: 'Across', anchor: { kind: 'range', start: 11, end: 12 } },
  ]);
  expect(document.annotations[1]!.anchor).toMatchObject({ end: 15 });
});

it('orders by submission, revokes stale claims, preserves questions and receipts', () => {
  const ledger: ReviewLedger = { clock: 0, jobs: [] };
  const [a, b, c] = ['a', 'b', 'c'].map((id) => reviewDraft(ledger, id));
  if (!a || !b || !c) throw new Error('fixture');
  for (const entry of ledger.jobs)
    advanceReviewJob(ledger, entry.id, entry.revision, { kind: 'submit' });
  const claim = b.revision;
  advanceReviewJob(ledger, 'b', claim, { kind: 'withdraw' });
  advanceReviewJob(ledger, 'b', b.revision, { kind: 'submit' });
  expect(reviewOrder(ledger).map((entry) => entry.id)).toEqual(['a', 'c', 'b']);
  expect(() => advanceReviewJob(ledger, 'b', claim, { kind: 'claim' })).toThrow('stale-review');
  advanceReviewJob(ledger, 'a', a.revision, { kind: 'claim' });
  const old = a.revision;
  advanceReviewJob(ledger, 'a', old, { kind: 'clarification', text: 'change' });
  expect(() => advanceReviewJob(ledger, 'a', old, { kind: 'summary', text: 'done' })).toThrow(
    'stale-review'
  );
  advanceReviewJob(ledger, 'a', a.revision, { kind: 'question', text: 'which?' });
  advanceReviewJob(ledger, 'a', a.revision, { kind: 'answer', text: 'second' });
  expect(reviewOrder(ledger).map((entry) => entry.id)).toEqual(['c', 'b', 'a']);
  advanceReviewJob(ledger, 'c', c.revision, { kind: 'claim' });
  advanceReviewJob(ledger, 'c', c.revision, { kind: 'applied', requestId: crypto.randomUUID() });
  advanceReviewJob(ledger, 'c', c.revision, { kind: 'interrupt' });
  expect(() =>
    advanceReviewJob(structuredClone(ledger), 'c', c.revision, { kind: 'retry' })
  ).toThrow('review-required');
  const state = createQuickEditAdvancedState();
  state.ui.review = ledger;
  expect(loadQuickEditAdvancedState(JSON.parse(JSON.stringify(state)))?.ui.review).toEqual(ledger);
  expect(
    loadQuickEditAdvancedState({ ...state, ui: { ...state.ui, review: { ...ledger, clock: 0 } } })
  ).toBeNull();
});
it('tracks stable identities and hides deleted, completed and general markers before grouping', () => {
  const document: ReviewDocument = {
    advancedContent: createQuickEditAdvancedContent(),
    annotations: [
      { id: 'zero', text: 'First', anchor: { kind: 'point', time: 0 } },
      { id: 'second', text: 'Second', anchor: { kind: 'point', time: 0 } },
      { id: 'project', text: 'General', anchor: { kind: 'project' } },
      { id: 'target', text: 'Move', anchor: { kind: 'element', type: 'text', id: 't' } },
    ],
    canvasComments: [],
    edits: [],
  };
  const fragment = {
    timeDomain: 'result' as const,
    id: 't',
    text: 'Title',
    originalText: 'Title',
    revision: 1,
    timingRevision: 1,
    start: 1,
    end: 3,
    alignment: 'range' as const,
    showInVideo: true,
  };
  document.advancedContent.text = { version: 1, fragments: [fragment] };
  const ledger: ReviewLedger = { clock: 0, jobs: [] };
  reconcileReviewJobs(ledger, document, document, 10);
  const first = ledger.jobs[0]!;
  advanceReviewJob(ledger, first.id, first.revision, { kind: 'submit' });
  advanceReviewJob(ledger, first.id, first.revision, { kind: 'claim' });
  advanceReviewJob(ledger, first.id, first.revision, { kind: 'summary', text: 'ok' });
  fragment.start = 2;
  expect(reviewTargets(document, 10)(document.annotations[3]!.anchor).slices).toEqual([
    { start: 2, end: 3 },
  ]);
  expect(visibleReviewNotes(document, 10, ledger).map((item) => item.id)).toEqual([
    'second',
    'target',
  ]);
  reconcileReviewJobs(ledger, document, document, 10);
  fragment.id = 'another';
  reconcileReviewJobs(ledger, document, document, 10);
  expect(ledger.jobs[3]).toMatchObject({ state: 'check', missing: true, lastTime: 2 });
  fragment.id = 't';
  expect(visibleReviewNotes(document, 10, ledger).map((item) => item.id)).toEqual(['second']);
});

it('projects live overlay tasks across cuts without changing their text or export window', () => {
  const document: ReviewDocument = {
    advancedContent: createQuickEditAdvancedContent(),
    annotations: [{ id: 'a', text: 'Shown', anchor: { kind: 'project' } }],
    canvasComments: [
      { ...createCanvasComment({ id: 'overlay', annotationId: 'a' }), renderToVideo: true },
    ],
    edits: [{ id: 'cut', kind: 'cut', start: 2, end: 4, requestedStart: 2, requestedEnd: 4 }],
  };
  const resolve = reviewTargets(document, 10);
  expect(resolve({ kind: 'element', type: 'canvas-comment', id: 'overlay' })).toMatchObject({
    missing: false,
    anchor: { kind: 'range', start: 0, end: 10 },
  });
  expect(resolve({ kind: 'element', type: 'edit', id: 'cut' })).toMatchObject({
    missing: false,
    slices: [],
    anchor: { kind: 'range', start: 2, end: 4 },
  });
  for (const type of [
    'effect',
    'title',
    'music',
    'zoom',
    'voiceover',
    'canvas-comment',
    'edit',
  ] as const) {
    expect(resolve({ kind: 'element', type, id: 'missing' })).toEqual({
      name: '',
      missing: true,
      slices: [],
    });
  }
  expect(showOnVideoWindow(document.annotations[0]!.anchor)).toEqual({});
  expect(showOnVideoWindow({ kind: 'element', type: 'edit', id: 'cut' })).toEqual({});
  expect(showOnVideoWindow({ kind: 'range', start: 0, end: 1 })).toEqual({ start: 0, end: 1 });
  expect(showOnVideoWindow({ kind: 'point', time: 0 })).toEqual({ start: 0 });
  expect(resolveOverlayComments(document)[0]).toMatchObject({
    resolvedText: 'Shown',
    renderToVideo: true,
  });
  const linked = document.canvasComments[0]!;
  expect(canvasCommentBubble(linked.style, { width: 120, height: 32 })).toMatchObject({
    maxWidth: 120,
    maxHeight: 28,
  });
  const geometry = {
    output: { width: 100, height: 100 },
    videoTransform: null,
    projection: [1, 0, 10, 0, 1, 0, 0, 0, 1] as const,
  };
  expect(switchCanvasCommentAttachment(linked, 'viewport', geometry)).toEqual({
    position: { x: 0.6, y: 0.5 },
  });
  expect(
    switchCanvasCommentAttachment({ ...linked, attachment: 'viewport' }, 'content', {
      ...geometry,
      projection: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    })
  ).toBeNull();
  expect(clampCanvasCommentTimes(linked, { start: -1, end: 20 }, 10)).toEqual({
    start: 0,
    end: 10,
  });
  expect(clampCanvasCommentTimes({ ...linked, start: 4 }, { end: 3 }, 10)).toEqual({
    start: 4,
    end: 4.1,
  });
  expect(clampCanvasCommentTimes({ ...linked, end: 4 }, { start: 6 }, 10)).toEqual({
    start: 3.9,
    end: 4,
  });
  expect(clampCanvasCommentTimes(linked, { start: 3, end: 1 }, 10)).toEqual({ start: 3, end: 3.1 });
  expect(clampCanvasCommentTimes(linked, { start: undefined, end: undefined }, 10)).toEqual({});
});

it.each(['music', 'voiceover'] as const)(
  'uses the independent %s clock through a video hold',
  async (lane) => {
    const { anchorReviewVoiceover } = await import('./voiceover-edits');
    const { buildReviewTimeMap } = await import('./timeline');
    const advancedContent = createQuickEditAdvancedContent();
    advancedContent.audio[lane] = [
      anchorReviewVoiceover(
        {
          id: 'later',
          assetId: 'asset',
          timelineStart: 7,
          duration: 1,
          sourceOffset: 0,
          volume: 1,
          muted: false,
          fadeIn: 0,
          fadeOut: 0,
        },
        buildReviewTimeMap(12, [])
      ),
    ];
    const resolve = reviewTargets(
      {
        advancedContent,
        annotations: [],
        canvasComments: [],
        edits: [
          {
            id: 'hold',
            kind: 'freeze',
            start: 4,
            end: 4,
            requestedStart: 4,
            requestedEnd: 4,
            duration: 2,
            frameTime: 3.98,
            frameDuration: 0.04,
            shiftAudio: false,
          },
        ],
      },
      12
    );
    expect(resolve({ kind: 'element', type: lane, id: 'later' }).slices).toEqual([
      { start: 7, end: 8 },
    ]);
  }
);

it('blocks direct retry when the result is uncertain, preserving a confirmed refusal retry', () => {
  for (const kind of ['uncertain', 'problem'] as const) {
    const ledger: ReviewLedger = { clock: 0, jobs: [] };
    const job = reviewDraft(ledger, 'task');
    advanceReviewJob(ledger, job.id, job.revision, { kind: 'submit' });
    advanceReviewJob(ledger, job.id, job.revision, { kind: 'claim' });
    advanceReviewJob(ledger, job.id, job.revision, { kind, text: 'check' });
    const retry = () =>
      advanceReviewJob(structuredClone(ledger), job.id, job.revision, { kind: 'retry' });
    if (kind === 'uncertain') expect(retry).toThrow('review-required');
    else expect(retry().state).toBe('queued');
  }
});

it('resolves a shape selected as a graphics task on its actual result interval', () => {
  const shape = createReviewRectangle(12, 14, 0);
  const document: ReviewDocument = {
    sequence: sequenceFixture(16),
    edits: [],
    annotations: [],
    canvasComments: [],
    advancedContent: {
      ...createQuickEditAdvancedContent(),
      annotationEffects: { enabled: true, instances: [], shapeClips: [shape] },
    },
  };
  const resolve = reviewTargets(document, 10);
  const target = { kind: 'element', type: 'effect', id: shape.id } as const;
  expect(resolve(target)).toMatchObject({ missing: false, slices: [{ start: 12, end: 14 }] });
  expect(resolve({ ...target, id: 'removed' })).toMatchObject({ missing: true, slices: [] });
});
