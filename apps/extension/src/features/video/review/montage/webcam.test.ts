import { expect, it } from 'vitest';
import { DEFAULT_CAMERA_APPEARANCE } from '../../project/camera/appearance';
import { sequenceFixture } from './test-support';
import { moveWebcamWindow, screenSequence, webcamAt, webcamLayoutFor, webcamTrack } from './webcam';

it('keeps the source and its previous layout when moving and disabling the webcam', () => {
  const base = sequenceFixture();
  const screen = base.tracks[0]!;
  const placement = { x: 0.6, y: 0.6, width: 0.3, height: 0.3 };
  const webcam = webcamLayoutFor({
    placement,
    appearance: DEFAULT_CAMERA_APPEARANCE,
    mirrored: true,
  });
  const camera = {
    ...screen,
    id: 'webcam',
    clips: screen.clips.map((c) => ({ ...c, id: 'camera-' + c.id })),
    webcam,
  };
  const project = { ...base, tracks: [screen, camera] };
  expect(screenSequence(project).tracks).toEqual([screen]);
  expect(project.tracks).toHaveLength(2);
  expect(webcamTrack(camera).clips).toBe(camera.clips);
  const moved = moveWebcamWindow(webcam, undefined, { ...placement, x: 0.1 });
  expect(webcamAt(moved, 1).placement.x).toBeCloseTo(0.1);
  expect(webcamAt(webcam, 1).placement).toEqual(placement);
  const disabled = { ...camera, webcam: { ...moved, enabled: false } };
  expect(webcamTrack(disabled).position).toBe(screen.position);
  expect(screenSequence({ ...project, tracks: [screen, disabled] }).tracks).toEqual([
    screen,
    disabled,
  ]);
});

import { compositionOf } from './composition';
import { preserveWebcamItems } from './webcam';
it('interpolates keyed webcam visibility and preserves detached items during scene edits', () => {
  const base = sequenceFixture();
  const placement = { x: 0.6, y: 0.6, width: 0.3, height: 0.3 };
  const webcam = webcamLayoutFor({
    placement,
    appearance: DEFAULT_CAMERA_APPEARANCE,
    mirrored: false,
  });
  const transition = { type: 'ease-in-out' as const, duration: 1 };
  const point = { ...webcam.position, id: 'pose', time: 2, transition };
  webcam.positions = [
    point,
    { ...point, id: 'hide', time: 4, cameraHidden: true },
    { ...point, id: 'show', time: 6, layout: { kind: 'full' } },
  ];
  const moved = moveWebcamWindow(webcam, point.id, { ...placement, x: 0.1 });
  expect(webcamAt(moved, 2).placement.x).toBeCloseTo(0.1);
  expect(webcamAt(moved, 3.5).opacity).toBeCloseTo(0.5);
  expect(webcamAt(moved, 5.5).placement.width).toBe(1);
  const camera = { ...base.tracks[0]!, id: 'webcam', webcam };
  const item = { id: camera.id, position: webcam.position };
  const initial = { ...compositionOf(base).initial, items: [item] };
  const key = { ...initial, id: 'scene', time: 3, transition };
  const composition = { initial, points: [key] };
  const project = { ...base, tracks: [...base.tracks, camera], composition };
  const edited = { initial: { ...initial, items: [] }, points: [{ ...key, items: [] }] };
  expect(preserveWebcamItems(project, edited)).toEqual(composition);
  expect(preserveWebcamItems(project, composition)).toEqual(composition);
  expect(preserveWebcamItems(base, edited)).toBe(edited);
});
