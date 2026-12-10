import { translate } from '../../../../../platform/i18n';
import { createLogger } from '@sniptale/platform/observability/logger';
import { toast } from '@sniptale/ui/product-feedback/toast-service';
import type {
  BlurSettings,
  EffectMode,
  FocusSettings,
} from '../../../../../features/highlighter/contracts';
import {
  saveDefaultBlurSettings,
  saveDefaultEffectMode,
  saveDefaultFocusSettings,
  setBorderPresetEnabled,
  setDefaultBorderPreset,
} from '../../../../../composition/persistence/highlighter';
import {
  reconcileCurrentHighlighterSettings,
  runQueuedHighlighterMutation,
  type HighlighterSettingsPersistenceState,
} from './persistence';

type HighlighterSettingsActionsState = HighlighterSettingsPersistenceState;
const logger = createLogger({ namespace: 'SettingsHighlighter' });

async function runSettingsMutation(
  state: HighlighterSettingsActionsState,
  mutation: () => Promise<boolean | void>
): Promise<boolean> {
  try {
    return (await runQueuedHighlighterMutation(state, mutation))?.applied ?? false;
  } catch (error) {
    logger.error('Failed to save highlighter settings mutation', error);
    toast.error(
      `${translate('common.states.error')}${translate('highlighter.section.saveErrorSuffix')}`
    );
    return false;
  }
}

function createTogglePresetEnabledHandler(state: HighlighterSettingsActionsState) {
  return async (presetId: string) => {
    const preset = reconcileCurrentHighlighterSettings(state)?.borderPresets.find(
      (item) => item.id === presetId
    );
    if (!preset) return;
    const nextEnabled = preset.enabled === false;
    await runSettingsMutation(state, () => setBorderPresetEnabled(presetId, nextEnabled));
  };
}

export function createHighlighterSettingsActions(state: HighlighterSettingsActionsState) {
  return {
    handleSetDefaultPreset: async (presetId: string) => {
      await runSettingsMutation(state, () => setDefaultBorderPreset(presetId));
    },
    handleUpdateBlurSettings: async (blurSettings: BlurSettings) => {
      await runSettingsMutation(state, () => saveDefaultBlurSettings(blurSettings));
    },
    handleUpdateDefaultEffectMode: async (effectMode: EffectMode) => {
      await runSettingsMutation(state, () => saveDefaultEffectMode(effectMode));
    },
    handleUpdateFocusSettings: async (focusSettings: FocusSettings) => {
      await runSettingsMutation(state, () => saveDefaultFocusSettings(focusSettings));
    },
    handleTogglePresetEnabled: createTogglePresetEnabledHandler(state),
  };
}
