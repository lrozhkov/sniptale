import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { applyReviewOperation, replayReviewHistory } from '../document';
import type { ReviewDocument, ReviewOperation } from '../types';
import { parseReviewDocumentBaseline, parseReviewOperation } from '../validation';
import type { SequenceCommand } from './commands';
import { differenceOfSequence, planSequenceEdit } from './history';
import { linkSequenceContent } from './links';
import { createQuickEditZoomRegion } from '../advanced/zoom';
import { createSequenceProjection } from './projection';
import { collectSequenceReferences, remapSequenceReferences } from './references';
import { sequenceFixture } from './test-support';

const initial = sequenceFixture();
const source = initial.sources[0]!;
const other = {
  ...source,
  id: 'B',
  assetId: 'bytes-B',
  mediaId: 'media-B',
  duration: 4,
  width: 720,
  height: 1280,
};
const baseline: ReviewDocument = {
  annotations: [],
  edits: [],
  canvasComments: [],
  advancedContent: createQuickEditAdvancedContent(),
  sequence: initial,
};
const trackId = 'screen';
const insert = {
  kind: 'insert',
  trackId,
  time: 6,
  source: other,
  newTrack: false,
  ripple: true,
} as const;

function serialized(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

function session() {
  let index = 0;
  let document = parseReviewDocumentBaseline(serialized(baseline), source.duration)!;
  const ids = () => 'item-' + ++index;
  const history: Extract<ReviewOperation, { target: 'sequence' }>[] = [];
  function commit(command: SequenceCommand) {
    const plan = planSequenceEdit(document.sequence!, command, ids)!;
    const input = {
      id: ids(),
      at: history.length,
      target: 'sequence',
      action: command.kind,
      change: plan.change,
    };
    const accepted = parseReviewOperation(serialized(input), source.duration);
    if (accepted?.target !== 'sequence') throw new Error('Rejected operation');
    expect(Object.isFrozen(accepted.change)).toBe(true);
    document = applyReviewOperation(document, accepted, source);
    expect(document.sequence).toEqual(plan.after);
    history.push(accepted);
    return document;
  }
  return { history, commit };
}

it('admits content only as a complete change against the resulting clock of an atomic command', () => {
  const { commit, history } = session();
  commit(insert);
  const before = baseline.advancedContent;
  const contentAt = (end: number) => ({
    ...before,
    annotationEffects: {
      enabled: true,
      instances: [],
      textClips: [
        {
          ...createReviewAnnotationTextClip('after-insert', 'Last', 13, end, 0),
          binding: 'timeline' as const,
        },
      ],
    },
  });
  const after = contentAt(15);
  const parse = (content: unknown) =>
    parseReviewOperation(serialized({ ...history[0], content }), source.duration);
  for (const invalid of [
    { after },
    { before },
    { before, after: before },
    { before, after, extra: true },
    { before, after: { ...after, ui: {} } },
  ])
    expect(parse(invalid)).toBeNull();
  const op = parse({ before, after })!;
  expect(op).not.toBeNull();
  expect(replayReviewHistory([op], 1, source, baseline).advancedContent).toEqual(after);
  expect(replayReviewHistory([op], 0, source, baseline)).toEqual(baseline);
  expect(() =>
    applyReviewOperation(baseline, parse({ before: after, after: before })!, source)
  ).toThrow('does not match');
  expect(() =>
    applyReviewOperation(baseline, parse({ before, after: contentAt(17) })!, source)
  ).toThrow('Text placement');
});

it('replays legacy focus moves and explicit gap placements with their own anchors', () => {
  const track = initial.tracks[0]!;
  const sequence = {
    ...initial,
    tracks: [{ ...track, clips: [{ ...track.clips[0]!, start: 2 }] }],
  };
  const focusAt = (at: number) => ({
    ...baseline.advancedContent,
    zoom: {
      enabled: true,
      regions: [createQuickEditZoomRegion({ id: 'eye', at, duration: 3 })],
    },
  });
  const before = focusAt(4);
  const after = focusAt(1);
  const bound = linkSequenceContent(sequence, baseline.advancedContent, before, trackId);
  const saved = { ...baseline, sequence: bound, advancedContent: before };
  const legacy = { id: 'move', at: 1, target: 'advancedContent' as const, before, after };
  const restored = replayReviewHistory([legacy], 1, source, saved);
  expect(restored.sequence?.tracks[0]?.clips[0]?.bindings?.[0]?.time).toBe('material');

  const placed = linkSequenceContent(bound, before, after, trackId);
  const move = parseReviewOperation(
    serialized({
      id: 'move',
      at: 1,
      target: 'sequence',
      action: 'target',
      change: differenceOfSequence(bound, placed),
      content: { before, after },
    }),
    source.duration
  )!;
  expect(placed.tracks[0]?.bindings?.[0]?.time).toBe('project');
  expect(replayReviewHistory([move], 1, source, saved).sequence).toEqual(placed);
  expect(replayReviewHistory([move], 0, source, saved)).toEqual(saved);
});

it('replays a local graphic binding on the right half and refuses missing targets on either side', () => {
  const label = createReviewAnnotationTextClip('asset-A', 'First', 4, 8, 0);
  const revised = { ...label, id: 'alternative', text: 'Second', order: 1 };
  const advancedContent = {
    ...baseline.advancedContent,
    annotationEffects: { enabled: true, instances: [], textClips: [label, revised] },
  };
  const binding = {
    id: 'shared',
    kind: 'label',
    itemId: label.id,
    time: 'material',
    position: 'layer',
  } as const;
  const track = initial.tracks[0]!;
  const clip = { ...track.clips[0]!, bindings: [binding] };
  const bound = { ...initial, tracks: [{ ...track, clips: [clip] }] };
  let serial = 0;
  const inserted = planSequenceEdit(bound, insert, () => 'new-' + ++serial)!.after;
  const remapped = remapSequenceReferences(inserted, (kind, id) => kind + '-' + id);
  const document = { ...baseline, sequence: remapped, advancedContent };
  const restored = parseReviewDocumentBaseline(serialized(document), source.duration)!;
  expect(restored).toEqual(document);
  expect(
    parseReviewDocumentBaseline({ ...baseline, sequence: remapped }, source.duration)
  ).toBeNull();
  const right = remapped.tracks[0]!.clips[2]!;
  const edit = planSequenceEdit(
    remapped,
    {
      kind: 'binding',
      trackId,
      clipId: right.id,
      before: binding,
      after: { ...binding, itemId: revised.id },
    },
    () => 'replacement'
  )!;
  const operation = parseReviewOperation(
    serialized({
      target: 'sequence',
      action: 'binding',
      change: edit.change,
      id: 'one',
      at: 1,
    }),
    source.duration
  )!;
  expect(operation).not.toBeNull();
  const current = replayReviewHistory([operation], 1, source, restored);
  const view = createSequenceProjection(current.sequence!, current.advancedContent);
  expect(view.frameAt(5).layers[0]?.bindings[0]?.owner).toEqual(label);
  expect(view.frameAt(11).layers[0]?.bindings[0]?.owner).toEqual(revised);
  expect(replayReviewHistory([operation], 0, source, restored)).toEqual(restored);
  const missing = {
    ...advancedContent,
    annotationEffects: { ...advancedContent.annotationEffects, textClips: [label] },
  };
  expect(() =>
    applyReviewOperation({ ...restored, advancedContent: missing }, operation, source)
  ).toThrow();
  expect(() =>
    applyReviewOperation(
      current,
      {
        id: 'remove-revision',
        at: 2,
        target: 'advancedContent',
        before: current.advancedContent,
        after: missing,
      },
      source
    )
  ).toThrow();
  expect(current.sequence).toEqual(edit.after);
});

it('restores A → B → A, a second full A and a branch at the same result cursor through Review history', () => {
  const { history, commit } = session();
  const split = commit({ kind: 'split', trackId, clipId: 'a1', time: 6 });
  const first = commit(insert);
  const added = commit({ ...insert, time: 16, source });
  const current = replayReviewHistory(history, 3, source, baseline);
  const projection = createSequenceProjection(current.sequence!);
  expect(current).toEqual(added);
  expect(projection.duration).toBe(28);
  expect(
    [0, 5, 6, 9, 10, 15, 16, 27].map((time) => {
      const current = projection.frameAt(time).layers[0]!;
      return [current.source.id, current.address.sourceTime];
    })
  ).toEqual([
    ['A', 0],
    ['A', 5],
    ['B', 0],
    ['B', 3],
    ['A', 6],
    ['A', 11],
    ['A', 0],
    ['A', 11],
  ]);
  expect(replayReviewHistory(history, 0, source, baseline)).toEqual(baseline);
  expect(replayReviewHistory(history, 1, source, baseline)).toEqual(split);
  const previous = replayReviewHistory(history, 2, source, baseline);
  expect(previous).toEqual(first);
  const branch = planSequenceEdit(
    previous.sequence!,
    { kind: 'visibility', trackId, visible: false },
    () => 'unused'
  )!;
  const operation = {
    target: 'sequence',
    action: 'visibility',
    change: branch.change,
    at: 3,
    id: 'branch',
  } as const;
  expect(
    replayReviewHistory([...history.slice(0, 2), operation], 3, source, baseline).sequence
  ).toEqual(branch.after);
  expect(replayReviewHistory(history, 3, source, baseline)).toEqual(added);
});

it('retains the last deleted A through a compacted base and remapped history on either side of the cursor', () => {
  const { history, commit } = session();
  const pair = commit({ ...insert, time: 12 });
  commit({ kind: 'remove', trackId, clipId: 'a1', ripple: true });
  const remap = (kind: string, id: string) => kind + '-' + id;
  const base = parseReviewDocumentBaseline(
    serialized({ ...pair, sequence: remapSequenceReferences(pair.sequence!, remap) }),
    source.duration
  )!;
  const entry = history.at(-1)!;
  const retained = parseReviewOperation(
    serialized({ ...entry, change: remapSequenceReferences(entry.change, remap) }),
    source.duration
  )!;
  if (retained.target !== 'sequence') throw new Error('Rejected change');
  const current = replayReviewHistory([retained], 1, source, base);
  const refs = collectSequenceReferences(current.sequence!, base.sequence, [retained.change]);
  expect([...refs.active.keys()]).toEqual(['media-media-B']);
  expect(refs.retained.media.get('media-media-A')).toEqual(new Set(['baseline', 'before:0']));
  const undo = replayReviewHistory([retained], 0, source, base);
  expect(undo.sequence!.sources.map((item) => item.mediaId)).toEqual([
    'media-media-A',
    'media-media-B',
  ]);
  expect(replayReviewHistory([retained], 1, source, base)).toEqual(current);
  expect([...collectSequenceReferences(current.sequence!).retained.media.keys()]).toEqual([
    'media-media-B',
  ]);
});

it('refuses mixed clocks, invalid identities, unsupported history and stale commands atomically', () => {
  const { history, commit } = session();
  const after = commit(insert);
  const entry = history[0]!;
  const edit = {
    id: 'legacy',
    kind: 'cut',
    start: 1,
    end: 3,
    requestedStart: 1,
    requestedEnd: 3,
  } as const;
  expect(parseReviewDocumentBaseline({ ...baseline, edits: [edit] }, 12)).toBeNull();
  expect(parseReviewDocumentBaseline({ ...baseline, sequence: null }, 12)).toBeNull();
  expect(parseReviewOperation({ ...entry, extra: 1 }, 12)).toBeNull();
  expect(parseReviewOperation({ ...entry, action: 'other' }, 12)).toBeNull();
  expect(() => replayReviewHistory(history, 1, source)).toThrow();
  expect(() => applyReviewOperation(after, entry, source)).toThrow();
  expect(() =>
    applyReviewOperation(
      after,
      { id: 'time', at: 3, target: 'edit', before: null, after: edit },
      source
    )
  ).toThrow();
  expect(replayReviewHistory(history, 1, source, baseline)).toEqual(after);
});

it('bounds a free note by the authored result on creation and keeps it through a shorter cut and compaction', () => {
  const { commit, history } = session();
  const extended = commit({ ...insert, time: 12 });
  const note = {
    target: 'annotation',
    id: 'note',
    at: 10,
    before: null,
    after: {
      id: 'review',
      text: 'after original',
      anchor: { kind: 'point', time: 15 },
    },
  } as const;
  expect(() => applyReviewOperation(baseline, note, source)).toThrow();
  expect(applyReviewOperation(extended, note, source).annotations).toEqual([note.after]);
  commit({ kind: 'remove', trackId, clipId: 'a1', ripple: true });
  const shortened = replayReviewHistory([history[0]!, note, history[1]!], 3, source, baseline);
  expect(shortened.annotations).toEqual([note.after]);
  expect(parseReviewDocumentBaseline(serialized(shortened), source.duration)).toEqual(shortened);
});
