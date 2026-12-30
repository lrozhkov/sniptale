import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { expect, it } from 'vitest';
import { createSourceImageFilter } from '../../../image-filters/contract';
import { createAudioEffectInstance } from '../../audio/effects/catalog';
import type { SequenceCommand } from './commands';
import { SpeedRamp } from '../speed-ramp';
import {
  anchorReviewVisual,
  parseReviewVisualAnchor,
  resolveReviewVisualAnchorTime,
  type ReviewVisualPlacement,
} from '../visual-anchor';
import { readSpeedRamps } from '../speed-ramp-storage';
import { spanDuration, spanSegments } from './clock';
import { applySequenceChange, planSequenceEdit, differenceOfSequence } from './history';
import type { ReviewSequence, SequenceStyle } from './model';
import {
  isSequencePosition,
  parseReviewSequence,
  parseSequenceChange,
  parseSequenceOperation,
} from './parser';
import { sequenceFixture } from './test-support';

function roundTrip(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}

const initial = sequenceFixture();
const source = initial.sources[0]!;
const track = initial.tracks[0]!;
const first = track.clips[0]!;
const trackId = track.id;
const clipId = first.id;
let serial = 0;
const ids = () => '00000000-0000-4000-8000-' + String(++serial).padStart(12, '0');

it('persists the exact stretch ratio through detachment, undo and replay', () => {
  const stretch = planSequenceEdit(
    initial,
    {
      kind: 'speed',
      trackIds: [trackId],
      range: { start: 0, end: 12 },
      rate: 12 / 7,
    },
    ids
  )!;
  const parsed = parseReviewSequence(roundTrip(stretch.after))!;
  expect(parsed.tracks[0]!.clips[0]!.rate).toBe(12 / 7);
  const sound = planSequenceEdit(parsed, { kind: 'detach', trackId, clipId, lane: 'music' }, ids)!;
  expect(parseReviewSequence(roundTrip(sound.after))?.sounds[0]?.rate).toBe(12 / 7);
  const delta = parseSequenceChange(roundTrip(stretch.change))!;
  expect(applySequenceChange(parsed, delta, 'undo')).toEqual(initial);
  expect(applySequenceChange(initial, delta, 'redo')).toEqual(parsed);
});

it('round trips cleared time and consumes only the part filled by new video', () => {
  const remove = planSequenceEdit(
    initial,
    {
      kind: 'cut',
      trackId,
      mode: 'background',
      range: { start: 4, end: 12 },
      discard: true,
    },
    ids
  )!;
  const cleared = parseReviewSequence(roundTrip(remove.after))!;
  expect(cleared.tracks[0]?.gaps).toEqual([{ start: 4, end: 12 }]);
  expect(cleared.tracks[0]?.clips).toHaveLength(1);
  const delta = parseSequenceChange(roundTrip(remove.change))!;
  expect(applySequenceChange(cleared, delta, 'undo')).toEqual(initial);
  expect(applySequenceChange(initial, delta, 'redo')).toEqual(cleared);
  const video = { ...source, id: 'B', mediaId: 'other', assetId: 'asset-B', duration: 4 };
  const middle = planSequenceEdit(
    cleared,
    {
      kind: 'insert',
      trackId,
      time: 6,
      ripple: false,
      newTrack: false,
      source: video,
    },
    ids
  )!.after;
  expect(middle.tracks[0]?.gaps).toEqual([
    { start: 4, end: 6 },
    { start: 10, end: 12 },
  ]);
  expect(parseReviewSequence(roundTrip(middle))).toEqual(middle);
  const close = planSequenceEdit(
    middle,
    {
      kind: 'cut',
      trackId,
      range: { start: 6, end: 10 },
      mode: 'ripple',
      discard: true,
    },
    ids
  )!.after;
  expect(close.tracks[0]?.gaps).toEqual([
    { start: 4, end: 6 },
    { start: 6, end: 8 },
  ]);
  const filled = planSequenceEdit(
    close,
    {
      kind: 'insert',
      trackId,
      time: 4,
      ripple: false,
      newTrack: false,
      source: video,
    },
    ids
  )!.after;
  expect(filled.tracks[0]).not.toHaveProperty('gaps');
  expect(parseReviewSequence(roundTrip(filled))).toEqual(filled);
  for (const gaps of [
    [],
    [{ start: -1, end: 1 }],
    [{ start: 4, end: 4 }],
    [
      { start: 4, end: 7 },
      { start: 6, end: 9 },
    ],
  ]) {
    expect(
      parseReviewSequence({ ...cleared, tracks: [{ ...cleared.tracks[0], gaps }] })
    ).toBeNull();
  }
});

