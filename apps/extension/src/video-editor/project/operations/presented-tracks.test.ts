import { expect, it } from 'vitest';
import {
  createEmptyVideoProject,
  createVideoProjectTrack,
} from '../../../features/video/project/factories/creation';
import { VideoTrackKind } from '../../../features/video/project/types';
import { getPresentedTracks, isVideoEditorPresentedTrack } from './presented-tracks';

it('keeps persisted subtitle tracks outside the editor presentation surface', () => {
  expect(
    isVideoEditorPresentedTrack(
      createVideoProjectTrack('Legacy subtitles', 1, VideoTrackKind.SUBTITLE)
    )
  ).toBe(false);
  expect(
    isVideoEditorPresentedTrack(createVideoProjectTrack('Video', 2, VideoTrackKind.PRIMARY))
  ).toBe(true);
});

it('presents interleaved old projects without changing visual composition or source order', () => {
  const project = createEmptyVideoProject('Legacy');
  const top = createVideoProjectTrack('Top', -3, VideoTrackKind.PRIMARY);
  const audio = createVideoProjectTrack('Music', -2, VideoTrackKind.AUDIO);
  const legacy = createVideoProjectTrack('Words', -1, VideoTrackKind.SUBTITLE);
  const root = project.tracks[0]!;
  project.tracks.push(audio, top, legacy);
  expect(getPresentedTracks(project)).toEqual([top, root, audio]);
  expect(project.tracks).toEqual([root, audio, top, legacy]);
  expect(project.tracks.map((track) => track.order)).toEqual([1, -2, -3, -1]);
});
