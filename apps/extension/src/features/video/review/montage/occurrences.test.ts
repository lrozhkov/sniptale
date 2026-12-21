import { expect, it } from 'vitest';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import { createQuickEditZoomRegion } from '../advanced/zoom';
import { createReviewRectangle } from '../annotation-effects/shape';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { shapeParent } from '../../project/motion/shape-parent';
import { applyReviewOperation, replayReviewHistory } from '../document';
import type { ReviewDocument, ReviewOperation } from '../types';
import { parseReviewOperation } from '../validation';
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