it('round trips the replacement action with separate immutable original descriptors', () => {
  const replacement = { ...source, id: 'new', mediaId: 'recording:new', assetId: 'new-asset' };
  const { change } = planSequenceEdit(
    initial,
    { kind: 'replace-source', sourceId: source.id, source: replacement },
    ids
  )!;
  const operation = { id: ids(), target: 'sequence', at: 10, action: 'replace-source', change };
  expect(parseSequenceOperation(roundTrip(operation))).toEqual(operation);
});
const style: SequenceStyle = {
  id: 'style',
  start: 1,
  end: 9,
  enter: { type: 'dissolve', duration: 1 },
  exit: { type: 'fade-black', duration: 1, color: '#000000' },
  appearance: {
    background: {
      enabled: true,
      type: 'solid',
      color: '#334455',
      layout: { padding: 8, cornerRadius: 2 },
    },
    windowHeader: null,
    sourceFilters: { version: 1, filters: [createSourceImageFilter('blur', 'soften')] },
  },
};
const gain = { id: 'g', start: 1, end: 8, volume: 0.1, fadeIn: 1, fadeOut: 1 };
const hold = {
  id: 'f',
  at: 4,
  duration: 2,
  frameTime: 3.99,
  frameDuration: 0.04,
  shiftAudio: false,
  shiftCamera: true,
};
const held = planSequenceEdit(initial, { kind: 'hold', trackId, clipId, hold }, ids)!.after;
const project: ReviewSequence = {
  ...held,
  tracks: [
    {
      ...held.tracks[0]!,
      appearance: {
        background: { enabled: false, rememberedImage: { assetId: 'image', imageFit: 'cover' } },
        windowHeader: { ...DEFAULT_WINDOW_HEADER, scaleMode: 'original' },
      },
      decoration: {
        mirrored: false,
        appearance: { zoom: 2, panX: -0.5, panY: 1, shape: 'soft', roundness: 25 },
        shadow: { intensity: 30, color: '#FFFFFF' },
        shadowDirection: { mode: 'angle', angle: 90 },
      },
      audio: {
        ...track.audio,
        ranges: [{ id: 'range', start: 0, end: 1, volume: 0.5 }],
        mutes: [{ kind: 'range', id: 'mute', start: 4, end: 5, volume: 0 }],
        audioProcessing: {
          version: 1,
          bypassed: false,
          effects: [createAudioEffectInstance('eq', ids())],
        },
      },
      hidden: [{ start: 2, end: 4 }],
      positions: [
        { ...track.position, id: 'key', time: 4, transition: { type: 'shrink', duration: 0.5 } },
      ],
      styles: [style],
      gains: [gain],
    },
  ],
};
const cut = planSequenceEdit(
  project,
  { kind: 'cut', trackId, range: { start: 3, end: 7 }, mode: 'ripple' },
  ids
)!;

it('rejects conflicting link versions, malformed hold origins and extra fields in both history directions', () => {
  const link = { kind: 'press', itemId: 'mouse', time: 'material', position: 'layer' } as const;
  const plan = planSequenceEdit(
    held,
    {
      kind: 'binding',
      trackId,
      clipId,
      before: null,
      after: link,
    },
    ids
  )!;
  const split = planSequenceEdit(plan.after, { kind: 'split', trackId, clipId, time: 5 }, ids)!;
  const [left, right] = split.after.tracks[0]!.clips;
  const binding = right!.bindings![0]!;
  const piece = right!.holds[0]!;
  const corrupt = (fields: object) => ({
    ...held,
    tracks: [{ ...track, clips: [left, { ...right, ...fields }] }],
  });
  expect(parseReviewSequence(roundTrip(split.after))).toEqual(split.after);
  expect(parseReviewSequence(corrupt({ bindings: [{ ...binding, itemId: 'other' }] }))).toBeNull();
  expect(parseReviewSequence(corrupt({ occurrenceId: 'different' }))).toBeNull();
  for (const offset of [-0.5, 0.5, 600]) {
    const holds = [{ ...piece, origin: { id: hold.id, offset } }];
    expect(parseReviewSequence(corrupt({ holds }))).toBeNull();
  }
  for (const direction of ['before', 'after'] as const) {
    const input = structuredClone(split.change);
    const changed = input.updates[0]!.clips![direction][0]!.bindings![0]!;
    Object.assign(changed, { assetId: 'not-an-asset-owner' });
    expect(parseSequenceChange(input)).toBeNull();
  }
});

