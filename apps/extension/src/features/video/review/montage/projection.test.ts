import { DEFAULT_CAMERA_APPEARANCE } from '../../project/camera/appearance';
import { webcamLayoutFor } from './webcam';
import { DEFAULT_WINDOW_HEADER } from '@sniptale/runtime-contracts/window-header';
import { expect, it } from 'vitest';
import { buildReviewTimeMap, reviewSegmentAtResult, reviewSegmentSourceTime } from '../timeline';
import { setJoin } from './appearance';
import { previousInstant } from './clock';
import { divideClip } from './clips';
import { editSequence, type SequenceCommand } from './commands';
import { applySequenceChange, planSequenceEdit } from './history';
import type { SequenceTrack } from './model';
import { createSequenceProjection } from './projection';
import { sequenceFixture } from './test-support';

const original = sequenceFixture();
const source = original.sources[0]!;
const screen = original.tracks[0]!;
const clip = screen.clips[0]!;
const other = {
  ...source,
  id: 'B',
  assetId: 'bytes-B',
  mediaId: 'media-B',
  duration: 4,
  width: 720,
  height: 1280,
  hasAudio: false,
};
const fill = {
  enabled: true,
  type: 'solid',
  color: '#334455',
  layout: { padding: 32, cornerRadius: 16 },
} as const;
const hold = {
  id: 'first-hold',
  at: 3,
  frameTime: 2.98,
  frameDuration: 0.04,
  duration: 1,
  shiftCamera: true,
  shiftAudio: true,
};
const holds = [hold, { ...hold, id: 'next-hold', duration: 2 }];

function ids() {
  let serial = 0;
  return () => 'item-' + serial++;
}

function apply(...commands: SequenceCommand[]) {
  const nextId = ids();
  return commands.reduce((sequence, command) => editSequence(sequence, command, nextId), original);
}

const insert = {
  kind: 'insert',
  trackId: 'screen',
  newTrack: false,
  ripple: true,
  source: other,
  time: 6,
} as const;

it('uses an available gap before shifting the remaining clips for a dropped video', () => {
  const sequence = apply(
    { kind: 'shift', trackId: screen.id, seconds: 2 },
    { ...insert, newTrack: true, trackId: 'second', time: 0, ripple: false }
  );
  const moved = sequence.tracks[1]!.clips[0]!;
  const result = editSequence(
    sequence,
    {
      kind: 'move',
      trackId: 'second',
      clipId: moved.id,
      toTrackId: screen.id,
      time: 0,
      ripple: true,
    },
    ids()
  );
  expect(result.tracks[0]?.clips).toEqual([moved, { ...clip, start: 4 }]);
});

it('hides a nested output only on its own video and restores it through history', () => {
  const sequence = apply({ ...insert, newTrack: true, trackId: 'second', time: 0, ripple: false });
  const visibility = (value: typeof sequence) =>
    createSequenceProjection(value)
      .frameAt(1)
      .layers.map((layer) => [layer.trackId, layer.hiddenLanes]);
  for (const lane of ['zoom', 'annotationEffects', 'cursorMotion', 'mouse', 'keyboard'] as const) {
    const change = planSequenceEdit(
      sequence,
      { kind: 'visibility', lane, visible: false, trackId: 'screen' },
      ids()
    )!;
    expect(visibility(change.after)).toEqual(
      expect.arrayContaining([
        ['screen', [lane]],
        ['second', undefined],
      ])
    );
    const undo = applySequenceChange(change.after, change.change, 'undo');
    expect(undo).toEqual(sequence);
    expect(visibility(applySequenceChange(undo, change.change, 'redo'))).toEqual(
      visibility(change.after)
    );
  }
});

