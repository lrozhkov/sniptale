import { expect, it } from 'vitest';
import { planSequenceEdit, applySequenceChange } from './history';
import { sequenceFixture } from './test-support';
import type { SequenceCommand } from './commands';
import { createQuickEditAdvancedState } from '../advanced/defaults';
import { originalAudioMutesForTrack } from '../advanced/original-audio-mutes';
import type { ReviewTextFragment } from '../text-types';
import { needsSequenceEventProjection, sequenceEventId } from './events';
import { projectSpeech, speechRange } from './material-time';

const initial = sequenceFixture();
const source = initial.sources[0]!;
const other = { ...source, id: 'B', assetId: 'asset-B', mediaId: 'media-B', duration: 4 };
const trackId = 'screen';
const clipId = 'a1';
let serial = 0;
const ids = () => 'id-' + ++serial;

it('replaces every occurrence, detached sound and hidden fragment in one reversible gesture', () => {
  const detached = planSequenceEdit(
    initial,
    { kind: 'detach', trackId, clipId, lane: 'voiceover' },
    ids
  )!.after;
  const cut = planSequenceEdit(
    detached,
    { kind: 'cut', trackId, range: { start: 3, end: 6 }, mode: 'background' },
    ids
  )!.after;
  const before = planSequenceEdit(
    cut,
    {
      kind: 'insert',
      newTrack: true,
      trackId: 'other',
      source,
      time: 0,
      ripple: false,
    },
    ids
  )!.after;
  const replacement = { ...other, duration: source.duration };
  const { change, after } = planSequenceEdit(
    before,
    { kind: 'replace-source', sourceId: 'A', source: replacement },
    ids
  )!;
  expect(after.sources).toEqual([replacement]);
  const occurrences = after.tracks.map((track) => track.clips[0]!.occurrenceId);
  expect(new Set(occurrences).size).toBe(2);
  for (const track of before.tracks)
    expect(occurrences).not.toContain(track.clips[0]!.occurrenceId);
  expect(after.tracks).toEqual(
    before.tracks.map((track, i) => ({
      ...track,
      clips: track.clips.map((clip) => ({ ...clip, sourceId: 'B', occurrenceId: occurrences[i] })),
    }))
  );
  expect(after.sounds).toEqual(before.sounds.map((sound) => ({ ...sound, sourceId: 'B' })));
  expect(applySequenceChange(after, change, 'undo')).toStrictEqual(before);
  expect(applySequenceChange(before, change, 'redo')).toStrictEqual(after);
});

it('preserves local graphics and restores recording-specific text, events and mutes only on undo', () => {
  const original = sequenceFixture();
  const occurrenceId = 'initial-occurrence';
  const track = original.tracks[0]!;
  const labeled = planSequenceEdit(
    {
      ...original,
      tracks: [{ ...track, clips: [{ ...track.clips[0]!, occurrenceId }] }],
    },
    {
      kind: 'binding',
      trackId,
      clipId,
      before: null,
      after: { kind: 'label', itemId: 'title', time: 'material', position: 'layer' },
    },
    ids
  )!.after;
  const styled = planSequenceEdit(
    labeled,
    {
      kind: 'style',
      trackId,
      replace: false,
      style: { id: 's', start: 2, end: 6, appearance: { background: { enabled: false } } },
    },
    ids
  )!.after;
  const phrase: ReviewTextFragment = {
    id: 'text',
    text: 'Correction',
    originalText: 'Original',
    start: 1,
    end: 2,
    showInVideo: true,
    alignment: 'manual',
    timeDomain: 'source',
    origin: { kind: 'original', occurrenceId, start: 1, end: 2 },
    revision: 1,
    timingRevision: 0,
  };
  const { audio } = createQuickEditAdvancedState();
  audio.original.mutes = [{ kind: 'take', id: 'mute', clipId: 'voice' }];
  audio.voiceover = [
    {
      id: 'voice',
      assetId: 'take',
      timelineStart: 1,
      sourceOffset: 0,
      duration: 1,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      textSnapshot: {
        kind: 'microphone',
        textId: 'text',
        revision: 1,
        timingRevision: 0,
        text: 'Correction',
        start: 1,
        end: 2,
        timeDomain: 'source',
        occurrenceId,
      },
    },
  ];
  const { change, after } = planSequenceEdit(
    styled,
    {
      kind: 'replace-source',
      sourceId: 'A',
      source: { ...other, duration: source.duration },
    },
    ids
  )!;
  const clips = after.tracks[0]!.clips;
  expect(clips[0]!.bindings).toEqual(styled.tracks[0]!.clips[0]!.bindings);
  expect(after.tracks[0]!.styles).toEqual(styled.tracks[0]!.styles);
  expect(needsSequenceEventProjection(after)).toBe(true);
  expect(sequenceEventId(clips[0]!.occurrenceId, 'click')).not.toBe('click');
  expect(projectSpeech(after)(phrase)).toMatchObject({ text: 'Correction', materialTime: [] });
  expect(originalAudioMutesForTrack(audio, clips)).toEqual([]);
  const undo = applySequenceChange(structuredClone(after), structuredClone(change), 'undo');
  expect(undo).toEqual(styled);
  expect(needsSequenceEventProjection(undo)).toBe(false);
  expect(sequenceEventId(undo.tracks[0]!.clips[0]!.occurrenceId, 'click')).toBe('click');
  expect(speechRange(projectSpeech(undo)(phrase))).toEqual({ start: 1, end: 2 });
  expect(originalAudioMutesForTrack(audio, undo.tracks[0]!.clips)).toEqual(audio.original.mutes);
});