function checkEdit(before: ReviewSequence, command: SequenceCommand) {
  const { after, change } = planSequenceEdit(before, command, ids)!;
  const snapshot = parseReviewSequence(roundTrip(after));
  const decoded = parseSequenceChange(roundTrip(change));
  expect(snapshot).toStrictEqual(after);
  expect(decoded).toStrictEqual(change);
  const operation = { id: 'op', at: 1, action: command.kind, target: 'sequence', change };
  expect(parseSequenceOperation(roundTrip(operation))).toStrictEqual(operation);
  expect(applySequenceChange(snapshot!, decoded!, 'undo')).toStrictEqual(before);
  expect(applySequenceChange(before, decoded!, 'redo')).toStrictEqual(after);
  return after;
}

it('replays gain removal, track processing and independent sound edits through history', () => {
  const level = checkEdit(initial, { kind: 'gain', trackId, gain });
  checkEdit(level, { kind: 'remove-gain', trackId, gainId: gain.id });
  const audio = {
    volume: 0.75,
    muted: false,
    audioProcessing: {
      version: 1 as const,
      bypassed: false,
      effects: [createAudioEffectInstance('eq', ids())],
    },
  };
  const settings = checkEdit(level, { kind: 'track-audio', trackId, audio });
  const moved = checkEdit(settings, { kind: 'detach', trackId, clipId, lane: 'music' });
  const soundId = moved.sounds[0]!.id;
  const split = checkEdit(moved, { kind: 'sound', soundId, edit: { kind: 'split', time: 1.1 } });
  const updated = checkEdit(split, {
    kind: 'sound',
    soundId,
    edit: { kind: 'settings', audio: { muted: true, volume: 1 } },
  });
  checkEdit(updated, { kind: 'sound', soundId, edit: { kind: 'remove' } });
});

it('retains the unsnapped request, recuts a restored seam once and rejects invalid metadata', () => {
  const split = checkEdit(initial, { kind: 'split', trackId, clipId, time: 5 });
  const requested = { start: 1.9, end: 7.8 };
  const removed = checkEdit(split, {
    kind: 'cut',
    trackId,
    range: { start: 2, end: 8 },
    mode: 'ripple',
    requested,
  });
  const pieces = removed.tracks[0]!.clips.filter((clip) => clip.cut);
  expect(pieces.map(({ cut }) => cut!.requested)).toEqual([requested, undefined]);
  const cutId = pieces[0]!.cut!.id;
  const sameTime = checkEdit(removed, {
    kind: 'cut',
    trackId,
    cutId,
    range: { start: 3, end: 7 },
    mode: 'background',
    requested,
  });
  expect(sameTime.tracks[0]!.clips.find((clip) => clip.cut)?.cut?.id).toBe(cutId);
  checkEdit(sameTime, { kind: 'restore', trackId, cutId });
  checkEdit(held, { kind: 'update-hold', trackId, clipId, holdId: 'f', patch: { duration: 1 } });
  const corrupt = structuredClone(removed);
  const first = corrupt.tracks[0]!.clips.find((clip) => clip.cut)!;
  first.cut!.requested!.end = 0;
  expect(parseReviewSequence(corrupt)).toBeNull();
});

