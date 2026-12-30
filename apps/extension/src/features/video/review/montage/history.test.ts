import { SpeedRamp } from '../speed-ramp';
import { expect, it } from 'vitest';
import { readSpeedRamps } from '../speed-ramp-storage';
import { createReviewPrivacy } from '../annotation-effects/shape';
import { createSequenceProjection } from './projection';
import { parseReviewSequence, parseSequenceOperation } from './parser';
import {
  planRecordingGroup,
  planSequenceEdit,
  applySequenceChange,
  differenceOfSequence,
} from './history';
import { createSequenceAudioPlan } from './audio';
import { includedDocument } from './scene-edit';
import { divideClip } from './clips';
import { chapterList, followMarkers } from './structure';
import { clipDuplicate } from './occurrences';
import { sequenceFixture } from './test-support';
import type { SequenceCommand } from './commands';
import { trimQuickEditAudioClip } from '../advanced/audio';
import { createQuickEditAdvancedContent, createQuickEditAdvancedState } from '../advanced/defaults';
import { resolveQuickEditEffectiveState } from '../advanced/effective';
import { createReviewAnnotationTextClip } from '../annotation-effects/text-animation';
import { parseReviewAnnotationEffects } from '../annotation-effects/validation';
import { replayReviewHistory } from '../document';
import { parseReviewDocumentBaseline, parseReviewOperation } from '../validation';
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

it.each([false, true])(
  'duplicates speech once and preserves the original through removal (split %s)',
  (split) => {
    const content = createQuickEditAdvancedState();
    const phrases = [{ start: 2, end: 9, gain: 0.8, clarity: true }];
    const edit = { kind: 'occurrence' as const, id: 'first', denoise: false, phrases };
    content.audio.speechEnhancement = [edit];
    const before = split
      ? { ...initial, tracks: [divideClip(initial.tracks[0]!, clipId, 6, () => 'second')] }
      : initial;
    const selected = before.tracks[0]!.clips.map(({ id }) => id);
    const plan = planSequenceEdit(
      before,
      {
        kind: 'duplicate',
        trackId,
        toTrackId: trackId,
        clipId,
        time: 0,
        ripple: true,
        ...(split ? { group: selected } : {}),
      },
      ids,
      undefined,
      content
    )!;
    const result = clipDuplicate(before, plan.after, content, selected, ids);
    const after = applySequenceChange(before, result.change, 'redo');
    const added = after.tracks[0]!.clips.filter((clip) => !selected.includes(clip.id));
    const copy = added[0]!;
    expect(copy.occurrenceId).not.toBe(edit.id);
    expect(added).toHaveLength(selected.length);
    expect(result.content!.after.audio.speechEnhancement).toEqual([
      edit,
      { ...edit, id: copy.occurrenceId },
    ]);
    expect(result.content!.after.audio.speechEnhancement![1]!.phrases).not.toBe(phrases);
    const removed = planSequenceEdit(
      after,
      {
        kind: 'remove',
        trackId,
        clipId: copy.id,
        ripple: split,
        ...(split ? { group: added.map(({ id }) => id) } : {}),
      },
      ids,
      undefined,
      result.content!.after
    )!;
    expect(removed.content!.after.audio.speechEnhancement).toEqual([edit]);
    expect(applySequenceChange(removed.after, removed.change, 'undo')).toEqual(after);
    expect(applySequenceChange(after, result.change, 'undo')).toEqual(before);
  }
);

it('keeps speech on detached and split takes but drops it on removal or replacement', () => {
  const content = createQuickEditAdvancedState();
  const phrases = [{ start: 2, end: 9, gain: 0.8, clarity: true }];
  content.audio.speechEnhancement = [{ kind: 'occurrence', id: 'first', denoise: false, phrases }];
  const detached = planSequenceEdit(
    initial,
    { kind: 'detach', trackId, clipId, lane: 'voiceover' },
    ids,
    undefined,
    content
  )!;
  const soundId = detached.after.sounds[0]!.id;
  expect(detached.content?.before).toEqual(content);
  expect(detached.content?.after.audio.speechEnhancement).toEqual([
    { kind: 'sound', id: soundId, denoise: false, phrases },
  ]);
  const divided = planSequenceEdit(
    detached.after,
    { kind: 'sound', soundId, edit: { kind: 'split', time: 6 } },
    ids,
    undefined,
    detached.content!.after
  )!;
  const edits = divided.content?.after.audio.speechEnhancement;
  expect(edits?.map(({ id }) => id)).toEqual(divided.after.sounds.map(({ id }) => id));
  expect(edits?.[1]?.phrases).toEqual(phrases);
  const removed = planSequenceEdit(
    divided.after,
    { kind: 'sound', soundId, edit: { kind: 'remove' } },
    ids,
    undefined,
    divided.content!.after
  )!;
  expect(removed.content?.after.audio.speechEnhancement).toEqual([edits![1]]);
  const swapped = planSequenceEdit(
    removed.after,
    { kind: 'replace-source', sourceId: 'A', source: { ...other, duration: source.duration } },
    ids,
    undefined,
    removed.content!.after
  )!;
  expect(swapped.content?.after.audio.speechEnhancement).toBeUndefined();
  expect(content.audio.speechEnhancement[0]!.kind).toBe('occurrence');
});

