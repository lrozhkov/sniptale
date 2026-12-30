import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { createQuickEditZoomRegion } from '../advanced/zoom';
import { createReviewRectangle } from '../annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { shapeParent } from '../../project/motion/shape-parent';
import { applyReviewOperation, replayReviewHistory } from '../document';
import type { ReviewDocument, ReviewOperation } from '../types';
import { parseReviewOperation } from '../validation';
import { planSequenceEdit, applySequenceChange } from './history';
import { editSequence } from './commands';
import { projectSequenceVisuals } from './materials';
import { clipDuplicate } from './occurrences';
import { sequenceFixture } from './test-support';

function fixture() {
  const initial = sequenceFixture();
  const source = initial.sources[0]!;
  const before = createQuickEditAdvancedContent();
  const shape = createReviewRectangle(4, 8, 2);
  const label = {
    ...createReviewAnnotationTextClip('linked', 'Scene', 4, 8, 3),
    parent: shapeParent(shape.id, shape),
    layerStyle: { mask: { sourceId: shape.id, inverted: false, feather: 1 } },
  };
  const group = {
    id: 'group',
    name: 'Scene',
    members: [shape.id, label.id],
    x: 0.5,
    y: 0.5,
    width: 0.4,
    height: 0.3,
    rotation: 60,
    scale: 0.75,
  };
  const title = {
    ...createReviewAnnotationTextClip('free', 'Title', 2, 5, 0),
    binding: 'timeline' as const,
  };
  const focus = {
    ...createQuickEditZoomRegion({ id: 'zoom', at: 4, duration: 4 }),
    timeDomain: 'result' as const,
  };
  const phrase = {
    id: 'recognized',
    text: 'Hi',
    originalText: 'Hi',
    start: 4,
    end: 8,
    showInVideo: true,
    alignment: 'manual' as const,
    timeDomain: 'source' as const,
    origin: { kind: 'original' as const, occurrenceId: 'first', start: 4, end: 8 },
    revision: 0,
    timingRevision: 0,
  };
  const motion = {
    visualAnchor: [{ start: 1, end: 7, offset: 0, rate: 1 }],
    binding: 'recording' as const,
    timeDomain: 'result' as const,
    id: 'authored-cursor',
    start: 1,
    end: 7,
    enabled: true,
    shape: 'pointer' as const,
    size: 44,
    color: '#eeeeee',
    outline: '#252525',
    shadow: true,
    easing: 'smooth' as const,
    points: [
      { id: 'from', at: 0, x: 0.2, y: 0.3 },
      { id: 'to', at: 1, x: 0.8, y: 0.7 },
    ],
  };
  const after = {
    ...before,
    cursorMotionEnabled: true,
    cursorMotions: [motion],
    interactionTimeline: {
      presses: [1, 7].map((start) => ({
        id: 'click-' + start,
        start,
        end: start + 0.5,
        family: 'mouse' as const,
        label: 'Click',
        button: 0 as const,
        x: 0.5,
        y: 0.5,
      })),
      overrides: [],
    },
    annotationEffects: {
      enabled: true,
      instances: [],
      shapeClips: [shape],
      textClips: [title, label],
      graphicGroups: [group],
    },
    text: { version: 1 as const, fragments: [phrase] },
    zoom: { ...before.zoom, regions: [focus] },
  };
  let serial = 0;
  const ids = () => 'id-' + ++serial;
  const trackId = 'screen';
  const sequence = editSequence(initial, { kind: 'split', trackId, clipId: 'a1', time: 6 }, ids);
  const baseline: ReviewDocument = {
    annotations: [],
    edits: [],
    canvasComments: [],
    advancedContent: before,
    sequence,
  };
  const bound = applyReviewOperation(
    baseline,
    { target: 'advancedContent', id: 'create', at: 1, before, after },
    source
  );
  const right = sequence.tracks[0]!.clips[1]!.id;
  const original = bound.sequence!;
  function duplicate(group?: string[]) {
    const command = {
      kind: 'duplicate' as const,
      trackId,
      clipId: right,
      toTrackId: trackId,
      time: 12,
      ripple: true,
      ...(group ? { group } : {}),
    };
    const moved = editSequence(original, command, ids);
    const changes = clipDuplicate(original, moved, after, group ?? [right], ids);
    const raw: ReviewOperation = {
      target: 'sequence',
      action: 'duplicate',
      at: 2,
      id: 'copy',
      ...changes,
    };
    const op = parseReviewOperation(JSON.parse(JSON.stringify(raw)), 12);
    expect(op).toBeTruthy();
    const stored = replayReviewHistory([op!], 1, source, bound);
    expect(replayReviewHistory([op!], 0, source, bound)).toEqual(bound);
    return {
      sequence: stored.sequence!,
      content: projectSequenceVisuals(stored.sequence, stored.advancedContent),
    };
  }
  return { duplicate, original, after, shape, label, right };
}