it('matches the Review clock after trimming, two consecutive holds, speed and an incoming join', () => {
  const bounds = (start: number, end: number) => ({
    start,
    end,
    requestedStart: start,
    requestedEnd: end,
  });
  const reference = buildReviewTimeMap(12, [
    { ...bounds(0, 1), kind: 'cut', id: 'head' },
    ...holds.map(({ at, ...item }) => ({ ...bounds(at, at), ...item, kind: 'freeze' as const })),
    { ...bounds(5, 9), kind: 'speed', id: 'faster', rate: 2, audio: 'speed' },
    { ...bounds(11, 12), kind: 'cut', id: 'tail' },
  ]);
  const track = setJoin(
    {
      ...screen,
      clips: [
        { ...clip, sourceStart: 1, sourceEnd: 5, holds },
        { ...clip, id: 'fast', start: 7, sourceStart: 5, sourceEnd: 9, rate: 2 },
        { ...clip, id: 'end', start: 9, sourceStart: 9, sourceEnd: 11 },
      ],
    },
    'a1',
    'fast',
    { type: 'dissolve', before: 0, after: 1 }
  );
  const view = createSequenceProjection({ ...original, tracks: [track] });
  expect(view.duration).toBe(reference.at(-1)?.resultEnd);
  for (const time of [0, 1.99, 2, 2.25, 3, 4.875, 5, 6.99, 7, 7.5, 8, 9, 10.875]) {
    const part = reviewSegmentAtResult(reference, time)!;
    const layer = view.frameAt(time).layers[0]!;
    expect(layer.segment).toEqual(part);
    expect(layer.address.sourceTime).toBe(reviewSegmentSourceTime(part, time));
    expect(view.resultAtAddress(layer.address)).toBeCloseTo(time, 9);
    if (part.kind === 'freeze') expect(view.audioAt(time)).toEqual([]);
    else expect(view.audioAt(time)[0]?.sourceTime).toBe(layer.address.sourceTime);
  }
  expect(view.frameAt(7).layers[0]?.join?.blend.incoming).toBe(0);
  expect(view.frameAt(8).layers[0]?.join).toBeNull();
  expect(view.frameAt(view.duration).layers).toEqual([]);
  expect(view.resultAtAddress({ clipId: 'a1', sourceTime: 0.5 })).toBeUndefined();
});

it('selects A[0,6), silent portrait B, then A[6,12) without losing the insertion identity', () => {
  const inserted = apply(insert);
  const view = createSequenceProjection(inserted);
  expect(view.duration).toBe(16);
  const before = view.frameAt(previousInstant(6)).layers[0]!;
  const middle = view.frameAt(6).layers[0]!;
  const tail = view.frameAt(10).layers[0]!;
  expect(before.address.sourceTime).toBeLessThan(6);
  expect(middle.source).toEqual(other);
  expect(middle.address.sourceTime).toBe(0);
  expect(view.audioAt(6)).toEqual([]);
  expect(view.audioAt(10)[0]).toMatchObject({ sourceId: 'A', sourceTime: 6 });
  expect(tail.clip.occurrenceId).toBe(before.clip.occurrenceId);
  expect(tail.clip.id).not.toBe(before.clip.id);
  expect(tail.join).toBeNull();
  expect(view.frameAt(11).layers[0]?.address.sourceTime).toBe(7);
  expect(view.resultAtAddress({ clipId: 'a1', sourceTime: 7 })).toBeUndefined();
  expect(view.resultAtAddress({ clipId: 'unknown', sourceTime: 0 })).toBeUndefined();
});

it('keeps A → B → A repeats independent through random access and history replay', () => {
  const sequence = apply({ ...insert, time: 12 }, { ...insert, source, time: 16 });
  const before = createSequenceProjection(sequence);
  const change = planSequenceEdit(
    sequence,
    {
      kind: 'style',
      trackId: 'screen',
      replace: false,
      style: {
        id: 'last',
        start: 16,
        end: 28,
        appearance: { windowHeader: DEFAULT_WINDOW_HEADER },
      },
    },
    ids()
  )!;
  const view = createSequenceProjection(change.after);
  const last = view.frameAt(18).layers[0]!;
  const first = view.frameAt(2).layers[0]!;
  expect(view.duration).toBe(28);
  expect(first.source).toBe(last.source);
  expect(first.address.sourceTime).toBe(2);
  expect(last.address.sourceTime).toBe(2);
  expect(first.clip.occurrenceId).not.toBe(last.clip.occurrenceId);
  expect(first.appearance.windowHeader).toBeUndefined();
  expect(last.appearance.windowHeader).toEqual(DEFAULT_WINDOW_HEADER);
  expect(view.resultAtAddress(first.address)).toBe(2);
  expect(view.resultAtAddress(last.address)).toBe(18);
  const undo = applySequenceChange(change.after, change.change, 'undo');
  const redo = applySequenceChange(undo, change.change, 'redo');
  expect(createSequenceProjection(undo).frameAt(18)).toEqual(before.frameAt(18));
  expect(before.frameAt(18).layers[0]?.style).toBeUndefined();
  expect(createSequenceProjection(redo).frameAt(18)).toEqual(view.frameAt(18));
});