function sceneRecording() {
  const base = sequenceFixture(10);
  const screen = base.sources[0]!;
  const { after: sequence } = planRecordingGroup(
    {
      ...base,
      sources: [{ ...screen, recording: { id: 'screen', groupId: 'lesson', role: 'display' } }],
    },
    [
      {
        offset: 0,
        source: {
          ...screen,
          id: 'mic',
          mediaId: 'mic-media',
          assetId: 'mic-asset',
          width: 0,
          height: 0,
          mimeType: 'audio/webm',
          recording: { id: 'mic', groupId: 'lesson', role: 'microphone' },
        },
      },
    ],
    () => 'recording'
  );
  const advancedContent = createQuickEditAdvancedContent();
  advancedContent.audio.voiceover = [
    {
      id: 'voice',
      assetId: 'voice-asset',
      binding: 'timeline',
      timeDomain: 'result',
      timelineStart: 0,
      sourceOffset: 2,
      duration: 20,
      tempo: 2,
      volume: 0.6,
      muted: false,
      fadeIn: 1,
      fadeOut: 1,
    },
  ];
  return { sequence, advancedContent, annotations: [], edits: [], canvasComments: [] };
}

const sceneWindow = { start: 3, end: 5, at: 0, music: false, graphics: true };

it('extends a group over split scene ranges and drops its last link on scene deletion', () => {
  const content = createQuickEditAdvancedContent();
  const first = createReviewAnnotationTextClip('first', 'First', 1, 8, 0);
  const second = createReviewAnnotationTextClip('second', 'Second', 3, 5, 1);
  first.binding = second.binding = 'timeline';
  const group = {
    id: 'group',
    name: 'Pair',
    members: [first.id, second.id],
    x: 0.5,
    y: 0.5,
    width: 0.4,
    height: 0.3,
    rotation: 15,
    scale: 1,
  };
  content.annotationEffects = {
    enabled: true,
    instances: [],
    textClips: [first, second],
    graphicGroups: [group],
  };
  const result = planSequenceEdit(
    initial,
    { kind: 'structure', operation: { ...sceneWindow, mode: 'delete' } },
    ids,
    undefined,
    content
  )!;
  const lane = result.content!.after.annotationEffects!;
  expect(lane.textClips).toHaveLength(2);
  expect(lane.graphicGroups).toEqual([{ ...group, members: [first.id, lane.textClips![1]!.id] }]);
  expect(parseReviewAnnotationEffects(lane)).toEqual(lane);
  const next = planSequenceEdit(
    result.after,
    { kind: 'structure', operation: { ...sceneWindow, mode: 'delete', start: 3, end: 6 } },
    ids,
    undefined,
    result.content!.after
  )!;
  expect(next.content!.after.annotationEffects).not.toHaveProperty('graphicGroups');
  expect(next.content!.after.annotationEffects?.textClips?.[0]?.id).toBe(first.id);
  expect(content.annotationEffects.graphicGroups).toEqual([group]);
});
const tail = { start: 7, end: 9, gain: 0.8, clarity: true };

