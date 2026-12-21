import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import type { QuickEditAdvancedContent } from '../advanced/types';
import { createQuickEditZoomRegion } from '../advanced/zoom';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { projectReviewFocusGroups } from '../focus-edits';
import type { ReviewTextFragment } from '../text-types';
import { anchorSequenceVisual } from './anchors';
import { previousInstant, spanSegments } from './clock';
import { editSequence, type SequenceCommand } from './commands';
import { applySequenceChange, planSequenceEdit } from './history';
import type { ReviewSequence, SequenceBinding } from './model';
import { parseReviewSequence, parseSequenceChange } from './parser';
import { createSequenceProjection } from './projection';
import { sequenceFixture } from './test-support';

const initial = sequenceFixture();
const source = initial.sources[0]!;
const track = initial.tracks[0]!;
const clip = track.clips[0]!;
const trackId = track.id;
const clipId = clip.id;
const other = { ...source, id: 'B', mediaId: 'media-B', assetId: 'bytes-B', duration: 4 };
const insert = {
  kind: 'insert',
  trackId,
  time: 6,
  source: other,
  newTrack: false,
  ripple: true,
} as const;
const move = { kind: 'move', trackId, toTrackId: trackId, ripple: false } as const;
const label = createReviewAnnotationTextClip('pointer', 'Original', 4, 8, 0);
const phrase: ReviewTextFragment = {
  id: 'caption',
  start: 4,
  end: 8,
  timeDomain: 'source',
  alignment: 'word',
  revision: 3,
  timingRevision: 7,
  showInVideo: true,
  text: 'Hello',
  originalText: 'Hello',
  words: [{ start: 4, end: 7, text: 'Hello' }],
};
const content: QuickEditAdvancedContent = {
  ...createQuickEditAdvancedContent(),
  text: { version: 1, fragments: [phrase] },
  annotationEffects: {
    enabled: true,
    instances: [],
    textClips: [label, { ...label, id: 'edited', text: 'Changed', order: 1 }],
  },
  interactionTimeline: {
    presses: [
      { id: 'click', family: 'mouse', label: 'Click', button: 0, x: 0.5, y: 0.5, start: 5, end: 6 },
    ],
    overrides: [],
  },
};
function linked(kind: SequenceBinding['kind'], itemId: string): SequenceBinding {
  return { kind, id: 'link-' + itemId, itemId, time: 'material', position: 'layer' };
}
const original = linked('label', label.id);
const bindings: SequenceBinding[] = [
  original,
  linked('press', 'click'),
  { ...linked('caption', phrase.id), position: 'canvas' },
];
const bound = {
  ...initial,
  tracks: [{ ...track, clips: [{ ...clip, bindings }] }],
};
let next = 0;
const ids = () => 'new-' + ++next;
function edit(start: ReviewSequence, ...commands: SequenceCommand[]) {
  return commands.reduce((sequence, command) => editSequence(sequence, command, ids), start);
}

it('addresses expanded halves independently and restores the local link and original phase on redo', () => {
  const parts = edit(bound, insert);
  const [, middle, right] = parts.tracks[0]!.clips;
  const expanded = edit(
    parts,
    { ...move, clipId: right!.id, time: 12 },
    { ...move, clipId: middle!.id, time: 7 },
    { kind: 'trim', trackId, clipId, edge: 'end', sourceTime: 7 },
    { kind: 'trim', trackId, clipId: right!.id, edge: 'start', sourceTime: 5 }
  );
  const view = createSequenceProjection(expanded, content);
  for (const time of [5.5, 11.5]) {
    const { layers, canvasBindings } = view.frameAt(time);
    const layer = layers[0]!;
    expect(layer.clip.occurrenceId).toBe(clip.occurrenceId);
    expect(layer.address.sourceTime).toBe(5.5);
    expect(view.resultAtAddress(layer.address)).toBe(time);
    expect(layer.bindings).toMatchObject([
      { binding: original, duration: 4, elapsed: 1.5 },
      { binding: { itemId: 'click' }, elapsed: 0.5 },
    ]);
    expect(canvasBindings[0]).toMatchObject({ owner: phrase, elapsed: 1.5 });
  }
  expect(view.frameAt(7).layers[0]?.bindings).toEqual([]);
  expect(view.frameAt(7).canvasBindings).toEqual([]);
  const command = {
    kind: 'binding',
    trackId,
    clipId: right!.id,
    before: original,
    after: { ...original, itemId: 'edited' },
  } as const;
  const plan = planSequenceEdit(expanded, command, ids)!;
  const change = parseSequenceChange(JSON.parse(JSON.stringify(plan.change)))!;
  const restored = applySequenceChange(plan.after, change, 'undo');
  expect(restored).toEqual(expanded);
  const replay = applySequenceChange(restored, change, 'redo');
  expect(replay).toEqual(plan.after);
  const clipped = edit(replay, {
    kind: 'trim',
    trackId,
    clipId: right!.id,
    edge: 'start',
    sourceTime: 7,
  });
  expect(createSequenceProjection(clipped, content).frameAt(11.5).layers).toEqual([]);
  const returned = edit(
    clipped,
    { kind: 'trim', trackId, clipId: right!.id, edge: 'start', sourceTime: 5 },
    { ...move, kind: 'duplicate', clipId: right!.id, time: 18 },
    { ...insert, source, time: 25 }
  );
  const current = createSequenceProjection(returned, content);
  expect(current.frameAt(5.5).layers[0]?.bindings[0]?.owner).toBe(label);
  const edited = current.frameAt(11.5).layers[0]!.bindings[0]!;
  expect(edited).toMatchObject({ owner: { text: 'Changed' }, elapsed: 1.5 });
  expect(edited.binding.id).not.toBe(original.id);
  const copied = current.frameAt(18.5).layers[0]!;
  expect(copied.clip.occurrenceId).not.toBe(clip.occurrenceId);
  expect(copied.bindings[0]!.binding.id).not.toBe(edited.binding.id);
  expect(current.frameAt(30.5).layers[0]?.bindings).toEqual([]);
  expect(() => edit(replay, command)).toThrow('before-mismatch');
});