it('keeps moving track properties across a join while sampling both sides and independent layers', () => {
  const inserted = apply(insert);
  const video = inserted.tracks[0]!;
  const joined = setJoin(video, 'a1', video.clips[1]!.id, {
    type: 'dissolve',
    before: 1,
    after: 1,
  });
  const styled: SequenceTrack = {
    ...joined,
    styles: [
      {
        id: 'style',
        start: 4,
        end: 9,
        appearance: { background: fill },
        enter: { type: 'dissolve', duration: 4 },
      },
    ],
    gains: [{ id: 'gain', start: 5, end: 11, volume: 0.25, fadeIn: 0, fadeOut: 0 }],
  };
  const second: SequenceTrack = {
    ...screen,
    id: 'display',
    clips: [{ ...clip, id: 'd', occurrenceId: 'display', start: 2 }],
    audio: { ...screen.audio, muted: true },
  };
  const camera: SequenceTrack = {
    ...screen,
    id: 'cam',
    clips: [{ ...clip, id: 'c', occurrenceId: 'cam' }],
    position: { ...screen.position, layout: { kind: 'grid', partnerIds: ['screen', 'display'] } },
    positions: [
      {
        ...screen.position,
        id: 'full',
        time: 7,
        transition: { type: 'none', duration: 0 },
      },
    ],
    hidden: [{ start: 6, end: 6.5 }],
  };
  const view = createSequenceProjection({ ...inserted, tracks: [styled, second, camera] });
  const [main, display, cam] = view.frameAt(5.5).layers;
  expect(main?.join?.left.address.sourceTime).toBe(5.5);
  expect(main?.join?.right.address.sourceTime).toBe(0);
  expect(main?.join?.left.appearance.background.enabled).toBe(false);
  expect(main?.join?.right.transition?.progress).toBeCloseTo(1.5 / 4, 9);
  expect(display?.address.sourceTime).toBe(3.5);
  expect(cam?.address.sourceTime).toBe(5.5);
  expect(view.audioAt(5.5).map((sample) => sample.volume)).toEqual([0.25, 1]);
  const seam = view.frameAt(6);
  expect(seam.layers.map((layer) => layer.trackId)).toEqual(['screen', 'display']);
  const current = seam.layers[0]!;
  expect(current.ownerId).toBe('cam');
  expect(current.placement).toEqual({ x: 0.5, y: 0, width: 0.5, height: 0.5 });
  expect(current.join?.left.source.id).toBe('A');
  expect(current.join?.left.address.sourceTime).toBeLessThan(6);
  expect(current.join?.right.source.id).toBe('B');
  expect(current.join?.right.address).toBe(current.address);
  expect(current.join?.blend.incoming).toBeCloseTo(0.5, 9);
  expect(current.transition?.progress).toBeCloseTo(0.5, 9);
  expect(view.audioAt(6).map((sample) => sample.id)).toEqual(['c']);
  expect(view.frameAt(6.5).layers[0]?.join?.right.address.sourceTime).toBe(0.5);
  expect(view.frameAt(6.5).layers[2]?.trackId).toBe('cam');
  expect(view.frameAt(7).layers[0]?.ownerId).toBe('screen');
  expect(view.frameAt(7).layers[0]?.join).toBeNull();
});