it.each([
  { mode: 'duplicate', start: 6, end: 7, at: 0 },
  { mode: 'move', start: 0, end: 5, at: 9 },
  { mode: 'duplicate', start: 0, end: 5, at: 0 },
] as const)('restores speech hidden by a trim after $mode at $start', (operation) => {
  const { sequence, advancedContent } = sceneRecording();
  const { audio } = advancedContent;
  const voice = { ...audio.voiceover[0]!, sourceOffset: 0, duration: 5, tempo: 1 };
  const mic = sequence.sounds[0]!;
  const phrases = [{ ...tail, start: 0.2, end: 0.8 }];
  audio.speechEnhancement = [
    { kind: 'voiceover', id: voice.id, denoise: false, phrases },
    { kind: 'sound', id: mic.id, denoise: false, phrases },
  ];
  audio.voiceover = [trimQuickEditAudioClip(voice, 'start', 1, 10)];
  sequence.sounds = [{ ...mic, start: 1, sourceStart: 1, sourceEnd: 5 }];
  const plan = planSequenceEdit(
    sequence,
    { kind: 'structure', operation: { ...sceneWindow, ...operation } },
    ids,
    undefined,
    advancedContent
  )!;
  const result = plan.content?.after.audio ?? audio;
  expect(result.speechEnhancement).toEqual(audio.speechEnhancement);
  const trimmed = result.voiceover[0]!;
  const origin = operation.mode === 'move' ? 4 : 0;
  expect(trimmed.timelineStart).toBe(origin + 1);
  const restored = trimQuickEditAudioClip(trimmed, 'start', origin, 10);
  const state = createQuickEditAdvancedState();
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  state.audio = { ...result, voiceover: [restored] };
  const mix = resolveQuickEditEffectiveState(state, undefined, plan.after);
  expect(mix.voiceover[0]?.audioProcessing).toMatchObject({ speechLevels: phrases });
});

it('exports the corrected microphone tail and both sides of a phrase across an excluded scene', () => {
  const input = sceneRecording();
  input.sequence.structure = {
    scenes: [{ id: 'skip', title: 'Skip', start: 3, end: 5, chapter: false, excluded: true }],
    markers: [],
  };
  const crossing = { ...tail, end: 13 };
  input.advancedContent.audio.speechEnhancement = [
    { kind: 'sound', id: 'recording', denoise: false, phrases: [tail] },
    { kind: 'voiceover', id: 'voice', denoise: false, phrases: [crossing] },
  ];
  const before = structuredClone(input);
  const { sequence, advancedContent } = includedDocument(input);
  const state = { ...createQuickEditAdvancedState(), ...advancedContent };
  state.ui.mode = 'advanced';
  state.ui.tracks.audio = true;
  const mix = resolveQuickEditEffectiveState(state, undefined, sequence);
  const entries = createSequenceAudioPlan(sequence!, mix.sequenceMix)
    .entries()
    .filter((entry) => entry.lane === 'voiceover');
  expect(entries[0]?.audioProcessing).toBeUndefined();
  expect(entries[1]).toMatchObject({
    timelineStart: 3,
    sourceOffset: 5,
    audioProcessing: { speechLevels: [tail] },
  });
  expect(mix.voiceover).toMatchObject([
    { sourceOffset: 2, volume: 0.6, fadeIn: 1, audioProcessing: { speechLevels: [crossing] } },
    { sourceOffset: 12, fadeOut: 1, audioProcessing: { speechLevels: [crossing] } },
  ]);
  expect(advancedContent.audio.speechEnhancement?.filter((item) => item.kind === 'sound')).toEqual([
    { kind: 'sound', id: sequence!.sounds[1]!.id, denoise: false, phrases: [tail] },
  ]);
  expect(input).toEqual(before);
});

it('replays a duplicate scene with separate original, microphone and voiceover corrections', () => {
  const input = sceneRecording();
  const inside = { ...tail, start: 3, end: 5 };
  const voice = { ...tail, start: 9, end: 11 };
  input.advancedContent.audio.speechEnhancement = [
    { kind: 'occurrence', id: 'first', denoise: false, phrases: [inside, tail] },
    { kind: 'sound', id: 'recording', denoise: true, phrases: [inside] },
    { kind: 'voiceover', id: 'voice', denoise: false, phrases: [voice] },
  ];
  const before = structuredClone(input);
  const plan = planSequenceEdit(
    input.sequence,
    { kind: 'structure', operation: { ...sceneWindow, mode: 'duplicate' } },
    ids,
    undefined,
    input.advancedContent
  )!;
  const operation = parseReviewOperation(
    {
      id: 'copy',
      at: 1,
      target: 'sequence',
      action: 'structure',
      change: plan.change,
      content: plan.content,
    },
    10
  )!;
  const screen = input.sequence.sources[0]!;
  const { sequence, advancedContent } = replayReviewHistory([operation], 1, screen, input);
  const { speechEnhancement: edits, voiceover } = advancedContent.audio;
  const copy = sequence!.tracks[0]!.clips.find((clip) => clip.start === 5)!;
  expect(copy.occurrenceId).not.toBe('first');
  expect(edits?.filter((item) => item.kind === 'occurrence')).toEqual([
    { kind: 'occurrence', id: 'first', denoise: false, phrases: [inside, tail] },
    { kind: 'occurrence', id: copy.occurrenceId, denoise: false, phrases: [inside] },
  ]);
  expect(edits?.filter((item) => item.kind === 'sound')).toEqual(
    sequence!.sounds.map(({ id, sourceStart }) => ({
      kind: 'sound',
      id,
      denoise: true,
      phrases: sourceStart === 3 ? [inside] : [],
    }))
  );
  expect(edits?.filter((item) => item.kind === 'voiceover')).toEqual([
    { kind: 'voiceover', id: 'voice', denoise: false, phrases: [voice] },
    { kind: 'voiceover', id: voiceover[1]!.id, denoise: false, phrases: [voice] },
  ]);
  expect(voiceover[1]).toMatchObject({ timelineStart: 5, sourceOffset: 8, duration: 4 });
  expect(replayReviewHistory([operation], 0, screen, input)).toEqual(before);
});

