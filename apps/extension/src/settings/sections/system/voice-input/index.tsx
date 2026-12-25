import { useEffect } from 'react';
import { translate } from '../../../../platform/i18n';
import { SettingsGroup, settingsSectionClassName } from '../../../section-surface';
import { settingsErrorClassName } from '../../../section-surface/classes';
import { VoiceInputSettingsContent, VoiceInputPreferencesPanel } from './content';
import { VoiceModelPreferences } from './model-preferences';
import { useMicrophoneCapability } from './use-microphone-capability';
import { useVoiceInputSettings, useEditorVoiceSettings } from './use-voice-input';

function BrowserVoiceSettings() {
  return <VoiceInputSettingsContent {...useVoiceInputSettings()} />;
}
function EditorVoiceSettings() {
  const controller = useEditorVoiceSettings();
  const {
    state,
    actions: { refresh },
  } = useMicrophoneCapability();
  useEffect(() => {
    void refresh();
  }, [refresh]);
  return (
    <section className={settingsSectionClassName}>
      <SettingsGroup>
        <VoiceModelPreferences controller={controller} disabled={controller.preferences.saving} />
        {controller.error && (
          <p role="alert" className={`max-w-[600px] ${settingsErrorClassName}`}>
            {translate('settings.voiceInput.modelsError')}
          </p>
        )}
        {controller.preferences.enabled && (
          <>
            <VoiceInputPreferencesPanel
              active={false}
              controller={{
                preferences: controller.preferences,
                status: {
                  microphones: state.devices,
                  microphonesLoading: state.loading,
                  checking: false,
                  installing: false,
                },
              }}
            />
            <p className="px-2 text-xs text-[var(--sniptale-color-text-secondary)]">
              {translate('settings.voiceInput.audioDisclosure')}{' '}
              {controller.preferences.correction.enabled &&
                translate('settings.voiceInput.textDisclosure')}
            </p>
          </>
        )}
      </SettingsGroup>
    </section>
  );
}
export function VoiceInputSettingsSection() {
  return import.meta.env.MODE === 'standalone' ? <EditorVoiceSettings /> : <BrowserVoiceSettings />;
}