it('commits split, insertion and retiming as single reversible gestures with stable identities', () => {
  const inserted = planSequenceEdit(
    initial,
    { kind: 'insert', trackId, source: other, time: 6, ripple: true, newTrack: false },
    ids
  )!;
  const speed = planSequenceEdit(
    inserted.after,
    { kind: 'speed', trackIds: [trackId], range: { start: 4, end: 12 }, rate: 2 },
    ids
  )!;
  const before = applySequenceChange(speed.after, speed.change, 'undo');
  expect(before).toEqual(inserted.after);
  expect(applySequenceChange(before, inserted.change, 'undo')).toEqual(initial);
  expect(applySequenceChange(before, structuredClone(speed.change), 'redo')).toEqual(speed.after);
  expect(
    planSequenceEdit(
      speed.after,
      { kind: 'speed', trackIds: [trackId], range: { start: 4, end: 8 }, rate: 2 },
      ids
    )
  ).toBeNull();
  expect(() => applySequenceChange(speed.after, speed.change, 'redo')).toThrow('before-mismatch');
});

it('carries source A in the removal delta only and undoes after a serialized B-only state', () => {
  const inserted = planSequenceEdit(
    initial,
    { kind: 'insert', trackId, source: other, time: 12, ripple: true, newTrack: false },
    ids
  )!;
  const remove = planSequenceEdit(
    inserted.after,
    { kind: 'remove', trackId, clipId, ripple: true },
    ids
  )!;
  expect(remove.after.sources).toEqual([other]);
  expect(remove.change.sources?.before).toEqual([source]);
  expect(remove.change.sources?.after).toEqual([]);
  const transfer = structuredClone(remove);
  const undo = applySequenceChange(transfer.after, transfer.change, 'undo');
  expect(undo).toEqual(inserted.after);
  expect(applySequenceChange(undo, transfer.change, 'redo')).toEqual(remove.after);
});

it('records only the touched layer and preserves a whole mixed editing session at every cursor', () => {
  const camera = { ...source, id: 'C', mediaId: 'media-C', assetId: 'asset-C' };
  const commands: SequenceCommand[] = [
    { kind: 'insert', trackId: 'camera', newTrack: true, time: 2, source: camera, ripple: false },
    { kind: 'order', trackId, index: 1 },
    {
      kind: 'style',
      trackId,
      replace: false,
      style: { id: 's', start: 2, end: 8, appearance: { background: { enabled: false } } },
    },
    { kind: 'split-style', trackId, styleId: 's', time: 4 },
    {
      kind: 'position',
      trackId,
      value: {
        layout: { kind: 'pair', partnerId: 'camera' },
        split: 'left',
        placement: { x: 0, y: 0, width: 0.5, height: 1 },
      },
    },
    { kind: 'clip-audio', trackId, clipId, patch: { offset: 0.1, volume: 0.7 } },
    {
      kind: 'gain',
      trackId,
      gain: { id: 'g', start: 1, end: 3, volume: 0.25, fadeIn: 0.3, fadeOut: 0.3 },
    },
    { kind: 'detach', trackId, clipId, lane: 'voiceover' },
    { kind: 'cut', trackId, range: { start: 2, end: 5 }, mode: 'ripple' },
    { kind: 'delete-track', trackId: 'camera' },
  ];
  let current = initial;
  const steps = commands.map((command) => {
    const previous = current;
    const { change, after } = planSequenceEdit(current, command, ids)!;
    current = after;
    return { change, after, previous };
  });
  expect(steps[1]!.change.updates).toEqual([]);
  expect(steps[2]!.change.updates[0]?.clips).toBeNull();
  expect(steps[2]!.change.updates.length).toBe(1);
  const saved = structuredClone(steps);
  for (const step of [...saved].reverse()) {
    current = applySequenceChange(current, step.change, 'undo');
    expect(current).toEqual(step.previous);
  }
  expect(current).toEqual(initial);
  for (const step of saved) {
    current = applySequenceChange(current, step.change, 'redo');
    expect(current).toEqual(step.after);
  }
});
