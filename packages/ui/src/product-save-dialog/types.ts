import type { MouseEvent, ReactNode } from 'react';

export interface ProductSaveDialogPresetItem {
  id: string;
  title: ReactNode;
  path: ReactNode;
  selected?: boolean;
}

export interface ProductSaveDialogProps {
  title: ReactNode;
  subtitle: ReactNode;
  closeLabel: string;
  filenameLabel: ReactNode;
  filename: string;
  disabled?: boolean;
  filenamePlaceholder?: string;
  /** Localized Clear name. Omit to retain the existing filename field presentation. */
  filenameClearLabel?: string;
  onFilenameChange: (value: string) => void;
  presetLabel: ReactNode;
  presetCount: ReactNode;
  presetItems: ProductSaveDialogPresetItem[];
  presetsEmptyState?: ReactNode;
  systemFolderLabel: ReactNode;
  systemFolderHint: ReactNode;
  systemFolderSelected?: boolean;
  onChoosePreset: (presetId: string, event: MouseEvent<HTMLButtonElement>) => void;
  onChooseSystemFolder: (event: MouseEvent<HTMLButtonElement>) => void;
  onClose: () => void;
  footer?: ReactNode;
}
