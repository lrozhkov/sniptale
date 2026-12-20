import { expect, it } from 'vitest';
import { cameraSplitPanels, FULL_CAMERA_PANEL } from '../../project/camera/split';
import {
  createQuickEditWebcam,
  quickEditWebcamCropAt,
  quickEditWebcamPlacementAt,
  quickEditWebcamScreenPlacementAt,
} from '../advanced/webcam';
import { cutMaterial, restoreMaterial } from './clips';
import { trackClock } from './clock';
import type { ReviewSequence, SequencePosition, SequencePositionKey, SequenceTrack } from './model';
import {
  releasePlacementTarget,
  removeSequencePosition,
  sequencePlacementsAt as resolvePlacements,
  setSequencePosition,
  validateSequencePositions,
} from './placement';
import { sequenceFixture } from './test-support';

function sequencePlacementsAt(sequence: ReviewSequence, time: number) {
  const sampled = sequence.tracks.filter((track) => trackClock(track.clips)(time));
  return resolvePlacements(sequence, time, new Set(sampled.map((track) => track.id)));
}

const scene = sequenceFixture(20);
const screen = scene.tracks[0]!;
const corner: SequencePosition = {
  placement: { x: 0.7, y: 0.7, width: 0.2, height: 0.2 },
  layout: { kind: 'window' },
};
const full: SequencePosition = { ...corner, layout: { kind: 'full' } };
const pair: SequencePosition = {
  ...corner,
  layout: { kind: 'pair', partnerId: 'screen' },
  split: 'left',
  screenBehavior: 'shrink',
};
const grid: SequencePosition = {
  ...corner,
  layout: { kind: 'grid', partnerIds: ['screen', 'third'] },
};

function layer(id: string): SequenceTrack {
  return {
    ...screen,
    id,
    clips: [{ ...screen.clips[0]!, id: id + '-clip', occurrenceId: id + '-occurrence' }],
    position: corner,
  };
}

const cam = layer('cam');
const third = layer('third');
const project = { ...scene, tracks: [screen, cam, third] };

function point(id: string, time: number, position: SequencePosition): SequencePositionKey {
  return { ...position, id, time, transition: { type: 'none', duration: 0 } };
}

function drop(sequence: ReviewSequence, track: SequenceTrack) {
  return releasePlacementTarget(
    {
      ...sequence,
      tracks: sequence.tracks.filter((item) => item.id !== track.id),
    },
    track
  );
}

it('applies each pose through the next key and releases a partner to its latest own position', () => {
  const first = setSequencePosition(project, 'cam', point('split', 5, pair));
  const second = setSequencePosition(first, 'cam', point('full', 10, full));
  const thirdPose = setSequencePosition(second, 'cam', point('corner', 15, corner));
  const crop = { zoom: 2, panX: -0.5, panY: 0 };
  const result = setSequencePosition(thirdPose, 'screen', point('own', 7, { ...corner, crop }));
  const split = cameraSplitPanels('left', 'shrink');
  expect(sequencePlacementsAt(result, 0).map((item) => item.trackId)).toEqual([
    'screen',
    'cam',
    'third',
  ]);
  expect(sequencePlacementsAt(result, 4.999)[1]?.placement).toEqual(corner.placement);
  expect(sequencePlacementsAt(result, 5)[1]?.placement).toEqual(split.camera);
  expect(sequencePlacementsAt(result, 7)[0]).toMatchObject({
    ownerId: 'cam',
    placement: split.screen,
    crop,
  });
  expect(sequencePlacementsAt(result, 10)[0]).toMatchObject({
    ownerId: 'screen',
    placement: corner.placement,
    crop,
  });
  expect(sequencePlacementsAt(result, 10)[1]?.placement).toEqual(FULL_CAMERA_PANEL);
  expect(sequencePlacementsAt(result, 15)[1]?.placement).toEqual(corner.placement);
  expect(result.tracks[1]).toBe(thirdPose.tracks[1]);
  expect(cam.positions).toEqual([]);
});

