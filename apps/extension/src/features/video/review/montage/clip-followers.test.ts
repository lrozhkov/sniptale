import { it, expect } from 'vitest';
import { sequenceFixture } from './test-support';
import { detachSequenceSound } from './audio';
import { createQuickEditAdvancedContent } from '../advanced/defaults';
import {
  changeClipTiming,
  clipTimingItems,
  timingClips,
  timingOwners,
  timingTargets,
} from './clip-timing';
import { followerItems, transportFollowers } from './clip-followers';
import { editSequence } from './commands';
import { clipDuplicate } from './occurrences';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { createQuickEditZoomRegion } from '../advanced/zoom';
import type { SequenceBinding } from './model';
let serial = 0;
const ids = () => 'made-' + ++serial;
function fixture() {
  const content = createQuickEditAdvancedContent();
  const sequence = detachSequenceSound(sequenceFixture(), 'screen', 'a1', 'music', ids);
  const take = {
    id: 'voice',
    binding: 'timeline' as const,
    assetId: 'audio',
    timelineStart: 2,
    sourceOffset: 0,
    duration: 3,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  content.audio.voiceover = [take];
  content.audio.music = [{ ...take, id: 'song' }];
  content.text = {
    version: 1,
    fragments: [
      {
        id: 'speech',
        start: 2,
        end: 5,
        timeDomain: 'result',
        alignment: 'word',
        revision: 0,
        timingRevision: 0,
        showInVideo: true,
        text: 'Hi',
        originalText: 'Hi',
        words: [{ text: 'Hi', start: 2, end: 4 }],
      },
    ],
  };
  const items = clipTimingItems(sequence, content, ['a1'], undefined);
  const command = { kind: 'clip-timing' as const, items, clips: ['a1'], follow: true };
  return { content, sequence, command };
}
it('binds distinct sound, captions and takes and transports each once', () => {
  const { content, sequence, command } = fixture();
  expect(command.items.map((x) => x.kind).sort()).toEqual([
    'caption',
    'music',
    'sound',
    'voiceover',
  ]);
  const linked = changeClipTiming(sequence, content, command, undefined, ids).sequence;
  const owners = followerItems(linked, content, new Set(['a1']), undefined, true);
  expect(owners).toHaveLength(4);
  expect(owners.every((x) => x.follow && timingOwners(linked, x)[0] === 'a1')).toBe(true);
  expect(followerItems(linked, content, new Set(), undefined)).toEqual([]);
  const moved = editSequence(
    linked,
    { kind: 'move', time: 4, trackId: 'screen', clipId: 'a1', toTrackId: 'screen', ripple: false },
    ids
  );
  const result = transportFollowers(linked, moved, content, undefined);
  expect(result.sequence.sounds[0]?.start).toBe(4);
  expect(result.content.audio.music[0]?.timelineStart).toBe(6);
  expect(result.content.audio.voiceover[0]?.timelineStart).toBe(6);
  expect(result.content.text?.fragments[0]).toMatchObject({
    start: 6,
    end: 9,
    words: [{ start: 6, end: 8 }],
  });
  expect(() => transportFollowers(linked, moved, content, { text: true })).toThrow('track-locked');
  expect(
    transportFollowers(linked, moved, content, undefined, undefined, undefined, new Set(['a1']))
      .content
  ).toBe(content);
  const unlinked = changeClipTiming(linked, content, { ...command, follow: false }, undefined, ids);
  expect(unlinked.sequence.tracks[0]?.clips[0]?.followers).toBeUndefined();
  expect(() => changeClipTiming(sequence, content, command, { music: true }, ids)).toThrow(
    'invalid-binding'
  );
});
it('duplicates links with fresh ids and remaps a detached caption to another owner', () => {
  const { sequence, content, command } = fixture();
  const linked = changeClipTiming(sequence, content, command, undefined, ids).sequence;
  const duplicate = {
    kind: 'duplicate' as const,
    trackId: 'screen',
    toTrackId: 'screen',
    time: 12,
    clipId: 'a1',
    ripple: true,
  };
  const after = editSequence(linked, duplicate, ids);
  const copy = clipDuplicate(linked, after, content, ['a1'], ids);
  expect(copy.content?.after.audio.music.map((x) => x.timelineStart)).toEqual([2, 14]);
  expect(copy.content?.after.text?.fragments[1]?.words?.[0]?.start).toBe(14);
  expect(() => clipDuplicate(linked, after, content, ['a1'], ids, { voiceover: true })).toThrow(
    'track-locked'
  );
  const destination = after.tracks[0]!.clips[1]!.id;
  const items = command.items.filter((x) => x.kind === 'caption');
  const retarget = { ...command, destination, clips: [destination], items };
  const assigned = changeClipTiming(after, content, retarget, undefined, ids);
  expect(assigned.content?.after.text?.fragments[0]?.start).toBe(14);
  expect(() =>
    changeClipTiming(after, content, { ...retarget, follow: false }, undefined, ids)
  ).toThrow('invalid-binding');
});
it('preserves project clocks across binding and detaching graphics, camera and press events', () => {
  const content = createQuickEditAdvancedContent();
  content.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [createReviewAnnotationTextClip('title', 'Title', 2, 5, 0)],
  };
  content.zoom = {
    ...content.zoom,
    regions: [createQuickEditZoomRegion({ id: 'zoom', at: 2, duration: 3 })],
  };
  content.interactionTimeline = {
    presses: [
      { id: 'click', family: 'mouse', label: 'Click', button: 0, x: 0.5, y: 0.5, start: 3, end: 4 },
    ],
    overrides: [],
  };
  const initial = sequenceFixture();
  const split = editSequence(
    initial,
    { kind: 'split', trackId: 'screen', clipId: 'a1', time: 6 },
    ids
  );
  const track = split.tracks[0]!;
  const link = (kind: SequenceBinding['kind'], itemId: string): SequenceBinding => ({
    id: ids(),
    kind,
    itemId,
    time: 'project',
    position: 'layer',
  });
  const seq = {
    ...split,
    tracks: [
      {
        ...track,
        bindings: [link('label', 'title'), link('focus', 'zoom'), link('press', 'click')],
      },
    ],
  };
  const clips = timingClips(seq);
  const items = clipTimingItems(seq, content, clips, undefined);
  expect(items.map((x) => x.lane).sort()).toEqual(['annotationEffects', 'mouse', 'zoom']);
  expect(timingOwners(seq, items[0]!)).toEqual([]);
  expect(timingTargets(seq, items[0]!)).toHaveLength(2);
  const command = { kind: 'clip-timing' as const, clips, items, follow: true };
  const linked = changeClipTiming(seq, content, command, undefined, ids);
  expect(linked.sequence.tracks[0]?.bindings).toBeUndefined();
  const next = linked.content?.after ?? content;
  const bound = clipTimingItems(linked.sequence, next, clips, undefined);
  expect(bound).toHaveLength(3);
  expect(timingOwners(linked.sequence, bound[0]!)).toEqual(['a1']);
  expect(timingTargets(linked.sequence, bound[0]!).map((x) => x.clip.id)).toEqual([clips[1]]);
  const detached = changeClipTiming(
    linked.sequence,
    next,
    { ...command, follow: false },
    undefined,
    ids
  );
  expect(detached.sequence.tracks[0]?.bindings).toHaveLength(3);
  expect(clipTimingItems(linked.sequence, next, [clips[1]!], undefined)).toEqual([]);
  expect(
    clipTimingItems(seq, content, clips, { mouse: true }).find((x) => x.kind === 'press')
      ?.unavailable
  ).toBe('locked');
  const destination = clips[1]!;
  const reassigned = changeClipTiming(
    linked.sequence,
    next,
    {
      ...command,
      items: items.filter((i) => i.kind === 'label'),
      destination,
      clips: [destination],
    },
    undefined,
    ids
  );
  expect(reassigned.content?.after.annotationEffects?.textClips?.[0]?.start).toBe(8);
});