it('moves speech on its file clock through a hold and clears only deleted placements', () => {
  const { sequence, advancedContent } = sceneRecording();
  const sound = sequence.sounds[0]!;
  const hold = {
    id: 'pause',
    at: 2,
    frameTime: 2,
    frameDuration: 0.04,
    duration: 1,
    shiftAudio: false,
    shiftCamera: true,
  };
  sequence.sounds = [{ ...sound, offset: 0.25, holds: [hold] }];
  const phrase = { ...tail, start: 4.5, end: 4.75 };
  const original = { kind: 'occurrence' as const, id: 'first', denoise: false, phrases: [tail] };
  advancedContent.audio.speechEnhancement = [
    original,
    { kind: 'sound', id: sound.id, denoise: false, phrases: [phrase] },
  ];
  const moved = planSequenceEdit(
    sequence,
    { kind: 'structure', operation: { ...sceneWindow, mode: 'move' } },
    ids,
    undefined,
    advancedContent
  )!;
  expect(moved.content!.after.audio.speechEnhancement).toEqual([
    original,
    { kind: 'sound', id: moved.after.sounds[0]!.id, denoise: false, phrases: [phrase] },
  ]);
  const removed = planSequenceEdit(
    moved.after,
    { kind: 'structure', operation: { ...sceneWindow, mode: 'delete', start: 0, end: 2 } },
    ids,
    undefined,
    moved.content!.after
  )!;
  expect(removed.content!.after.audio.speechEnhancement).toEqual([original]);
});

it('keeps ducking, manual fades, timed words and markers aligned to each repeated take', () => {
  const { sequence, advancedContent } = sceneRecording();
  const track = sequence.tracks[0]!;
  const mic = sequence.sounds[0]!;
  const range = { id: 'lower', kind: 'range' as const, start: 1, end: 2, volume: 0.6 };
  const gain = { id: 'gain', start: 1, end: 9, volume: 0.5, fadeIn: 1, fadeOut: 1 };
  track.audio.mutes = [range, { kind: 'take', id: 'duck', clipId: mic.id }];
  track.gains = [{ ...gain, phaseIn: 1, phaseOut: 1 }];
  mic.gains = [{ ...gain, id: 'mic-gain' }];
  sequence.structure = {
    scenes: [],
    markers: [
      { id: 'word', clipId: 'a1', time: 4, title: 'Word', color: 'blue', chapter: false },
      { id: 'tail', time: 8, title: 'Tail', color: 'gold', chapter: true },
    ],
  };
  const text = {
    id: 'spoken',
    text: 'Example',
    originalText: 'Example',
    start: 3,
    end: 5,
    showInVideo: true,
    alignment: 'manual' as const,
    timeDomain: 'result' as const,
    revision: 1,
    timingRevision: 0,
    words: [{ start: 3.2, end: 4, text: 'Example' }],
  };
  advancedContent.text = { version: 1, fragments: [text] };
  const { audio } = advancedContent;
  const intro = {
    id: 'intro',
    assetId: 'voice-intro',
    duration: 1,
    volume: 1,
    sourceOffset: 7,
    timelineStart: 0,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  };
  audio.voiceover = [intro];
  audio.music = [
    {
      ...intro,
      id: 'music',
      assetId: 'music',
      timelineStart: 3,
      sourceAnchor: [{ start: 3, end: 4, offset: 0, duration: 1 }],
    },
  ];
  audio.speechEnhancement = [
    { kind: 'voiceover', id: intro.id, denoise: false, phrases: [tail] },
    { kind: 'occurrence', id: 'first', denoise: false, phrases: [tail] },
    { kind: 'original', id: 'original', denoise: false, phrases: [tail] },
  ];
  const plan = planSequenceEdit(
    sequence,
    { kind: 'structure', operation: { ...sceneWindow, mode: 'duplicate', music: true } },
    ids,
    undefined,
    advancedContent
  )!;
  const result = plan.after.tracks[0]!;
  const mutes = result.audio.mutes!;
  expect(mutes[0]).toEqual(range);
  expect(mutes.flatMap((m) => (m.kind === 'take' ? [m.clipId] : []))).toEqual(
    plan.after.sounds.map((s) => s.id)
  );
  expect(new Set(mutes.map((m) => m.id)).size).toBe(mutes.length);
  expect(result.gains).toMatchObject([
    { start: 1, end: 5, phaseOut: 5 },
    { start: 5, end: 7, phaseIn: 3, phaseOut: 5 },
    { start: 7, end: 11, phaseIn: 5 },
  ]);
  expect(plan.after.sounds.find((s) => s.start === 5)?.gains).toMatchObject([
    { start: 5, end: 7, phaseIn: 2, phaseOut: 4, volume: 0.5 },
  ]);
  expect(plan.after.structure?.markers).toMatchObject([
    { time: 4, title: 'Word' },
    { time: 6, title: 'Word', clipId: result.clips.find((c) => c.start === 5)!.id },
    { time: 10, title: 'Tail' },
  ]);
  const next = plan.content!.after;
  expect(next.text!.fragments[1]).toMatchObject({
    start: 5,
    end: 7,
    words: [{ start: 5.2, end: 6, text: 'Example' }],
  });
  expect(next.audio.voiceover).toEqual([intro]);
  expect(next.audio.speechEnhancement).toEqual(audio.speechEnhancement);
  expect(next.audio.music[1]).toMatchObject({ timelineStart: 5, binding: 'timeline' });
});