it('keeps existing keys on a base edit and preserves identity when editing at an occupied instant', () => {
  const first = setSequencePosition(project, 'third', point('a', 5, full));
  const second = setSequencePosition(first, 'third', point('b', 8, corner));
  const changed = setSequencePosition(second, 'third', full);
  expect(changed.tracks[2]?.positions).toBe(second.tracks[2]?.positions);
  const edit = setSequencePosition(changed, 'third', point('another', 5, pair));
  expect(edit.tracks[2]?.positions.map((key) => key.id)).toEqual(['a', 'b']);
  expect(() => setSequencePosition(edit, 'third', point('a', 8, pair))).toThrow('placement-time');
  const moved = setSequencePosition(edit, 'third', point('a', 6, pair));
  expect(sequencePlacementsAt(moved, 5)[2]?.placement).toEqual(FULL_CAMERA_PANEL);
  expect(sequencePlacementsAt(moved, 6)[0]?.ownerId).toBe('third');
  const removed = removeSequencePosition(moved, 'third', 'a');
  expect(removed.tracks[2]?.positions).toEqual([point('b', 8, corner)]);
  expect(sequencePlacementsAt(removed, 6)[0]?.ownerId).toBe('screen');
  expect(() => removeSequencePosition(removed, 'third', 'a')).toThrow('placement-key');
});

it.each([
  ['top', '1/3', 'shift', 'shrink'],
  ['bottom', '1/4', 'overlay', 'ease-in-out'],
  ['right', '1/2', 'shrink', 'none'],
] as const)(
  'matches Review for %s %s %s %s through a clipped animation',
  (split, ratio, screenBehavior, type) => {
    const dimensions = { width: 1280, height: 720 };
    const incoming = {
      id: 'in',
      time: 5,
      split,
      screenBehavior,
      placement: corner.placement,
      splitFraming: { ratio, screenPan: { x: 0.3, y: -0.2 } },
      crop: { zoom: 2, panX: 0.5, panY: 0 },
      transition: { type, duration: 4 },
    };
    const outgoing = {
      id: 'out',
      time: 7,
      placement: corner.placement,
      transition: { type, duration: 1 },
    };
    const webcam = {
      ...createQuickEditWebcam('asset', dimensions, dimensions),
      placement: corner.placement,
      positions: [incoming, outgoing],
    };
    const first = setSequencePosition(project, 'cam', { ...incoming, layout: pair.layout });
    const both = setSequencePosition(first, 'cam', { ...outgoing, layout: corner.layout });
    for (const time of [4, 5, 5.5, 6, 6.999, 7, 7.5, 8]) {
      const [main, camera] = sequencePlacementsAt(both, time);
      const expected = quickEditWebcamPlacementAt(webcam, time);
      for (const key of ['x', 'y', 'width', 'height'] as const) {
        expect(camera!.placement[key]).toBeCloseTo(expected[key], 9);
      }
      expect(camera?.crop).toEqual(quickEditWebcamCropAt(webcam, time));
      expect(main?.placement).toEqual(quickEditWebcamScreenPlacementAt(webcam, time));
    }
  }
);

it('releases the screen before camera coverage, in hidden intervals, on background and after EOF', () => {
  const video = {
    ...cam,
    position: pair,
    hidden: [{ start: 5, end: 8 }],
    clips: [{ ...cam.clips[0]!, start: 2, sourceEnd: 10 }],
  };
  const result = { ...scene, tracks: [screen, video] };
  for (const time of [1, 5, 7, 12]) {
    const [main, camera] = sequencePlacementsAt(result, time);
    expect(main?.placement).toEqual(FULL_CAMERA_PANEL);
    expect(camera?.visible).toBe(false);
  }
  for (const time of [2, 4, 8, 11])
    expect(sequencePlacementsAt(result, time)[0]?.ownerId).toBe('cam');
  const background = cutMaterial(video, { start: 8, end: 9 }, 'background', ids());
  expect(sequencePlacementsAt({ ...scene, tracks: [screen, background] }, 8)[0]?.ownerId).toBe(
    'screen'
  );
  const muted = { ...video, audio: { ...video.audio, muted: true } };
  expect(sequencePlacementsAt({ ...scene, tracks: [screen, muted] }, 8)[1]?.visible).toBe(true);
});