it('round trips the sequence and both sides of edits with retained sources and independent sounds', () => {
  const commands: SequenceCommand[] = [
    {
      kind: 'insert',
      trackId: 'camera',
      source: {
        ...source,
        id: 'B',
        mediaId: 'media-B',
        assetId: 'bytes-B',
        recording: {
          id: 'cam',
          groupId: 'meeting',
          role: 'camera',
          startedAt: 123,
          sharedAudioId: 'system',
        },
      },
      newTrack: true,
      ripple: false,
      time: 2,
      camera: true,
    },
    { kind: 'decoration', trackId: 'camera', value: project.tracks[0]!.decoration! },
    { kind: 'sync', trackId, clipId, seconds: -0.5 },
    { kind: 'hidden', trackId: 'camera', before: null, after: { start: 5, end: 7 } },
    { kind: 'decoration', trackId: 'camera', value: null },
    {
      kind: 'position',
      trackId,
      value: {
        ...track.position,
        layout: { kind: 'pair', partnerId: 'camera' },
        split: 'left',
        screenBehavior: 'shift',
        splitFraming: { ratio: '1/3', screenPan: { x: 0, y: 1 } },
        crop: { zoom: 1.25, panX: -0.5, panY: 1 },
      },
    },
    { kind: 'order', trackId, index: 1 },
    { kind: 'split-style', trackId, styleId: 'style', time: 6 },
    {
      kind: 'clip-audio',
      trackId,
      clipId,
      patch: { offset: -0.125, volume: 0.85, speedMode: 'speed' },
    },
    { kind: 'split', trackId, clipId, time: 7 },
    { kind: 'detach', trackId, clipId, lane: 'voiceover' },
    { kind: 'speed', trackIds: [trackId], range: { start: 4, end: 10 }, rate: 1.25 },
    { kind: 'cut', trackId, range: { start: 1, end: 3 }, mode: 'background' },
    { kind: 'background', range: { start: 16, end: 20 } },
    { kind: 'delete-track', trackId: 'camera' },
    { kind: 'delete-track', trackId },
  ];
  const end = commands.reduce(checkEdit, project);
  expect(end.tracks).toEqual([]);
  expect(end.sounds[0]?.audioEnd).toBe(12);
});

it('keeps negative relative intervals inside the ripple cut and restores the covered key', () => {
  const part = cut.after.tracks[0]!.clips[1]!;
  expect(part.cut?.saved?.styles[0]?.start).toBe(-2);
  expect(parseReviewSequence(roundTrip(cut.after))).toStrictEqual(cut.after);
  expect(parseSequenceChange(roundTrip(cut.change))).toStrictEqual(cut.change);
  const restored = checkEdit(cut.after, { kind: 'restore', trackId, cutId: part.cut!.id });
  expect(restored.tracks[0]?.positions[0]?.id).toBe('key');
  expect(restored.tracks[0]?.styles).toEqual([style]);
});

it('admits transition settings only at the actual neighbouring pair', () => {
  const split = checkEdit(initial, { kind: 'split', trackId, clipId, time: 6 });
  const result = checkEdit(split, {
    kind: 'join',
    trackId,
    leftId: clipId,
    rightId: split.tracks[0]!.clips[1]!.id,
    settings: { type: 'fade-black', before: 0.5, after: 0.5, scope: 'video' },
  });
  const row = result.tracks[0]!;
  const join = row.joins[0]!;
  for (const patch of [
    { leftId: 'unknown' },
    { rightId: join.leftId },
    { settings: { ...join.settings, scope: 'scene' } },
    { settings: { ...join.settings, before: -1 } },
    { settings: { ...join.settings, extra: true } },
  ])
    expect(
      parseReviewSequence({ ...result, tracks: [{ ...row, joins: [{ ...join, ...patch }] }] })
    ).toBeNull();
});

it('refuses partial data, invalid external IDs, extra fields and missing resources', () => {
  for (const patch of [
    { version: 1 },
    { sounds: undefined },
    { sounds: null },
    { sources: [] },
    { sources: [source, source] },
    { tracks: [track, track] },
    { backgrounds: [{ id: 'bg', start: 2, end: 1 }] },
  ])
    expect(parseReviewSequence({ ...initial, ...patch })).toBeNull();
  for (const patch of [
    { assetId: ' ' },
    { assetId: 'bad ' },
    { id: '' },
    { mediaId: 'm'.repeat(257) },
    { recording: { role: 'display', id: 'A', groupId: '', startedAt: 0 } },
    { recording: { role: 'unknown', id: 'A', groupId: 'g' } },
    { duration: NaN },
    { size: 2.5 },
    { mimeType: 'audio/webm' },
    { height: Infinity },
    { width: -1 },
  ])
    expect(parseReviewSequence({ ...initial, sources: [{ ...source, ...patch }] })).toBeNull();
});