it('keeps the phase and the parent of a copied title while retaining one free title and one source', () => {
  const { duplicate, shape, label, after } = fixture();
  const { sequence, content } = duplicate();
  const lane = content.annotationEffects!;
  expect(sequence.sources).toHaveLength(1);
  expect(content.interactionTimeline?.presses).toHaveLength(3);
  expect(content.cursorMotions).toHaveLength(2);
  expect(lane.shapeClips).toHaveLength(2);
  expect(lane.textClips).toHaveLength(3);
  expect(lane.shapeClips![1]!.id).not.toBe(shape.id);
  expect(lane.textClips![2]!.id).not.toBe(label.id);
  expect(lane.textClips![2]!.parent?.id).toBe(lane.shapeClips![1]!.id);
  expect(lane.textClips![1]!.parent?.id).toBe(shape.id);
  expect(lane.textClips![2]!.layerStyle?.mask?.sourceId).toBe(lane.shapeClips![1]!.id);
  expect(lane.graphicGroups).toHaveLength(2);
  expect(lane.graphicGroups![1]).toEqual({
    ...after.annotationEffects.graphicGroups[0],
    id: expect.not.stringMatching(/^group$/),
    members: [lane.shapeClips![1]!.id, lane.textClips![2]!.id],
  });
  expect(lane.textClips![2]!.visualAnchor).toMatchObject([{ start: 12, end: 14, offset: 2 }]);
  expect(content.zoom.regions[1]!.visualAnchor).toMatchObject([{ start: 12, end: 14, offset: 2 }]);
  expect(content.text?.fragments[1]?.origin?.occurrenceId).toBe(
    sequence.tracks[0]!.clips[2]!.occurrenceId
  );
  expect(content.text?.fragments[1]?.materialTime?.[0]?.resultStart).toBe(12);
  expect(after.text.fragments).toHaveLength(1);
});

it('creates one linked copy for a group of selected halves even in reverse selection order', () => {
  const { duplicate, right } = fixture();
  const { sequence, content } = duplicate([right, 'a1']);
  const clips = sequence.tracks[0]!.clips;
  expect(clips).toHaveLength(4);
  expect(clips[2]!.occurrenceId).toBe(clips[3]!.occurrenceId);
  expect(content.zoom.regions).toHaveLength(2);
  expect(content.zoom.regions[1]!.visualAnchor).toMatchObject([
    { start: 16, end: 18, offset: 0 },
    { start: 18, end: 20, offset: 2 },
  ]);
  expect(content.annotationEffects?.shapeClips).toHaveLength(2);
  expect(content.text?.fragments).toHaveLength(2);
});

it('refuses to attach content to a missing or retimed duplicate', () => {
  const first = sequenceFixture();
  const track = first.tracks[0]!;
  const clip = track.clips[0]!;
  const content = createQuickEditAdvancedContent();
  const ids = () => crypto.randomUUID();
  expect(() => clipDuplicate(first, first, content, [clip.id], ids)).toThrow('missing-clip');
  const copy = { ...clip, id: ids(), occurrenceId: ids(), start: 12, sourceStart: 1 };
  const edited = { ...first, tracks: [{ ...track, clips: [clip, copy] }] };
  expect(() => clipDuplicate(first, edited, content, [clip.id], ids)).toThrow('invalid-duplicate');
  expect(clip.sourceStart).toBe(0);
});

it('reorders one uncut clip across a project cursor and stores both halves in reversible history', () => {
  const { after } = fixture();
  const cursor = after.cursorMotions[0]!;
  const content = {
    ...createQuickEditAdvancedContent(),
    cursorMotionEnabled: true,
    cursorMotions: [cursor],
  };
  const sequence = sequenceFixture();
  const track = sequence.tracks[0]!;
  track.bindings = [
    { id: 'layer', kind: 'cursor', time: 'project', position: 'layer', itemId: cursor.id },
  ];
  let serial = 0;
  const result = planSequenceEdit(
    sequence,
    {
      kind: 'structure',
      operation: { mode: 'move', start: 0, end: 4, at: 8, music: false, graphics: true },
    },
    () => 'new-' + ++serial,
    undefined,
    content
  )!;
  const raw = {
    target: 'sequence',
    action: 'structure',
    id: 'move',
    at: 1,
    change: result.change,
    content: result.content,
  };
  expect(parseReviewOperation(JSON.parse(JSON.stringify(raw)), 12)).toBeTruthy();
  expect(result.after.tracks[0]!.clips.map((c) => c.start)).toEqual([0, 4, 8]);
  expect(
    result.after.tracks[0]!.bindings?.map((b) => b.anchor?.map((a) => [a.start, a.end, a.offset]))
  ).toEqual([[[0, 3, 3]], [[5, 8, 0]]]);
  expect(applySequenceChange(result.after, result.change, 'undo')).toEqual(sequence);
});