it('keeps grid slots through absence and swaps only the explicit participants in a column', () => {
  const grouped = setSequencePosition(project, 'cam', grid);
  const hidden = { ...grouped, tracks: [{ ...screen, visible: false }, grouped.tracks[1]!, third] };
  const [first, owner, last] = sequencePlacementsAt(hidden, 2);
  expect(first).toMatchObject({ visible: false, placement: { x: 0.5, y: 0 } });
  expect(owner?.placement).toEqual({ x: 0, y: 0, width: 0.5, height: 0.5 });
  expect(last?.placement).toEqual({ x: 0, y: 0.5, width: 0.5, height: 0.5 });
  const column = setSequencePosition(hidden, 'cam', {
    ...corner,
    layout: { kind: 'column', partnerIds: ['third', 'screen'] },
  });
  const [bottom, featured, top] = sequencePlacementsAt(column, 2);
  expect(featured?.placement.width).toBeCloseTo((0.98 * 2) / 3, 9);
  expect(top?.placement).toMatchObject({ y: 0, height: 0.5 });
  expect(bottom).toMatchObject({ visible: false, placement: { y: 0.5, height: 0.5 } });
  expect(column.tracks[2]).toBe(third);
});

it('reports the precise overlap, allowing a new owner at the half-open boundary during an exit', () => {
  const first = setSequencePosition(project, 'cam', point('start', 5, pair));
  const second = setSequencePosition(first, 'cam', {
    ...point('stop', 10, corner),
    transition: { type: 'ease-in-out', duration: 2 },
  });
  const touching = setSequencePosition(second, 'third', point('new', 10, pair));
  expect(sequencePlacementsAt(touching, 9.999)[0]?.ownerId).toBe('cam');
  expect(sequencePlacementsAt(touching, 10)[0]?.ownerId).toBe('third');
  // An outgoing animation cannot take a participant back after another layout ends.
  const released = setSequencePosition(touching, 'third', point('end', 11, corner));
  expect(sequencePlacementsAt(released, 11)[0]?.ownerId).toBe('screen');
  expect(() => setSequencePosition(touching, 'third', point('new', 9, pair))).toThrow(
    expect.objectContaining({ targetId: 'screen', owners: ['cam', 'third'], start: 9, end: 10 })
  );
  expect(() => removeSequencePosition(touching, 'cam', 'stop')).toThrow('placement-conflict');
  expect(() =>
    setSequencePosition(first, 'screen', {
      ...corner,
      layout: { kind: 'pair', partnerId: 'third' },
    })
  ).toThrow('placement-conflict');
  expect(touching.tracks[2]?.positions[0]?.time).toBe(10);
});

function ids() {
  let serial = 0;
  return () => 'id-' + serial++;
}

it('removes only deleted participants including those saved inside a recoverable cut', () => {
  const grouped = setSequencePosition(project, 'cam', grid);
  const withKey = setSequencePosition(grouped, 'cam', point('saved', 5, pair));
  const cut = cutMaterial(withKey.tracks[1]!, { start: 4, end: 6 }, 'ripple', ids());
  const result = drop({ ...scene, tracks: [screen, cut, third] }, screen);
  expect(result.tracks[1]).toBe(third);
  expect(result.tracks[0]?.position.layout).toEqual({ kind: 'grid', partnerIds: ['third'] });
  const restored = restoreMaterial(result.tracks[0]!, cut.clips.find((clip) => clip.cut)!.cut!.id);
  expect(restored.positions).toEqual([{ ...point('saved', 5, pair), layout: { kind: 'window' } }]);
  expect(() => validateSequencePositions({ ...scene, tracks: [restored, third] })).not.toThrow();
  expect(drop(withKey, withKey.tracks[1]!).tracks).toEqual([screen, third]);
  expect(withKey.tracks[1]?.positions[0]?.layout).toEqual(pair.layout);
});