it('keeps speech on attached material only when copying a scene after a split and an audio hold', () => {
  const { sequence, advancedContent } = sceneRecording();
  const track = divideClip(sequence.tracks[0]!, 'a1', 3, ids);
  const second = track.clips[1]!;
  sequence.tracks = [
    { ...track, clips: [track.clips[0]!, { ...second, audio: { detached: true } }] },
  ];
  const mic = sequence.sounds[0]!;
  mic.holds = [
    {
      id: 'hold',
      at: 2,
      frameTime: 2,
      frameDuration: 0.04,
      duration: 1,
      shiftAudio: true,
      shiftCamera: true,
    },
  ];
  const original = { kind: 'occurrence' as const, id: 'first', denoise: false, phrases: [tail] };
  const firstWord = { ...tail, start: 2.2, end: 2.5 };
  advancedContent.audio.speechEnhancement = [
    original,
    { kind: 'sound', id: mic.id, denoise: false, phrases: [firstWord] },
  ];
  const plan = planSequenceEdit(
    sequence,
    { kind: 'structure', operation: { ...sceneWindow, mode: 'duplicate' } },
    ids,
    undefined,
    advancedContent
  )!;
  const edits = plan.content!.after.audio.speechEnhancement!;
  expect(edits.filter((e) => e.kind === 'occurrence')).toEqual([original]);
  expect(edits.filter((e) => e.kind === 'sound')).toEqual(
    plan.after.sounds
      .filter((s) => s.sourceStart === 2)
      .map((s) => ({
        kind: 'sound',
        id: s.id,
        denoise: false,
        phrases: [firstWord],
      }))
  );
  expect(plan.after.sounds.filter((s) => s.sourceStart === 2)).toHaveLength(2);
});

it('refuses a scene copy beyond the speech budget without changing the saved take', () => {
  const input = sceneRecording();
  const phrases = Array.from({ length: 8192 }, (_, index) => ({
    ...tail,
    start: index / 1024,
    end: (index + 1) / 1024,
  }));
  input.advancedContent.audio.speechEnhancement = [
    { kind: 'sound', id: 'recording', denoise: false, phrases },
  ];
  const before = structuredClone(input);
  expect(() =>
    planSequenceEdit(
      input.sequence,
      { kind: 'structure', operation: { ...sceneWindow, mode: 'duplicate' } },
      ids,
      undefined,
      input.advancedContent
    )
  ).toThrow('invalid-speech-enhancement');
  expect(input).toEqual(before);
});

