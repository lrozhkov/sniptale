import { createProject, createVideoClip, createTrack } from '../timeline/project-meta.test.helpers';
import { bindMotionRegionToClip } from './source-binding';
import { resolveActiveSpatialMotionRegions, resolveMotionConnectionSource } from './index';
import { createQuickEditBorder, createQuickEditSpotlight } from '../scene/focus-appearance';
import { describe, expect, it } from 'vitest';
import { createEmptyVideoProject } from '../factories/creation';
import { createVideoProjectMotionRegion } from './index';
import { constrainMotionTiming, getMotionInsertionRange } from './placement';

function fixture() {
  const project = createEmptyVideoProject('Placement');
  project.duration = 12;
  const first = { ...createVideoProjectMotionRegion(project, 2), duration: 2 };
  const second = { ...createVideoProjectMotionRegion(project, 7), duration: 2 };
  project.motionRegions = [first, second];
  return { project, first, second };
}

describe('zoom placement', () => {
  it('uses half-open occupied intervals and fits insertion to the next neighbour', () => {
    const { project } = fixture();
    expect(getMotionInsertionRange(project, 2)).toBeNull();
    expect(getMotionInsertionRange(project, 3)).toBeNull();
    expect(getMotionInsertionRange(project, 4)).toEqual({ startTime: 4, duration: 3 });
    expect(getMotionInsertionRange(project, 12)).toBeNull();
  });

  it('reserves the whole framing connection', () => {
    const { project, first, second } = fixture();
    second.incomingConnection = { fromRegionId: first.id, easing: first.easing };
    expect(getMotionInsertionRange(project, 4)).toBeNull();
    expect(getMotionInsertionRange(project, 6)).toBeNull();
    expect(getMotionInsertionRange(project, 9)).toEqual({ startTime: 9, duration: 3 });
  });

  it('stops movement at neighbours even when the pointer jumps beyond them', () => {
    const { project, first, second } = fixture();
    expect(constrainMotionTiming(project, first, { startTime: 10, duration: 2 }, true)).toEqual({
      startTime: 5,
      duration: 2,
    });
    expect(constrainMotionTiming(project, second, { startTime: 0, duration: 2 }, true)).toEqual({
      startTime: 4,
      duration: 2,
    });
  });

  it('clamps both resize edges without consuming a neighbouring zoom', () => {
    const { project, first, second } = fixture();
    expect(constrainMotionTiming(project, first, { startTime: 2, duration: 10 }, false)).toEqual({
      startTime: 2,
      duration: 5,
    });
    expect(constrainMotionTiming(project, second, { startTime: 0, duration: 9 }, false)).toEqual({
      startTime: 4,
      duration: 5,
    });
  });

  it('lets a connected zoom move within its own connection', () => {
    const { project, first, second } = fixture();
    second.incomingConnection = { fromRegionId: first.id, easing: first.easing };
    expect(constrainMotionTiming(project, second, { startTime: 5, duration: 2 }, true)).toEqual({
      startTime: 5,
      duration: 2,
    });
  });
});

it('keeps camera occupancy independent from border ranges', () => {
  const { project, first, second } = fixture();
  const border = { ...first, border: createQuickEditBorder(), borderTarget: 'viewport' as const };
  project.motionRegions = [border, second];
  expect.soft(getMotionInsertionRange(project, 3)).toEqual({ startTime: 3, duration: 4 });
  expect
    .soft(constrainMotionTiming(project, second, { startTime: 0, duration: 2 }, true))
    .toEqual({ startTime: 0, duration: 2 });
  expect
    .soft(constrainMotionTiming(project, second, { startTime: 0, duration: 9 }, false))
    .toEqual({ startTime: 0, duration: 9 });
  expect
    .soft(constrainMotionTiming(project, border, { startTime: 10, duration: 2 }, true))
    .toEqual({ startTime: 10, duration: 2 });
  expect
    .soft(constrainMotionTiming(project, border, { startTime: 2, duration: 10 }, false))
    .toEqual({ startTime: 2, duration: 10 });
});