it('rejects invalid positions, envelopes, decorations and nested fields instead of normalizing them', () => {
  const row = project.tracks[0]!;
  for (const patch of [
    { position: { ...track.position, layout: { kind: 'pair', partnerId: 'missing' } } },
    { position: { ...track.position, crop: { zoom: 5, panX: 0, panY: 0 } } },
    { position: { ...track.position, layout: { kind: 'full', partnerId: 'stale' } } },
    { positions: row.positions.concat(row.positions) },
    { decoration: { ...row.decoration, shadowDirection: { mode: 'angle', angle: 360 } } },
    { appearance: { ...row.appearance, windowHeader: { kind: 'browser', title: 'old' } } },
    { appearance: { ...row.appearance, background: { enabled: false, assetId: 'forgotten' } } },
    { styles: [{ ...style, appearance: { sourceFilters: { version: 1, filters: [{}] } } }] },
    { styles: [{ ...style, enter: { type: 'dissolve', duration: 0 } }] },
    { styles: [{ ...style, phaseOut: -1 }] },
    { styles: [{ ...style, start: -1 }] },
    { gains: [{ ...gain, volume: 2.01 }] },
    { gains: [{ ...gain, fadeIn: 61 }] },
    { gains: [gain, { ...gain, id: 'second' }] },
    { gains: [gain, { ...gain, start: 8, end: 9 }] },
    { hidden: [{ start: 0, end: 0 }] },
    { audio: { ...row.audio, audioProcessing: { version: 1, bypassed: false, effects: [{}] } } },
    { audio: { ...row.audio, ranges: [{ id: 'r', start: 1, end: 2, volume: 3 }] } },
    {
      audio: { ...row.audio, mutes: [{ kind: 'range', id: 'range', start: 3, end: 4, volume: 0 }] },
    },
  ])
    expect(parseReviewSequence({ ...project, tracks: [{ ...row, ...patch }] })).toBeNull();
});

it('rejects damaged audio windows and rechecks file timing even for hidden material', () => {
  const detached = checkEdit(initial, { kind: 'detach', trackId, clipId, lane: 'music' });
  for (const patch of [
    { audioAdvance: -1 },
    { audioEnd: 13 },
    { audioEnd: 1 },
    { offset: Infinity },
    { offset: -86401 },
    { sourceId: 'missing' },
    { lane: 'picture' },
  ])
    expect(
      parseReviewSequence({ ...detached, sounds: [{ ...detached.sounds[0], ...patch }] })
    ).toBeNull();
  expect(
    parseReviewSequence({ ...detached, sources: [{ ...source, hasAudio: false }] })
  ).toBeNull();
  for (const patch of [
    { rate: 0.062499 },
    { rate: 16.001 },
    { rate: NaN },
    { rate: Infinity },
    { sourceEnd: 13 },
    { sourceStart: -1 },
    { start: NaN },
    { start: Infinity },
    { holds: [{ ...hold, frameTime: 12 }] },
    { holds: [hold, hold] },
    { audio: { volume: 4 } },
  ]) {
    const clip = { ...first, cut: { id: 'cut', mode: 'background' }, ...patch };
    expect(parseReviewSequence({ ...initial, tracks: [{ ...track, clips: [clip] }] })).toBeNull();
  }
});

it('admits neither damaged history side, including saved controls and hidden holds', () => {
  const update = cut.change.updates[0]!;
  const fragments = update.clips!;
  const hidden = fragments.after.find((clip) => clip.cut)!;
  const saved = hidden.cut!.saved!;
  const history = (patch: unknown) => ({ ...cut.change, updates: [patch] });
  for (const patch of [
    { ...update, clips: { ...fragments, index: -1 } },
    { ...update, clips: { ...fragments, index: 0.5 } },
    { ...update, clips: { ...fragments, before: [{ ...fragments.before[0], rate: 17 }] } },
    {
      ...update,
      clips: { ...fragments, after: [{ ...hidden, holds: [{ ...hold, duration: 601 }] }] },
    },
    { ...update, clips: { ...fragments, after: [{ ...hidden, holds: [{ ...hold, at: 12 }] }] } },
    { ...update, gains: { ...update.gains, after: [{ ...gain, fadeOut: -1 }] } },
    { ...update, extra: false },
    { ...update, clips: undefined },
  ])
    expect(parseSequenceChange(history(patch))).toBeNull();
  for (const bad of [
    { ...saved, hidden: [{ start: 2, end: 1 }] },
    { ...saved, positions: [{ ...saved.positions[0], transition: { type: 'jump', duration: 1 } }] },
    {
      ...saved,
      styles: [{ ...style, appearance: { background: { enabled: false, extra: true } } }],
    },
    { ...saved, gains: [{ ...gain, volume: -1 }] },
  ]) {
    const after = [{ ...hidden, cut: { ...hidden.cut, saved: bad } }];
    expect(parseSequenceChange(history({ ...update, clips: { ...fragments, after } }))).toBeNull();
  }
  expect(parseSequenceChange({ ...cut.change, updates: [update, update] })).toBeNull();
  expect(parseSequenceChange({ ...cut.change, removed: [track] })).toBeNull();
  expect(
    parseSequenceChange({
      ...cut.change,
      sources: { index: 0, before: [{ ...source, size: -1 }], after: [] },
    })
  ).toBeNull();
  expect(parseSequenceChange({ ...cut.change, updates: [] })).toBeNull();
});

