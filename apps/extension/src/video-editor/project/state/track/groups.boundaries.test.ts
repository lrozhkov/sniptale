import { expect, it } from 'vitest';
import { createEmptyVideoProject } from '../../../../features/video/project/factories/creation';
import { getSortedTracks } from '../../../../features/video/project/timeline';
import { VideoTrackKind } from '../../../../features/video/project/types';
import { createProjectTrackStructureActions, createProjectTrackToggleActions } from './groups';
import type { VideoEditorProjectState } from '../contracts';
import { resetVideoEditorProjectHistory } from '../../history';

function createState(): VideoEditorProjectState {
  const project = createEmptyVideoProject('Draft');
  return {
    currentTime: 0,
    project,
    projectHistory: resetVideoEditorProjectHistory(project.id),
    selectedTrackId: project.tracks[0]?.id ?? null,
    selection: { kind: 'scene' },
  } as VideoEditorProjectState;
}

function createMutableState() {
  let state = createState();
  const set = (
    updater:
      | Partial<VideoEditorProjectState>
      | ((state: VideoEditorProjectState) => Partial<VideoEditorProjectState>)
  ) => {
    const nextPatch = typeof updater === 'function' ? updater(state) : updater;
    state = { ...state, ...nextPatch };
  };

  return { getState: () => state, set };
}

it('covers add-track selection and sorted-order move/toggle boundaries', () => {
  const runtime = createMutableState();
  const structure = createProjectTrackStructureActions(runtime.set);
  const toggles = createProjectTrackToggleActions(runtime.set);
  const firstTrackId = getSortedTracks(runtime.getState().project!)[0]!.id;

  structure.addTrack();
  expect(runtime.getState().selection).toEqual({
    kind: 'track',
    trackId: runtime.getState().selectedTrackId,
  });

  structure.moveTrack(firstTrackId, 'up');
  structure.moveTrack('missing', 'down');
  toggles.toggleTrackVisibility('missing');
  toggles.toggleTrackLock('missing');

  expect(runtime.getState().project?.tracks.find((track) => track.id === firstTrackId)?.order).toBe(
    0
  );
  expect(
    runtime.getState().project?.tracks.filter((track) => track.kind === VideoTrackKind.PRIMARY)
      .length
  ).toBeGreaterThan(0);
});

it('moves tracks against normalized visual order rather than raw array position', () => {
  const runtime = createMutableState();
  const structure = createProjectTrackStructureActions(runtime.set);
  const primaryTrackId = runtime
    .getState()
    .project!.tracks.find((track) => track.kind === VideoTrackKind.PRIMARY)!.id;

  structure.addTrack(VideoTrackKind.PRIMARY);
  structure.addTrack(VideoTrackKind.AUDIO);
  structure.moveTrack(primaryTrackId, 'up');

  expect(getSortedTracks(runtime.getState().project!).map((track) => track.kind)).toEqual([
    VideoTrackKind.PRIMARY,
    VideoTrackKind.PRIMARY,
    VideoTrackKind.AUDIO,
  ]);
});

it('protects root tracks while allowing selected extra tracks to fall back to the first remaining track', () => {
  const runtime = createMutableState();
  const structure = createProjectTrackStructureActions(runtime.set);
  const rootPrimaryTrackId = runtime
    .getState()
    .project!.tracks.find((track) => track.kind === VideoTrackKind.PRIMARY)!.id;

  structure.addTrack(VideoTrackKind.PRIMARY);
  const extraOverlayTrackId = runtime.getState().project!.tracks.at(-1)!.id;

  structure.deleteTrack(rootPrimaryTrackId);
  expect(runtime.getState().project?.tracks.some((track) => track.id === rootPrimaryTrackId)).toBe(
    true
  );

  runtime.set({
    selectedTrackId: extraOverlayTrackId,
    selection: { kind: 'track', trackId: extraOverlayTrackId },
  });
  structure.deleteTrack(extraOverlayTrackId);

  expect(runtime.getState().project?.tracks.some((track) => track.id === extraOverlayTrackId)).toBe(
    false
  );
  expect(runtime.getState().selection).toEqual({
    kind: 'track',
    trackId: runtime.getState().project!.tracks[0]!.id,
  });
});

it('stops video movement at audio and skips hidden subtitle rows between video peers', () => {
  const runtime = createMutableState();
  const structure = createProjectTrackStructureActions(runtime.set);
  const root = runtime.getState().project!.tracks[0]!;
  structure.addTrack(VideoTrackKind.SUBTITLE);
  structure.addTrack(VideoTrackKind.PRIMARY);
  const overlayId = runtime.getState().selectedTrackId;
  structure.addTrack(VideoTrackKind.AUDIO);
  const before = runtime.getState().project!;
  structure.moveTrack(root.id, 'down');
  expect(runtime.getState().project).toBe(before);
  structure.moveTrack(root.id, 'up');
  expect(getSortedTracks(runtime.getState().project!).map((track) => track.id)).toEqual([
    root.id,
    before.tracks.find((track) => track.kind === VideoTrackKind.SUBTITLE)!.id,
    overlayId,
    runtime.getState().selectedTrackId,
  ]);
});

it('keeps a locked track when a pending confirmation resolves', () => {
  const runtime = createMutableState();
  const structure = createProjectTrackStructureActions(runtime.set);
  structure.addTrack(VideoTrackKind.AUDIO);
  const id = runtime.getState().selectedTrackId!;
  createProjectTrackToggleActions(runtime.set).toggleTrackLock(id);
  const before = runtime.getState().project;
  structure.deleteTrack(id);
  expect(runtime.getState().project).toBe(before);
});