it('samples simultaneous holds independently from the audio and camera clocks', () => {
  const camera = {
    ...screen,
    id: 'camera',
    clips: [
      {
        ...clip,
        id: 'c',
        occurrenceId: 'camera',
        holds: [{ ...hold, id: 'c-hold', frameTime: 2.96, shiftAudio: false }],
      },
    ],
  };
  const held = { ...screen, clips: [{ ...clip, holds }] };
  const view = createSequenceProjection({ ...original, tracks: [held, camera] });
  const [main, cam] = view.frameAt(3.25).layers;
  expect(main?.address).toMatchObject({
    sourceTime: 2.98,
    hold: { id: 'first-hold', offset: 0.25 },
  });
  expect(cam?.address).toMatchObject({ sourceTime: 2.96, hold: { id: 'c-hold', offset: 0.25 } });
  expect(view.audioAt(3.25)).toMatchObject([{ id: 'c', sourceTime: 3.25 }]);
  const [frozen, moving] = view.frameAt(4.5).layers;
  expect(frozen?.address.hold).toEqual({ id: 'next-hold', offset: 0.5 });
  expect(moving?.address.sourceTime).toBe(3.5);
  expect(view.resultAtAddress(frozen!.address)).toBe(4.5);
  expect(view.resultAtAddress(moving!.address)).toBe(4.5);
});

it.each([0.1, 1.3])(
  'switches frame, position, transition and audio at the fractional seam after %s',
  (sourceStart) => {
    const trimmed = { ...screen, clips: [{ ...clip, sourceStart }] };
    const split = divideClip(trimmed, 'a1', 0.2, () => 'right');
    const joined = setJoin(split, 'a1', 'right', { type: 'dissolve', before: 0.1, after: 0.1 });
    const view = createSequenceProjection({ ...original, tracks: [joined] });
    const before = previousInstant(0.2);
    expect(view.frameAt(before).layers[0]?.clip.id).toBe('a1');
    expect(view.audioAt(before)[0]?.id).toBe('a1');
    expect(view.frameAt(0.2).layers[0]?.clip.id).toBe('right');
    expect(view.frameAt(0.2).layers[0]?.join?.left.clip.id).toBe('a1');
    expect(view.audioAt(0.2)[0]?.id).toBe('right');
  }
);

it('prepares twenty splits once for independent sequential and reverse frame readers', () => {
  let track = screen;
  const next = ids();
  for (let time = 10; time > 0; time -= 0.5) track = divideClip(track, 'a1', time, next);
  let reads = 0;
  const observed = {
    ...track,
    get clips() {
      reads++;
      return track.clips;
    },
  };
  const view = createSequenceProjection({ ...original, tracks: [observed] });
  const prepared = reads;
  for (const time of [0, 0.5, 2, 2.1, 6, 9.75, 4.5, 0.5, 11]) {
    const output = view.frameAt(time);
    expect(output.layers[0]?.address.sourceTime).toBe(time);
    expect(view.audioAt(time)[0]?.sourceTime).toBe(time);
    expect(view.resultAtAddress(output.layers[0]!.address)).toBe(time);
  }
  expect(reads).toBe(prepared);
});

it('distinguishes hidden video, background cuts, empty tails and missing source references', () => {
  const hidden = apply(
    { kind: 'visibility', trackId: 'screen', visible: false },
    { kind: 'cut', trackId: 'screen', range: { start: 5, end: 7 }, mode: 'background' },
    { kind: 'background', range: { start: 12, end: 14 } }
  );
  const view = createSequenceProjection(hidden);
  expect(view.duration).toBe(14);
  expect(view.frameAt(3).layers).toEqual([]);
  expect(view.audioAt(3)).toHaveLength(1);
  expect(view.audioAt(5)).toEqual([]);
  expect(view.audioAt(7)).toHaveLength(1);
  expect(view.frameAt(13).layers).toEqual([]);
  expect(view.audioAt(13)).toEqual([]);
  expect(() => view.frameAt(NaN)).toThrow('invalid-frame-time');
  expect(() => createSequenceProjection({ ...original, sources: [] })).toThrow('missing-source');
});

