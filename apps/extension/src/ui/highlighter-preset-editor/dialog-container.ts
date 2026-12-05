import type { ComponentType, CSSProperties, ReactNode } from 'react';

interface PresetEditorDialogContainerControls {
  requestClose: () => void;
}

export interface PresetEditorDialogContainerProps {
  children: ReactNode | ((controls: PresetEditorDialogContainerControls) => ReactNode);
  closeDisabled?: boolean;
  dialogClassName?: string;
  hasUnsavedChanges?: boolean;
  maxHeight?: CSSProperties['maxHeight'];
  maxWidth?: CSSProperties['maxWidth'];
  onClose: () => void;
  title: ReactNode;
  width?: CSSProperties['width'];
}

export type PresetEditorDialogContainer = ComponentType<PresetEditorDialogContainerProps>;