it('swaps two newly split scenes across a timeline title without changing its clock', () => {
  const sequence = sequenceFixture();
  const scene = {
    id: 'first-scene',
    start: 0,
    end: 4,
    title: 'Left',
    chapter: true,
    excluded: false,
  };
  sequence.structure = {
    scenes: [scene, { ...scene, id: 'second-scene', start: 4, end: 12, title: 'Right' }],
    markers: [],
  };
  const text = {
    ...createReviewAnnotationTextClip('title', 'Scene', 2, 5, 0),
    binding: 'timeline' as const,
    graphicTrack: null,
  };
  const content = {
    ...createQuickEditAdvancedContent(),
    annotationEffects: { enabled: true, instances: [], textClips: [text] },
  };
  let serial = 0;
  const r = planSequenceEdit(
    sequence,
    {
      kind: 'structure',
      operation: { mode: 'move', start: 0, end: 4, at: 12, music: false, graphics: true },
    },
    () => 'new-' + ++serial,
    undefined,
    content
  )!;
  const op = {
    target: 'sequence',
    action: 'structure',
    id: 'move',
    at: 1,
    change: r.change,
    content: r.content,
  };
  expect(parseReviewOperation(JSON.parse(JSON.stringify(op)), 12)).toBeTruthy();
  expect(r.after.structure?.scenes.map((s) => s.title)).toEqual(['Right', 'Left']);
  expect(
    r.content?.after.annotationEffects?.textClips?.map((t) => [
      t.start,
      t.end,
      t.phaseIn,
      t.phaseOut,
      t.binding,
      t.visualAnchor,
    ])
  ).toEqual([
    [0, 1, 2, undefined, 'timeline', undefined],
    [10, 12, undefined, 1, 'timeline', undefined],
  ]);
  expect(applySequenceChange(r.after, r.change, 'undo')).toEqual(sequence);
});

it('keeps adjacent edges valid when swapping a short first scene back to the origin', () => {
  const content = createQuickEditAdvancedContent();
  const end = 4.570592147279284;
  let serial = 0;
  const move = (sequence: ReturnType<typeof sequenceFixture>, cut: number, at: number) =>
    planSequenceEdit(
      sequence,
      {
        kind: 'structure',
        operation: { mode: 'move', start: 0, end: cut, at, music: false, graphics: true },
      },
      () => 'new-' + ++serial,
      undefined,
      content
    )!.after;
  const after = move(sequenceFixture(), end * 0.1, end);
  const [, middle, last] = after.tracks[0]!.clips;
  // The scene boundary is independent of the media split rounded to source time.
  const restored = move(after, middle!.start, end);
  const clips = restored.tracks[0]!.clips;
  expect(clips.map((c) => c.sourceStart)).toEqual([0, end * 0.1, last!.sourceStart]);
  expect(clips[1]!.start).toBe(clips[0]!.sourceEnd);
  expect(clips[1]!.sourceEnd).toBe(clips[2]!.sourceStart);
});

it('replays linked task points and ranges across a scene split and detaches lost samples', () => {
  const sequence = sequenceFixture();
  const source = sequence.sources[0]!;
  const content = createQuickEditAdvancedContent();
  const baseline: ReviewDocument = {
    sequence,
    advancedContent: content,
    annotations: [
      { id: 'a', text: 'Point', anchor: { kind: 'point', time: 5 }, clipId: 'a1' },
      { id: 'b', text: 'Range', anchor: { kind: 'range', start: 1, end: 3 }, clipId: 'a1' },
      { id: 'c', text: 'Free', anchor: { kind: 'point', time: 5 } },
    ],
    edits: [],
    canvasComments: [],
  };
  let serial = 0;
  function edit(mode: 'move' | 'delete') {
    const plan = planSequenceEdit(
      sequence,
      {
        kind: 'structure',
        operation: { mode, start: 0, end: 4, at: 12, music: false, graphics: true },
      },
      () => 'new-' + ++serial,
      undefined,
      content
    )!;
    const op = parseReviewOperation(
      { target: 'sequence', action: 'structure', id: mode, at: 1, change: plan.change },
      12
    )!;
    expect(replayReviewHistory([op], 0, source, baseline)).toEqual(baseline);
    return replayReviewHistory([op], 1, source, baseline);
  }
  const moved = edit('move');
  expect(moved.annotations[0]).toMatchObject({
    clipId: moved.sequence!.tracks[0]!.clips[0]!.id,
    anchor: { kind: 'point', time: 1 },
  });
  expect(moved.annotations[1]?.anchor).toEqual({ kind: 'range', start: 9, end: 11 });
  expect(moved.annotations[2]).toEqual(baseline.annotations[2]);
  const deleted = edit('delete');
  expect(deleted.annotations[1]).toEqual({
    id: 'b',
    text: 'Range',
    anchor: { kind: 'range', start: 1, end: 3 },
  });
  const task = moved.annotations[0]!;
  const update = {
    target: 'annotation',
    id: 'save',
    at: 2,
    before: task,
    after: { ...task, text: 'New' },
  };
  expect(parseReviewOperation(JSON.parse(JSON.stringify(update)), 12)).toEqual(update);
});
