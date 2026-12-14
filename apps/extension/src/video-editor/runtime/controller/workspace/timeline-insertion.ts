import type { VideoProjectActionPreset } from '../../../../features/video/project/types';
import type { VideoEditorActionHandlers } from '../../commands';
import type { VideoBlockKind } from '../../../../features/video/project/types/index';
import type {
  AnnotationEditingPort,
  ProjectLifecyclePort,
  TimelineEditingPort,
} from '../../../contracts/controller-store';
import { translate } from '../../../../platform/i18n';

export function createWorkspaceTimelineInsertionActions(
  store: Pick<
    AnnotationEditingPort,
    'addTextOverlay' | 'addSubtitleOverlay' | 'addAnnotationOverlay'
  > &
    Pick<TimelineEditingPort, 'addTrack' | 'addVideoBlock'> &
    Pick<ProjectLifecyclePort, 'setError'>,
  actions: Pick<
    VideoEditorActionHandlers,
    'handleImportAudio' | 'handleImportImage' | 'handleImportVideo'
  >,
  projectUpdaters: {
    addActionEvent: (preset: VideoProjectActionPreset) => void;
    addMotionRegion: import('../contracts/insertion').VideoEditorInsertionActions['onAddMotionRegion'];
    enableCursorTrack: () => void;
  }
) {
  return {
    onAddActionEvent: projectUpdaters.addActionEvent,
    onAddAnnotationOverlay: store.addAnnotationOverlay,
    onAddMotionRegion: projectUpdaters.addMotionRegion,
    onAddVideoBlock: (blockKind: VideoBlockKind) => store.addVideoBlock(blockKind),
    onAddSubtitleOverlay: () => store.addSubtitleOverlay(),
    onAddTextOverlay: () => store.addTextOverlay(),
    onAddTrack: store.addTrack,
    onEnableCursorTrack: projectUpdaters.enableCursorTrack,
    onImport: {
      audio: actions.handleImportAudio,
      image: actions.handleImportImage,
      video: actions.handleImportVideo,
    },
    onUnsupportedFileDrop: () =>
      store.setError(translate('videoEditor.timeline.fileDropUnsupported')),
  };
}