it('replays both sides of a fitted ramp and rejects a stale request with identical motion', () => {
  const row = initial.tracks[0]!;
  const input = {
    version: 1,
    mode: 'duration',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 0.8,
    inSeconds: 0.2,
    outSeconds: 0.4,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 0.8,
  } as const;
  const snapshot = (outSeconds: number) => {
    const ramp = { ...input, requested: { inSeconds: 0.4, outSeconds } };
    const clip = { ...row.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 15.4, ramp };
    return { ...initial, tracks: [{ ...row, clips: [clip] }] };
  };
  const before = snapshot(0.8);
  const after = snapshot(0.9);
  const change = differenceOfSequence(before, after);
  const op = { id: 'requests', at: 1, target: 'sequence', action: 'speed', change };
  expect(parseSequenceOperation(op)).toBeNull();
  const saved = parseSequenceOperation(JSON.parse(JSON.stringify(op)), readSpeedRamps)!;
  expect(saved).toEqual(op);
  expect(applySequenceChange(before, saved.change, 'redo')).toEqual(after);
  expect(applySequenceChange(after, saved.change, 'undo')).toEqual(before);
  expect(() => applySequenceChange(snapshot(1), saved.change, 'redo')).toThrow('before-mismatch');
  const damaged = snapshot(0.1);
  expect(
    parseSequenceOperation(
      {
        ...op,
        change: differenceOfSequence(damaged, after),
      },
      readSpeedRamps
    )
  ).toBeNull();
  expect(() =>
    applySequenceChange(before, differenceOfSequence(before, damaged), 'redo')
  ).toThrow();
  expect(before).toEqual(snapshot(0.8));
});

function storedPrivacyBinding() {
  const row = initial.tracks[0]!;
  const shape = createReviewPrivacy(2, 2.4, 0, 'cover');
  const advancedContent = {
    ...createQuickEditAdvancedContent(),
    annotationEffects: { enabled: true, instances: [], shapeClips: [shape] },
  };
  const ramp = {
    version: 1,
    mode: 'speed',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 0.4,
  } as const;
  const saved = (windowEnd: number) => {
    const anchor = [{ start: 2, end: 3, offset: 0, rate: 4, ramp: { ...ramp, windowEnd } }];
    const binding = {
      id: 'mask',
      kind: 'shape',
      itemId: shape.id,
      anchor,
      time: 'material',
      position: 'layer',
    } as const;
    const clip = { ...row.clips[0]!, bindings: [binding] };
    const sequence = { ...initial, tracks: [{ ...row, clips: [clip] }] };
    return { annotations: [], edits: [], canvasComments: [], sequence, advancedContent };
  };
  return { saved, row, shape, advancedContent };
}

it('preserves the privacy binding clock in Sequence after removing the clip ramp', () => {
  const { saved, row, advancedContent } = storedPrivacyBinding();
  const raw = saved(0.4);
  expect(parseReviewSequence(raw.sequence)).toBeNull();
  expect(parseReviewDocumentBaseline(saved(0.25), 12, readSpeedRamps)).toBeNull();
  const clipped = { ...raw.sequence.tracks[0]!.clips[0]!, sourceEnd: 9 };
  const outside = {
    ...raw.sequence,
    sources: [{ ...source, duration: 9 }],
    tracks: [{ ...row, clips: [clipped] }],
  };
  expect(parseReviewSequence(outside, readSpeedRamps)).toBeNull();
  expect(() =>
    applySequenceChange(initial, differenceOfSequence(initial, saved(0.25).sequence), 'redo')
  ).toThrow('invalid-binding');
  const baseline = parseReviewDocumentBaseline(structuredClone(raw), 12, readSpeedRamps)!;
  expect(baseline).toEqual(raw);
  const projection = createSequenceProjection(baseline.sequence!, baseline.advancedContent);
  expect(projection.frameAt(2.3125).layers[0]?.bindings[0]?.elapsed).toBeCloseTo(0.2, 12);
  expect(projection.frameAt(3).layers[0]?.bindings).toEqual([]);
  const op = {
    id: 'recover',
    at: 1,
    target: 'sequence',
    action: 'target',
    change: differenceOfSequence(initial, raw.sequence),
    content: { before: createQuickEditAdvancedContent(), after: advancedContent },
  };
  expect(parseReviewOperation(op, 12)).toBeNull();
  const accepted = parseReviewOperation(op, 12, 'retained', readSpeedRamps)!;
  expect(accepted).toEqual(op);
  const input = { ...raw, advancedContent: op.content.before, sequence: initial };
  expect(replayReviewHistory([accepted], 1, source, input)).toEqual(raw);
});