it('moves and resizes spotlight intervals independently of camera occupancy and linked gaps', () => {
  const { project, first, second } = fixture();
  const spotlight = {
    ...first,
    id: 'spotlight',
    spotlight: createQuickEditSpotlight(),
    spotlightTarget: 'viewport' as const,
  };
  const destination = {
    ...spotlight,
    id: 'spotlight-target',
    startTime: 10,
    incomingConnection: { fromRegionId: spotlight.id, easing: spotlight.easing },
  };
  project.motionRegions = [first, second, spotlight, destination];
  expect(constrainMotionTiming(project, spotlight, { startTime: 10, duration: 2 }, true)).toEqual({
    startTime: 10,
    duration: 2,
  });
  expect(constrainMotionTiming(project, spotlight, { startTime: 2, duration: 10 }, false)).toEqual({
    startTime: 2,
    duration: 10,
  });
  expect(getMotionInsertionRange(project, 5)).toEqual({ startTime: 5, duration: 2 });
});

it.each([false, true])(
  'isolates movement, resizing and connections between video instances (3D %s)',
  (spatial) => {
    const first = createVideoClip({ id: 'one', trackId: 'v1' });
    const second = createVideoClip({ id: 'two', trackId: 'v2' });
    const project = createProject([first, second], [createTrack('v1', 0), createTrack('v2', 1)]);
    const make = (clip: typeof first, time: number) =>
      bindMotionRegionToClip(
        {
          ...createVideoProjectMotionRegion(project, time),
          ...(spatial ? { effect: '3d' as const } : {}),
          duration: 1,
        },
        clip,
        'source-window'
      );
    const source = make(first, 0);
    const other = make(second, 2);
    const destination = make(first, 5);
    destination.incomingConnection = { fromRegionId: other.id, easing: other.easing };
    project.motionRegions = [source, other, destination];
    expect(resolveMotionConnectionSource(project, destination)).toBeNull();
    destination.incomingConnection.fromRegionId = source.id;
    expect(resolveMotionConnectionSource(project, destination)).toBe(source);
    expect(getMotionInsertionRange(project, 3, first.id, spatial)).toBeNull();
    expect(getMotionInsertionRange(project, 3, second.id, spatial)).toEqual({
      startTime: 3,
      duration: 5,
    });
    expect(constrainMotionTiming(project, other, { startTime: 0, duration: 1 }, true)).toEqual({
      startTime: 0,
      duration: 1,
    });
    expect(constrainMotionTiming(project, other, { startTime: 0, duration: 12 }, false)).toEqual({
      startTime: 0,
      duration: 8,
    });
    if (spatial) expect(resolveActiveSpatialMotionRegions(project)).toEqual(project.motionRegions);
  }
);

import { projectMotionSourcePhases } from './source-binding';
it('keeps a copied zoom from taking over a linked gap or blocking a new edit', () => {
  const { project, first, second } = fixture();
  second.incomingConnection = { fromRegionId: first.id, easing: first.easing };
  const copy = {
    ...first,
    startTime: 5,
    id: 'copy',
    duration: 1,
    overlapPolicy: 'suppress' as const,
  };
  project.motionRegions!.push(copy);
  expect(projectMotionSourcePhases(project).motionRegions).toEqual([first, second]);
  expect(getMotionInsertionRange(project, 4.5)).toBeNull();
  const free = {
    ...project,
    motionRegions: [first, { ...copy, startTime: 3, duration: 2 }],
  };
  expect(getMotionInsertionRange(free, 4.5)).toEqual({ startTime: 4.5, duration: 7.5 });
});

it('reserves an active copy only for the same source instance, in author order', () => {
  const first = createVideoClip({ id: 'one', trackId: 'v1' });
  const second = createVideoClip({ id: 'two', trackId: 'v2' });
  const project = createProject([first, second], [createTrack('v1', 0), createTrack('v2', 1)]);
  const a = bindMotionRegionToClip(
    { ...createVideoProjectMotionRegion(project, 1), overlapPolicy: 'suppress' },
    first,
    'source-window'
  );
  const b = bindMotionRegionToClip({ ...a, id: 'b' }, second, 'source-window');
  const blocked = { ...a, id: 'blocked', startTime: 1.5 };
  project.motionRegions = [a, b, blocked];
  expect(projectMotionSourcePhases(project).motionRegions).toEqual([a, b]);
});