it('rejects invalid full track records and properties retained only in history', () => {
  const removed = planSequenceEdit(project, { kind: 'delete-track', trackId }, ids)!.change;
  const old = removed.removed[0]!;
  expect(
    parseSequenceChange({ ...removed, removed: [{ ...old, audio: { ...old.audio, muted: 0 } }] })
  ).toBeNull();
  expect(
    parseSequenceChange({ ...removed, order: { ...removed.order, before: ['foreign'] } })
  ).toBeNull();
  const change = planSequenceEdit(
    project,
    { kind: 'visibility', trackId, visible: false },
    ids
  )!.change;
  const update = change.updates[0]!;
  const properties = update.properties!;
  const before = properties.before[0]!;
  expect(parseSequenceChange(roundTrip(change))).toStrictEqual(change);
  for (const patch of [
    { id: 'other' },
    { audio: { ...before.audio, audioProcessing: { bypassed: true } } },
    {
      appearance: {
        background: { enabled: false, rememberedImage: { assetId: ' ', imageFit: 'cover' } },
      },
    },
  ]) {
    const invalid = { ...properties, before: [{ ...before, ...patch }] };
    expect(
      parseSequenceChange({ ...change, updates: [{ ...update, properties: invalid }] })
    ).toBeNull();
  }
});

it('resolves linked attenuation against independent voiceovers on load and on replay', () => {
  const transfer = planSequenceEdit(
    initial,
    { kind: 'detach', trackId, clipId, lane: 'voiceover' },
    ids
  )!;
  const voice = transfer.after.sounds[0]!;
  const audio: typeof track.audio = {
    ...track.audio,
    mutes: [{ kind: 'take', id: 'duck', clipId: voice.id }],
  };
  const linked = { ...transfer.after, tracks: [{ ...transfer.after.tracks[0]!, audio }] };
  expect(parseReviewSequence(linked)).toStrictEqual(linked);
  expect(parseReviewSequence({ ...linked, sounds: [] })).toBeNull();
  expect(parseReviewSequence({ ...linked, sounds: [{ ...voice, lane: 'music' }] })).toBeNull();
  expect(parseReviewSequence({ ...linked, sounds: [{ ...voice, audio }] })).toBeNull();
  const removal = parseSequenceChange(roundTrip(transfer.change))!;
  expect(() => applySequenceChange(linked, removal, 'undo')).toThrow('invalid-mute-binding');
  expect(parseReviewSequence(linked)).toStrictEqual(linked);
});

it('accepts only real author cells in a shared layout', () => {
  const pose = (ownerIndex: number) => ({
    ...track.position,
    layout: { kind: 'grid', partnerIds: ['other'], ownerIndex },
  });
  expect(isSequencePosition(pose(1))).toBe(true);
  for (const index of [-1, 0.5, 2]) expect(isSequencePosition(pose(index))).toBe(false);
});

