import { VideoClipLinkMode } from '../../../../features/video/project/types';
import { translate } from '../../../../platform/i18n';
import type {
  ProjectLifecyclePort,
  TimelineEditingPort,
} from '../../../contracts/controller-store';

type TimelineTrackStore = TimelineEditingPort & Pick<ProjectLifecyclePort, 'project'>;
import type { VideoEditorWorkspaceState } from '../workspace-state';

export function requestTrackDeletion(
  store: Pick<TimelineTrackStore, 'project' | 'deleteTrack'>,
  workspace: Pick<VideoEditorWorkspaceState, 'confirm'>,
  trackId: string
) {
  const project = store.project;
  if (!project) {
    return;
  }

  const track = project.tracks.find((item) => item.id === trackId);
  if (!track || track.locked || track.isRoot) {
    return;
  }

  const clips = project.clips.filter((clip) => clip.trackId === trackId);
  const links = new Set(
    clips.flatMap((clip) =>
      clip.linkMode === VideoClipLinkMode.LINKED && clip.groupId ? [clip.groupId] : []
    )
  );
  void workspace.confirm
    .request({
      cancelText: translate('common.actions.cancel'),
      confirmText: translate('common.actions.delete'),
      message:
        clips.length > 0
          ? translate('videoEditor.timeline.deleteTrackWithClipsConfirm')
              .replace('{clips}', String(clips.length))
              .replace('{links}', String(links.size))
          : translate('videoEditor.timeline.deleteTrackConfirm'),
      title: `${translate('videoEditor.timeline.deleteTrackTitle')} · ${track.name}`,
    })
    .then((confirmed) => {
      if (confirmed) {
        store.deleteTrack(trackId);
      }
    });
}

export function createTimelineTrackActions(
  store: TimelineTrackStore,
  workspace: Pick<VideoEditorWorkspaceState, 'confirm'>
) {
  return {
    onAddTrackLogicalLane: store.addTrackLogicalLane,
    onDeleteTrack: (trackId: string) => requestTrackDeletion(store, workspace, trackId),
    onMoveTrack: store.moveTrack,
    onToggleTrackLock: store.toggleTrackLock,
    onToggleTrackVisibility: store.toggleTrackVisibility,
  };
}