it('rejects a ramp on a captioned still even when its motion window is empty', () => {
  const inserted = planSequenceEdit(
    initial,
    {
      kind: 'insert',
      trackId: 'image',
      newTrack: true,
      source: { ...other, hasAudio: false },
      time: 0,
      ripple: false,
      still: true,
    },
    ids
  )!.after;
  const row = inserted.tracks.at(-1)!;
  const picture = row.clips[0]!;
  const caption = { kind: 'caption', itemId: 'title', at: 1 } as const;
  const still = { ...picture, followers: [caption] };
  const snapshot = (clip: typeof picture) => ({
    ...inserted,
    tracks: [initial.tracks[0]!, { ...row, clips: [clip] }],
  });
  const saved = snapshot(still);
  const change = differenceOfSequence(initial, saved);
  expect(parseReviewSequence(saved)).toEqual(saved);
  expect(applySequenceChange(initial, change, 'redo')).toEqual(saved);
  expect(applySequenceChange(saved, change, 'undo')).toEqual(initial);

  // The same 1× parent and zero-width window are valid on a held video frame.
  const ramp = {
    version: 1,
    mode: 'duration',
    sourceStart: 0,
    sourceEnd: other.duration,
    seconds: other.duration,
    inSeconds: 0.5,
    outSeconds: 0.5,
    curve: 'smooth',
    windowStart: 0,
    windowEnd: 0,
  } as const;
  const { still: _, ...held } = still;
  const video = snapshot({ ...held, ramp });
  expect(parseReviewSequence(video, readSpeedRamps)).toEqual(video);
  const bad = snapshot({ ...still, ramp });
  expect(parseReviewSequence(bad, readSpeedRamps)).toBeNull();
  expect(() => applySequenceChange(saved, differenceOfSequence(saved, bad), 'redo')).toThrow(
    'invalid-still'
  );
  expect(applySequenceChange(saved, change, 'undo')).toEqual(initial);
});

it('checks the clip source when a privacy binding inherits the shape clock', () => {
  const { saved, row, shape, advancedContent } = storedPrivacyBinding();
  const raw = saved(0.4);
  const { anchor: visualAnchor, ...link } = raw.sequence.tracks[0]!.clips[0]!.bindings[0]!;
  const content = {
    ...advancedContent,
    annotationEffects: {
      ...advancedContent.annotationEffects,
      shapeClips: [{ ...shape, visualAnchor }],
    },
  };
  // Only 4 seconds of B are visible. A's 12 seconds cannot vouch for the parent on B.
  const clip = { ...row.clips[0]!, sourceId: other.id, sourceEnd: 4, bindings: [link] };
  const snapshot = (duration: number) => ({
    ...raw,
    advancedContent: content,
    sequence: {
      ...initial,
      sources: [source, { ...other, duration }],
      tracks: [{ ...row, clips: [clip] }],
    },
  });
  const input = { ...raw, advancedContent: createQuickEditAdvancedContent(), sequence: initial };
  const before = structuredClone(input);
  const replay = (duration: number) => {
    const operation = parseReviewOperation(
      {
        id: 'reattach',
        at: 1,
        target: 'sequence',
        action: 'target',
        change: differenceOfSequence(initial, snapshot(duration).sequence),
        content: { before: input.advancedContent, after: content },
      },
      12,
      'retained',
      readSpeedRamps
    );
    expect(operation).not.toBeNull();
    return replayReviewHistory([operation!], 1, source, input);
  };
  expect.soft(parseReviewDocumentBaseline(snapshot(9), 12, readSpeedRamps)).toBeNull();
  expect(() => replay(9)).toThrow(expect.objectContaining({ reason: 'identity-invalid' }));
  expect(input).toEqual(before);
  const valid = snapshot(10);
  expect(parseReviewDocumentBaseline(valid, 12, readSpeedRamps)).toEqual(valid);
  expect(replay(10)).toEqual(valid);
  const projection = createSequenceProjection(valid.sequence, content);
  expect(projection.frameAt(2.3125).layers[0]?.bindings[0]?.elapsed).toBeCloseTo(0.2, 12);
});

