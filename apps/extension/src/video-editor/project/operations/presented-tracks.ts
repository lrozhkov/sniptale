import { getSortedTracks } from '../../../features/video/project/timeline';
import {
  VideoTrackKind,
  type VideoProject,
  type VideoProjectClip,
  type VideoProjectTrack,
} from '../../../features/video/project/types';

/** Keeps legacy subtitle data persisted while excluding its retired editor capability. */
export function isVideoEditorPresentedTrack(track: VideoProjectTrack): boolean {
  return track.kind !== VideoTrackKind.SUBTITLE;
}

export function isVideoEditorPresentedClip(
  project: Pick<VideoProject, 'tracks'>,
  clip: Pick<VideoProjectClip, 'trackId'>
): boolean {
  const track = project.tracks.find((candidate) => candidate.id === clip.trackId);
  return track !== undefined && isVideoEditorPresentedTrack(track);
}

/** Preserve composition order within video, including cameras and imported layers. */
export function getPresentedTracks(project: VideoProject): VideoProjectTrack[] {
  const tracks = getSortedTracks(project);
  return [
    ...tracks.filter((track) => track.kind === VideoTrackKind.PRIMARY),
    ...tracks.filter((track) => track.kind === VideoTrackKind.AUDIO),
  ];
}