it('projects recognized speech on its occurrence and excludes unrelated fragments', () => {
  const { content } = fixture();
  const sequence = sequenceFixture();
  const fragment = content.text!.fragments[0]!;
  content.text!.fragments = [
    {
      ...fragment,
      timeDomain: 'source',
      origin: { kind: 'original', occurrenceId: 'first', start: 2, end: 5 },
    },
  ];
  const linked = followerItems(sequence, content, new Set(['a1']), undefined, true);
  expect(linked.find((x) => x.kind === 'caption')).toMatchObject({
    start: 2,
    end: 5,
    follow: true,
    occurrence: 'first',
  });
  const all = followerItems(sequence, content, new Set(['a1']), undefined);
  const caption = all.find((x) => x.kind === 'caption')!;
  const detached = changeClipTiming(
    sequence,
    content,
    { kind: 'clip-timing', clips: ['a1'], items: [caption], follow: false },
    undefined,
    ids
  );
  expect(detached.content?.after.text?.fragments[0]).toMatchObject({
    timeDomain: 'result',
    words: [{ start: 2, end: 4 }],
  });
});

it('duplicates speech corrections with fresh recording and linked take identities', () => {
  const { sequence, content, command } = fixture();
  const phrases = [{ start: 0.25, end: 0.75, gain: 1.4, clarity: true }];
  content.audio.speechEnhancement = [
    { kind: 'occurrence', id: 'first', phrases, denoise: false },
    { kind: 'voiceover', id: 'voice', phrases, denoise: false },
  ];
  const linked = changeClipTiming(sequence, content, command, undefined, ids).sequence;
  const after = editSequence(
    linked,
    {
      kind: 'duplicate',
      trackId: 'screen',
      toTrackId: 'screen',
      time: 12,
      clipId: 'a1',
      ripple: true,
    },
    ids
  );
  const copied = clipDuplicate(linked, after, content, ['a1'], ids).content!.after.audio;
  expect(copied.speechEnhancement).toEqual([
    ...content.audio.speechEnhancement,
    { kind: 'occurrence', id: after.tracks[0]!.clips[1]!.occurrenceId, phrases, denoise: false },
    { kind: 'voiceover', id: copied.voiceover[1]!.id, phrases, denoise: false },
  ]);
  expect(copied.speechEnhancement?.[3]?.phrases).not.toBe(phrases);
});
