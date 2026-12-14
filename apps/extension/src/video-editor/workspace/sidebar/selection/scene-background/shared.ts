import type { VideoProjectSceneBackground } from '../../../../../features/video/project/types';
import type { WorkspaceSidebarSelectionPanelProps } from '../../contracts/selection-panel';

export type SceneBackground = VideoProjectSceneBackground;
export type GradientSceneBackground = Extract<SceneBackground, { kind: 'gradient' }>;
type PreviewSceneBackground = WorkspaceSidebarSelectionPanelProps['onPreviewSceneBackground'];
type RememberRecentColor = WorkspaceSidebarSelectionPanelProps['onRememberRecentColor'];
type SetSceneBackground = WorkspaceSidebarSelectionPanelProps['onSetSceneBackground'];

export interface SceneBackgroundFieldProps {
  windowLayout?:
    | import('../../../../../features/video/project/scene/window-motion').WindowLayout
    | undefined;
  currentTime?: number | undefined;
  onImportImage?: WorkspaceSidebarSelectionPanelProps['onImportImage'];
  imageAssets: WorkspaceSidebarSelectionPanelProps['project']['assets'];
  onPreviewSceneBackground: PreviewSceneBackground;
  onRememberRecentColor: RememberRecentColor;
  onResetSceneBackgroundPreview: WorkspaceSidebarSelectionPanelProps['onResetSceneBackgroundPreview'];
  onSetSceneBackground: SetSceneBackground;
  recentColors: WorkspaceSidebarSelectionPanelProps['recentColors'];
  sceneBackground: SceneBackground;
}

export { SCENE_BACKGROUND_PALETTE } from '../../../../../ui/workspace-color-palettes';
