import { useMemo } from 'react';

import {
  buildBorderPresetPreviewStyle,
  createBorderPresetDraftSnapshot,
  getInitialBorderPresetDraftSnapshot,
} from '../state/helpers';
import { useAppLocale } from '../../../platform/i18n';
import { useBorderPresetDraftState } from './draft-state';
import { useBorderPresetInitialization } from './initialization';
import { useBorderPresetResize } from './resize';
import { getBorderPresetCssValidation } from './validation';
import { useBorderPresetSaveHandler } from './save-handler';
import { useBorderPresetUpdatePadding } from './update-padding';
import type { BorderPresetEditorProps } from './types';

export function useBorderPresetEditorState({ isOpen, onSave, preset }: BorderPresetEditorProps) {
  const locale = useAppLocale();
  const { draft, setters } = useBorderPresetDraftState();
  useBorderPresetInitialization(
    preset === undefined ? { isOpen, setters } : { isOpen, preset, setters }
  );

  const cssValidation = useMemo(
    () => getBorderPresetCssValidation(draft.customCss),
    [draft.customCss]
  );

  const initialSnapshot = useMemo(
    () => getInitialBorderPresetDraftSnapshot(preset, locale),
    [locale, preset]
  );
  const currentSnapshot = createBorderPresetDraftSnapshot(draft);

  return {
    ...draft,
    cssError: cssValidation.cssError,
    handleResizeStart: useBorderPresetResize({ ...draft, isOpen }),
    handleSave: useBorderPresetSaveHandler(
      preset === undefined
        ? {
            cssValidation,
            draft,
            onSave,
          }
        : {
            cssValidation,
            draft,
            onSave,
            preset,
          }
    ),
    hasBlockedProps: cssValidation.hasBlockedProps,
    hasUnsavedChanges: currentSnapshot !== initialSnapshot,
    previewStyle: buildBorderPresetPreviewStyle(draft),
    updatePadding: useBorderPresetUpdatePadding(draft.setPadding),
  };
}

export type { BorderPresetEditorProps } from './types';