it('moves markers and linked audio once through a ramp and restores them on undo', () => {
  const basis = sequenceFixture();
  const content = createQuickEditAdvancedContent();
  const music = {
    id: 'linked',
    assetId: 'asset',
    binding: 'timeline',
    timeDomain: 'result',
    timelineStart: 2.3125,
    sourceOffset: 0,
    duration: 1,
    volume: 1,
    muted: false,
    fadeIn: 0,
    fadeOut: 0,
  } as const;
  content.audio.music = [music, { ...music, id: 'free', timelineStart: 3.3 }];
  basis.tracks[0]!.clips[0]!.followers = [
    { kind: 'music', itemId: music.id, at: music.timelineStart },
  ];
  basis.structure = {
    scenes: [],
    markers: [
      { id: 'on-entry', clipId, time: 2.3125, title: 'Entry', color: 'blue', chapter: false },
      { id: 'fixed', time: 3.3, title: 'Fixed', color: 'gold', chapter: false },
      { id: 'click', clipId, time: 10.2, title: 'Click', color: 'blue', chapter: true },
    ],
  };
  const shape = {
    sourceStart: 2,
    sourceEnd: 10,
    curve: 'smooth',
    inSeconds: 0.4,
    outSeconds: 0.8,
  } as const;
  const command = {
    kind: 'speed',
    trackIds: [trackId],
    range: { start: 2, end: 10 },
    rate: 4,
    ramp: SpeedRamp.create(shape, { mode: 'speed', rate: 4 }).store(),
    spacing: 'ripple',
  } as const;
  expect(() => planSequenceEdit(basis, command, ids, undefined, content)).toThrow(
    'unsupported-speed-ramp'
  );
  const apply = (locked: boolean) =>
    planSequenceEdit(basis, command, ids, undefined, content, { music: locked }, readSpeedRamps)!;
  expect(() => apply(true)).toThrow('track-locked');
  const plan = apply(false);
  const markers = plan.after.structure!.markers;
  expect(markers[0]?.time).toBeCloseTo(2.2, 12);
  expect(markers[0]).toMatchObject({ clipId: plan.after.tracks[0]!.clips[1]!.id });
  expect(markers[1]).toEqual(basis.structure.markers[1]);
  expect(markers[2]?.time).toBeCloseTo(4.65, 12);
  expect(plan.content!.after.audio.music[0]?.timelineStart).toBeCloseTo(2.2, 12);
  expect(plan.content!.after.audio.music[1]).toEqual(content.audio.music[1]);
  const input = JSON.parse(
    JSON.stringify({
      id: 'curve',
      at: 1,
      target: 'sequence',
      action: 'speed',
      change: plan.change,
      content: plan.content,
    })
  );
  expect(parseSequenceOperation(input)).toBeNull();
  const operation = parseSequenceOperation(input, readSpeedRamps)!;
  expect(operation.content?.before).toEqual(content);
  expect(operation.content?.after).toEqual(plan.content!.after);
  const undone = applySequenceChange(plan.after, operation.change, 'undo');
  expect(undone).toEqual(basis);
  expect(applySequenceChange(undone, operation.change, 'redo')).toEqual(plan.after);
});

it('retains the fractional hold offset across a split ramp and lists chapters after a skipped scene', () => {
  const ramp = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, curve: 'smooth', inSeconds: 0.4, outSeconds: 0.8 },
    { mode: 'speed', rate: 4 }
  ).store();
  const hold = {
    id: 'pause',
    at: 3,
    duration: 2,
    frameTime: 2.99,
    frameDuration: 0.04,
    shiftAudio: false,
    shiftCamera: false,
  };
  const base = initial.tracks[0]!;
  const held = { ...base.clips[0]!, sourceStart: 2, sourceEnd: 10, rate: 4, ramp, holds: [hold] };
  const track = { ...base, clips: [held] };
  const marker = {
    clipId,
    id: 'point',
    title: 'Key',
    color: 'blue' as const,
    time: 1.75,
    chapter: true,
  };
  const before = { ...initial, tracks: [track], structure: { scenes: [], markers: [marker] } };
  const split = divideClip(track, clipId, 1.4, ids);
  const tail = { ...split.clips[1]!, start: 2.4 };
  const next = { ...split, clips: [split.clips[0]!, tail] };
  const after = followMarkers(before, { ...before, tracks: [next] });
  const point = after.structure!.markers[0]!;
  expect(point).toMatchObject({ clipId: tail.id });
  expect(point.time).toBeCloseTo(2.75, 12);
  expect(followMarkers(after, before).structure?.markers[0]?.time).toBeCloseTo(marker.time, 12);
  const chapters = {
    scenes: [
      { id: 'gap', start: 1.4, end: 2.4, title: 'Gap', excluded: true, chapter: true },
      { id: 'input', start: 2.4, end: 5.45, title: 'Input', excluded: false, chapter: true },
    ],
    markers: [point, { ...marker, id: 'hidden' }, { ...marker, id: 'end', time: 5.45 }],
  };
  expect(chapterList(chapters, 'all', 5.45)).toEqual([{ time: 1, title: 'Input · Key' }]);
  expect(chapterList(chapters, 'markers', 5.45, 2)).toEqual([{ time: 3, title: 'Key' }]);
  expect(chapterList(chapters, 'scenes', 5.45)).toEqual([{ time: 1, title: 'Input' }]);
});
