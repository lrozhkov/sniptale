import { hasCameraMediaAt } from '../../../features/video/project/camera/animation';
import type {
  VideoProject,
  VideoProjectVideoClip,
} from '../../../features/video/project/types/model';

export function getFreezeCamera(project: VideoProject, owner: VideoProjectVideoClip, time: number) {
  if (!owner.groupId || owner.linkMode !== 'LINKED') return undefined;
  return project.clips.find(
    (clip): clip is VideoProjectVideoClip =>
      clip.type === 'VIDEO' &&
      clip.groupId === owner.groupId &&
      clip.linkMode === 'LINKED' &&
      clip.startTime <= time &&
      time < clip.startTime + clip.duration &&
      project.tracks.some((track) => track.id === clip.trackId && track.role === 'CAMERA') &&
      hasCameraMediaAt(project, clip, time)
  );
}