const hold = {
  id: 'hold',
  at: 3,
  frameTime: 2.98,
  frameDuration: 0.04,
  duration: 2,
  shiftAudio: true,
  shiftCamera: true,
};
const held = {
  ...clip,
  holds: [hold, { ...hold, id: 'second', duration: 1 }],
  bindings: [linked('focus', 'focus')],
};
const focus = anchorSequenceVisual(
  held,
  createQuickEditZoomRegion({ id: 'focus', at: 3, duration: 6 })
);
const authored = { ...content, zoom: { enabled: true, regions: [focus] } };
const heldSequence = { ...initial, tracks: [{ ...track, clips: [held] }] };

it('keeps phase through repeated splits in a hold, removal, copying and adjacent holds on the same frame', () => {
  const once = edit(heldSequence, { kind: 'split', trackId, clipId, time: 3.75 });
  const right = once.tracks[0]!.clips[1]!;
  const sample = createSequenceProjection(once, authored).frameAt(4.25).layers[0]!;
  expect(sample.address).toMatchObject({ sourceTime: 2.98, hold: { offset: 0.5 } });
  expect(sample.bindings[0]).toMatchObject({ elapsed: 1.25, duration: 6 });
  const twice = edit(
    once,
    { kind: 'split', trackId, clipId: right.id, time: 4 },
    { kind: 'remove', trackId, clipId, ripple: false },
    { kind: 'remove', trackId, clipId: right.id, ripple: false },
    { kind: 'shift', trackId, seconds: 2 }
  );
  const last = twice.tracks[0]!.clips[0]!;
  const duplicate = edit(twice, { ...move, kind: 'duplicate', clipId: last.id, time: 20 });
  const parsed = parseReviewSequence(JSON.parse(JSON.stringify(duplicate)))!;
  expect(parsed).toEqual(duplicate);
  const projection = createSequenceProjection(parsed, authored);
  for (const time of [6.25, 20.25]) {
    const layer = projection.frameAt(time).layers[0]!;
    expect(layer.address.hold?.offset).toBe(0.25);
    expect(projection.resultAtAddress(layer.address)).toBe(time);
    expect(layer.bindings[0]?.elapsed).toBe(1.25);
    expect(projection.frameAt(time + 1).layers[0]?.bindings[0]?.elapsed).toBe(2.25);
  }
  const created = anchorSequenceVisual(
    last,
    createQuickEditZoomRegion({ id: 'new', at: 6.25, duration: 0.5 })
  );
  expect(created.visualAnchor).toEqual([
    {
      start: 1.25,
      end: 1.75,
      freezeId: hold.id,
      offset: 0,
      rate: 1,
      sourceTime: 3,
    },
  ]);
});

it('matches Review focus phase for two holds, speed and trim on a single recording', () => {
  const reference = projectReviewFocusGroups([focus], spanSegments(held))[0]!.slices;
  const timed = edit(
    heldSequence,
    { kind: 'trim', trackId, clipId, edge: 'start', sourceTime: 1 },
    { kind: 'speed', trackIds: [trackId], range: { start: 6, end: 10 }, rate: 2 }
  );
  const view = createSequenceProjection(timed, authored);
  for (const [result, originalTime] of [
    [3, 3],
    [4.5, 4.5],
    [5, 5],
    [6.25, 6.5],
    [7, 8],
  ] as const) {
    const expected = reference.find(
      (item) => item.start <= originalTime && originalTime < item.end
    )!;
    const clock = expected.phaseClock!;
    expect(view.frameAt(result).layers[0]?.bindings[0]?.elapsed).toBeCloseTo(
      clock.offset + (originalTime - expected.start) * clock.rate,
      9
    );
  }
});

