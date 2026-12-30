import { useEffect } from 'react';
import { isLibraryFont } from '@sniptale/runtime-contracts/validation/text';
import {
  createDefaultDrawingToolDefaults,
  synchronizeDrawingToolPreferences,
  type DrawingToolDefaults,
} from '../../features/drawing/public';
import { showToast } from '@sniptale/ui/product-feedback/toast-service';
import { translate } from '../../platform/i18n';
import {
  loadDrawingToolPreferences,
  saveDrawingToolPreferences,
  subscribeToDrawingToolPreferences,
} from '../../composition/persistence/drawing-palette/tool-preferences';
import { useEditorStore } from '../state/useEditorStore';

function getEditorDrawingToolDefaults(
  sharedFont: DrawingToolDefaults['text']['fontFamily']
): DrawingToolDefaults {
  const settings = useEditorStore.getState().toolSettings;
  return {
    simplify: settings.simplify,
    pencil: settings.pencil,
    marker: settings.marker,
    shape: settings.shape,
    arrow: settings.arrow,
    blur: settings.blur,
    text: { ...settings.text, fontFamily: sharedFont },
  };
}

export function synchronizeEditorDrawingPreferences(): () => void {
  // Site tools share quick preferences. A library choice is local to this editor session.
  let sharedFont = createDefaultDrawingToolDefaults().text.fontFamily;
  return synchronizeDrawingToolPreferences({
    getDefaults: () => {
      const { fontFamily } = useEditorStore.getState().toolSettings.text;
      if (!isLibraryFont(fontFamily)) sharedFont = fontFamily;
      return getEditorDrawingToolDefaults(sharedFont);
    },
    load: loadDrawingToolPreferences,
    reportSaveFailure: () =>
      showToast(translate('content.toolbar.drawingPreferencesSaveError'), 'error'),
    save: saveDrawingToolPreferences,
    setDefaults: (defaults) => {
      const store = useEditorStore.getState();
      const { fontFamily } = store.toolSettings.text;
      sharedFont = defaults.text.fontFamily;
      store.replaceDrawingToolSettings(
        isLibraryFont(fontFamily)
          ? { ...defaults, text: { ...defaults.text, fontFamily } }
          : defaults
      );
    },
    subscribeAuthoritative: subscribeToDrawingToolPreferences,
    subscribeDefaults: (listener) =>
      useEditorStore.subscribe((state, previous) => {
        if (state.toolSettings !== previous.toolSettings) listener();
      }),
  });
}

export function useEditorDrawingPreferencesSynchronization(): void {
  useEffect(() => synchronizeEditorDrawingPreferences(), []);
}