it('refuses edits that would change a locked dependent and permits unrelated later keys', () => {
  const owner = { ...cam, position: pair, positions: [point('stop', 8, corner)] };
  const locked = { ...screen, locked: true };
  const result = { ...scene, tracks: [locked, owner] };
  expect(() => setSequencePosition(result, 'screen', full)).toThrow('track-locked');
  expect(() => setSequencePosition(result, 'cam', point('stop', 6, corner))).toThrow(
    'track-locked'
  );
  expect(() => setSequencePosition(result, 'cam', point('early', 4, full))).toThrow('track-locked');
  expect(() => removeSequencePosition(result, 'cam', 'stop')).toThrow('track-locked');
  expect(() => drop(result, owner)).toThrow('track-locked');
  expect(() => drop({ ...scene, tracks: [screen, { ...owner, locked: true }] }, screen)).toThrow(
    'track-locked'
  );
  expect(() => setSequencePosition(result, 'cam', point('late', 10, full))).not.toThrow();
});

it('guards a locked partner on retiming and allows duration changes outside its authored keys', () => {
  const owner = { ...cam, positions: [point('start', 8, pair)] };
  const locked = { ...screen, locked: true };
  const before = { ...scene, tracks: [locked, owner] };
  const cut = cutMaterial(owner, { start: 5, end: 7 }, 'ripple', ids());
  expect(cut.positions[0]?.time).toBe(6);
  expect(() => validateSequencePositions({ ...scene, tracks: [locked, cut] }, before)).toThrow(
    'track-locked'
  );
  const tail = cutMaterial(owner, { start: 14, end: 16 }, 'ripple', ids());
  const extended = {
    ...scene,
    tracks: [locked, tail],
    backgrounds: [{ id: 'bg', start: 20, end: 23 }],
  };
  expect(() => validateSequencePositions(extended, before)).not.toThrow();
});

it('rejects invalid targets, keys and geometry before affecting any track', () => {
  for (const partnerIds of [[], ['missing'], ['screen', 'screen'], ['cam']]) {
    expect(() =>
      setSequencePosition(project, 'cam', { ...corner, layout: { kind: 'grid', partnerIds } })
    ).toThrow('placement-target');
  }
  for (const time of [-1, NaN, 20, Infinity]) {
    expect(() => setSequencePosition(project, 'cam', point('a', time, pair))).toThrow(
      'placement-time'
    );
  }
  expect(() => setSequencePosition(project, 'missing', pair)).toThrow('placement-track');
  expect(() => setSequencePosition(project, 'cam', point('', 1, pair))).toThrow('placement-key');
  expect(() =>
    setSequencePosition(project, 'cam', {
      ...corner,
      placement: { ...corner.placement, width: 1 },
    })
  ).toThrow('placement-geometry');
  expect(() =>
    setSequencePosition(project, 'cam', {
      ...corner,
      crop: { zoom: 2, panX: 2, panY: 0 },
    })
  ).toThrow('placement-geometry');
  expect(() =>
    setSequencePosition(project, 'cam', {
      ...point('a', 1, pair),
      transition: { type: 'shrink', duration: -1 },
    })
  ).toThrow('placement-transition');
  expect(cam.position).toBe(corner);
  expect(cam.positions).toEqual([]);
});

it('exchanges the first grid or column cell with its author and preserves order on removal', () => {
  const frame = {
    ...grid,
    layout: { kind: 'column' as const, partnerIds: ['screen', 'third'], ownerIndex: 2 },
  };
  const sequence = setSequencePosition(project, 'cam', frame);
  const panels = sequencePlacementsAt(sequence, 1);
  expect(panels.find((p) => p.trackId === 'screen')!.placement.x).toBe(0);
  expect(panels.find((p) => p.trackId === 'cam')!.placement.y).toBe(0.5);
  const next = drop(sequence, screen);
  expect(next.tracks[0]!.position.layout).toEqual({
    kind: 'column',
    partnerIds: ['third'],
    ownerIndex: 1,
  });
  expect(sequencePlacementsAt(next, 1).find((p) => p.trackId === 'third')!.placement.x).toBe(0);
  expect(() =>
    setSequencePosition(project, 'cam', { ...frame, layout: { ...frame.layout, ownerIndex: 3 } })
  ).toThrow();
});