it('reconstructs the detached right window, a hold-only split and an independent sound', () => {
  const ramp = {
    version: 1,
    mode: 'duration',
    sourceStart: 2,
    sourceEnd: 10,
    seconds: 2.45,
    inSeconds: 0.4,
    outSeconds: 0.8,
    curve: 'smooth',
    windowStart: 1.15,
    windowEnd: 2.45,
  } as const;
  const right = { ...first, sourceStart: 6, sourceEnd: 10, rate: 4, ramp };
  const hold = {
    id: 'h',
    at: 6,
    duration: 0.5,
    frameDuration: 0.04,
    frameTime: 6,
    shiftAudio: true,
    shiftCamera: true,
  };
  const pause = { ...right, sourceEnd: 6, holds: [hold], ramp: { ...ramp, windowEnd: 1.15 } };
  const snapshot = (clip: typeof first) => ({ ...initial, tracks: [{ ...track, clips: [clip] }] });
  for (const clip of [right, pause]) {
    const saved = roundTrip(snapshot(clip));
    expect(parseReviewSequence(saved)).toBeNull();
    const restored = parseReviewSequence(saved, readSpeedRamps)!.tracks[0]!.clips[0]!;
    expect(restored).toEqual(clip);
    expect(spanDuration(restored)).toBeCloseTo(clip === right ? 1.3 : 0.5, 12);
    expect(spanSegments(restored)[0]?.kind).toBe(clip === right ? 'speed' : 'freeze');
  }
  for (const bad of [
    { ...pause, holds: [] },
    { ...right, rate: 2 },
    { ...right, still: true as const },
    { ...right, ramp: { ...ramp, windowStart: 0 } },
  ])
    expect(parseReviewSequence(snapshot(bad), readSpeedRamps)).toBeNull();
  expect(
    parseReviewSequence(
      { ...snapshot(pause), sources: [{ ...source, duration: 9 }] },
      readSpeedRamps
    )
  ).toBeNull();
  const detached = planSequenceEdit(
    initial,
    { kind: 'detach', trackId, clipId, lane: 'music' },
    ids
  )!.after;
  const sound = { ...detached.sounds[0]!, sourceStart: 6, sourceEnd: 10, rate: 4, ramp };
  const project = { ...detached, sounds: [sound] };
  expect(parseReviewSequence(project)).toBeNull();
  expect(parseReviewSequence(project, readSpeedRamps)).toEqual(project);
  const delta = differenceOfSequence(detached, project);
  expect(parseSequenceChange(delta)).toBeNull();
  expect(parseSequenceChange(roundTrip(delta), readSpeedRamps)).toEqual(delta);
  expect(applySequenceChange(project, delta, 'undo')).toEqual(detached);
});

it('keeps bounded recording phases in a detached clip and its anchor and rejects inconsistent coverage', () => {
  const motion = SpeedRamp.create(
    { sourceStart: 2, sourceEnd: 10, inSeconds: 0.4, outSeconds: 0.8, curve: 'smooth' },
    { mode: 'speed', rate: 4 }
  );
  const ramp = motion.forRecording(2.3125, 0, 7.0625).store();
  const clip = { ...first, sourceEnd: 7.0625, rate: 4, ramp };
  const snapshot = (entry: typeof clip) =>
    roundTrip({
      ...initial,
      sources: [{ ...source, duration: 7.0625 }],
      tracks: [{ ...track, clips: [entry] }],
    });
  expect(parseReviewSequence(snapshot(clip))).toBeNull();
  const project = parseReviewSequence(snapshot(clip), readSpeedRamps)!;
  const segments = spanSegments(project.tracks[0]!.clips[0]!);
  const item = anchorReviewVisual<ReviewVisualPlacement>({ start: 0, end: 0.4 }, segments);
  const anchor = parseReviewVisualAnchor(roundTrip(item.visualAnchor), 0.4, {
    format: readSpeedRamps,
  })!;
  expect(anchor[0]?.ramp?.coverage).toEqual(ramp.coverage);
  expect(resolveReviewVisualAnchorTime(anchor, spanSegments(first), 0.6875)).toBeCloseTo(0.2, 12);
  for (const broken of [
    { ...ramp, coverage: { offset: -1, length: 8 } },
    { ...ramp, coverage: { offset: 1, length: 8 } },
    { ...ramp, coverage: { offset: 0.5, length: 8 } },
    { ...ramp, coverage: { offset: 0.3125, length: 9 } },
    { ...ramp, windowStart: 0 },
    { ...ramp, windowEnd: ramp.seconds },
    { ...ramp, sourceEnd: 7.5 },
    { ...ramp, sourceStart: 0.1 },
  ])
    expect(parseReviewSequence(snapshot({ ...clip, ramp: broken }), readSpeedRamps)).toBeNull();
});