it('samples adjusted physical frames without moving keys or emitting stale endpoints', () => {
  const trackId = screen.id;
  const sync = { kind: 'sync', trackId, clipId: clip.id, seconds: 1 } as const;
  const hide = { kind: 'hidden', trackId, before: null, after: { start: 5, end: 6 } } as const;
  const position = {
    kind: 'position',
    trackId,
    value: { ...screen.position, id: 'key', time: 4, transition: { type: 'none', duration: 0 } },
  } as const;
  const edited = apply(position, hide, sync);
  const view = createSequenceProjection(edited);
  expect(edited.tracks[0]?.positions[0]?.time).toBe(4);
  expect(edited.tracks[0]?.hidden).toEqual([hide.after]);
  expect(view.frameAt(0.999).layers).toEqual([]);
  expect(view.frameAt(1).layers[0]?.address.sourceTime).toBe(0);
  expect(view.frameAt(3).layers[0]?.address.sourceTime).toBe(2);
  expect(view.resultAtAddress({ clipId: clip.id, sourceTime: 2 })).toBe(3);
  expect(view.resultAtAddress({ clipId: clip.id, sourceTime: -0.1 })).toBeUndefined();
  expect(view.frameAt(5).layers).toEqual([]);
  expect(view.audioAt(5)[0]?.sourceTime).toBe(5);
  expect(view.frameAt(6).layers[0]?.address.sourceTime).toBe(5);
  const shift = apply(position, hide, { kind: 'shift', trackId, seconds: 1 });
  expect(shift.tracks[0]?.positions[0]?.time).toBe(5);
  expect(shift.tracks[0]?.hidden).toEqual([{ start: 6, end: 7 }]);
  const early = createSequenceProjection(apply({ ...sync, seconds: -1 }));
  expect(early.frameAt(3).layers[0]?.address.sourceTime).toBe(4);
  expect(early.frameAt(11).layers).toEqual([]);
  expect(early.resultAtAddress({ clipId: clip.id, sourceTime: 12 })).toBeUndefined();
  const stopped = createSequenceProjection(
    apply({ kind: 'hold', trackId, clipId: clip.id, hold }, sync)
  );
  const held = stopped.frameAt(3.2).layers[0]!;
  expect(held.address.sourceTime).toBe(hold.frameTime - 1);
  expect(stopped.resultAtAddress(held.address)).toBeCloseTo(3.2, 9);
  expect(() => apply({ ...sync, seconds: 86401 })).toThrow('invalid-sync-offset');
});

it('keeps composition margins inside the screen panel without resizing the presenter', () => {
  const webcam = webcamLayoutFor({
    placement: { x: 0.6, y: 0.6, width: 0.3, height: 0.3 },
    appearance: DEFAULT_CAMERA_APPEARANCE,
    mirrored: true,
  });
  webcam.position.split = 'right';
  const camera = {
    ...screen,
    id: 'camera',
    clips: [{ ...clip, id: 'camera-clip', occurrenceId: 'camera-instance' }],
    webcam,
  };
  const projection = createSequenceProjection({
    ...original,
    tracks: [screen, camera],
    composition: {
      initial: { items: [], padding: 0.1 },
      points: [
        {
          id: 'fields',
          time: 2,
          transition: { type: 'none', duration: 0 },
          items: [],
          edges: { left: 0.2, right: 0, top: 0, bottom: 0.1 },
        },
      ],
    },
  });
  const first = projection.frameAt(1);
  const next = projection.frameAt(2);
  const panel = first.screen!;
  expect(panel.width).toBeLessThan(1);
  const before = first.layers[0]!.placement;
  const after = next.layers[0]!.placement;
  const margin = ((0.1 * source.height) / source.width) * panel.width;
  expect(before.x).toBeCloseTo(panel.x + margin, 6);
  expect(before.y).toBeCloseTo(panel.y + 0.1 * panel.height, 6);
  expect(after.x).toBeCloseTo(panel.x + 2 * margin, 6);
  expect(after.x + after.width).toBeCloseTo(panel.x + panel.width, 6);
  expect(after.y).toBeCloseTo(panel.y, 6);
  expect(after.clip).toEqual(panel);
  const presenter = first.layers[1]!;
  expect(presenter.trackId).toBe(camera.id);
  expect(presenter.placement).toMatchObject({ y: 0, height: 1 });
  expect(next.layers[1]!.placement).toEqual(presenter.placement);
});