it('hides layer objects while retaining caption words and versions in a background cut', () => {
  const hidden = edit(bound, {
    kind: 'cut',
    trackId,
    mode: 'background',
    range: { start: 5, end: 6 },
  });
  const frame = createSequenceProjection(hidden, content).frameAt(5.5);
  expect(frame.layers).toEqual([]);
  expect(frame.canvasBindings).toMatchObject([{ owner: phrase, elapsed: 1.5 }]);
  const cutId = hidden.tracks[0]!.clips[1]!.cut!.id;
  const restored = edit(hidden, { kind: 'restore', trackId, cutId });
  expect(createSequenceProjection(restored, content).frameAt(5.5).layers[0]?.bindings).toHaveLength(
    2
  );
  const collapsed = edit(bound, {
    kind: 'cut',
    trackId,
    mode: 'ripple',
    range: { start: 5, end: 6 },
  });
  expect(createSequenceProjection(collapsed, content).frameAt(5).canvasBindings[0]?.elapsed).toBe(
    2
  );
});

it('holds the original word, continues a voice take and preserves shifted text anchor revisions', () => {
  const native: ReviewTextFragment = {
    ...phrase,
    timeDomain: 'result',
    sourceAnchor: {
      duration: 4,
      spans: [{ start: 4, end: 8, offset: 0, duration: 4 }],
      words: [{ start: 0, end: 3, text: 'Hello' }],
    },
  };
  const voice: ReviewTextFragment = {
    ...native,
    id: 'take',
    origin: { kind: 'voiceover', clipId: 'voice', start: 0, end: 4 },
  };
  const spoken = edit(
    bound,
    {
      kind: 'binding',
      clipId,
      trackId,
      before: null,
      after: { ...linked('caption', voice.id), position: 'canvas' },
    },
    { kind: 'hold', clipId, trackId, hold: { ...hold, at: 5, frameTime: 4.98, duration: 1 } },
    { kind: 'shift', trackId, seconds: 10 }
  );
  const view = createSequenceProjection(spoken, {
    ...content,
    text: { version: 1, fragments: [native, voice] },
  });
  expect(view.frameAt(5.5).canvasBindings).toEqual([]);
  expect(view.frameAt(15.5).canvasBindings).toMatchObject([
    { owner: native, elapsed: 1 },
    { owner: voice, elapsed: 1.5 },
  ]);
  expect(view.frameAt(18.5).canvasBindings).toMatchObject([{ owner: native, elapsed: 3.5 }]);
  expect(
    createSequenceProjection(spoken, {
      ...content,
      text: { version: 1, fragments: [phrase, voice] },
    }).frameAt(15.5).canvasBindings[0]?.elapsed
  ).toBe(1);
});

it('keeps through-track time moving on both sides of a transition and freezes only the opposite clip', () => {
  const zoom = createQuickEditZoomRegion({ id: 'zoom', at: 1, duration: 9 });
  const inserted = edit(bound, insert);
  const project = edit(
    inserted,
    {
      kind: 'binding',
      trackId,
      before: null,
      after: { ...linked('focus', 'zoom'), time: 'project' },
    },
    {
      kind: 'join',
      trackId,
      leftId: clipId,
      rightId: inserted.tracks[0]!.clips[1]!.id,
      settings: { type: 'dissolve', before: 0.5, after: 0.5 },
    }
  );
  const view = createSequenceProjection(project, {
    ...content,
    zoom: { enabled: true, regions: [zoom] },
  });
  const side = view.frameAt(6.25).layers[0]!.join!;
  expect(side.left.bindings[0]?.elapsed).toEqual(5.25);
  expect(side.right.bindings[0]?.elapsed).toEqual(5.25);
  expect(side.left.bindings[1]?.elapsed).toBe(previousInstant(6) - 4);
  expect(side.right.bindings).toHaveLength(1);
});

it.each([false, true])(
  'keeps canvas time and ownership after a solo move with replacement %s',
  (replacement) => {
    const canvas = { ...original, position: 'canvas' as const };
    const base = { ...initial, tracks: [{ ...track, clips: [{ ...clip, bindings: [canvas] }] }] };
    const moved = edit(base, { ...move, clipId, time: 12, solo: true });
    const sequence = replacement
      ? edit(moved, { ...insert, source: { ...other, duration: 12 }, ripple: false, time: 0 })
      : moved;
    const view = createSequenceProjection(sequence, content);
    expect(view.frameAt(5.5).canvasBindings).toMatchObject([
      { clip: { id: clipId, start: 12 }, elapsed: 1.5, owner: label },
    ]);
    expect(view.frameAt(8).canvasBindings).toEqual([]);
    expect(view.frameAt(17.5).canvasBindings).toEqual([]);
  }
);

it('keeps a solo layer on its original row when its owner moves to another empty row', () => {
  const base = {
    ...initial,
    tracks: [
      { ...track, clips: [{ ...clip, bindings: [original] }] },
      { ...track, id: 'camera', clips: [] },
    ],
  };
  const sequence = edit(
    base,
    { ...move, clipId, time: 12, toTrackId: 'camera', solo: true },
    { ...insert, source: { ...other, duration: 12 }, ripple: false, time: 0 }
  );
  const view = createSequenceProjection(sequence, content);
  expect(view.frameAt(5.5).layers.find((x) => x.trackId === 'screen')?.bindings).toMatchObject([
    { elapsed: 1.5, owner: label },
  ]);
  expect(view.frameAt(17.5).layers.flatMap((x) => x.bindings)).toEqual([]);
});
