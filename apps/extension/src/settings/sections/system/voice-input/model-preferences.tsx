import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { AIModelSelector } from '../../../../features/ai/model-selector';
import { CompactSegmentedSelector } from '../../../../ui/compact-inspector-controls/control-renderers';
import { translate } from '../../../../platform/i18n';
import {
  SettingsControlRow,
  SettingsStateChoice,
  settingsCompactWorkbenchClassName,
} from '../../../section-surface';
import { SettingsDraftTextarea } from '../../../section-surface/draft-textarea';
import type { VoiceInputSettingsController } from './controller-contract';

export function VoiceModelPreferences({
  controller,
  disabled,
}: {
  controller: Pick<VoiceInputSettingsController, 'models' | 'preferences'>;
  disabled: boolean;
}) {
  const standalone = import.meta.env.MODE === 'standalone';
  const preferences = controller.preferences;
  const models = controller.models;
  return (
    <div
      className={`${settingsCompactWorkbenchClassName} space-y-1`}
      aria-busy={preferences.saving || models.promptSaving}
    >
      <SettingsControlRow label={translate('settings.voiceInput.backendLabel')}>
        <div data-ui="settings.voice.backend">
          <CompactSegmentedSelector
            ariaLabel={translate('settings.voiceInput.backendLabel')}
            columns={standalone ? 2 : 3}
            options={[
              {
                value: 'off',
                label: translate('settings.voiceInput.backendOff'),
                disabled: preferences.saving,
              },
              ...(standalone
                ? []
                : [
                    {
                      value: 'browser' as const,
                      label: translate('settings.voiceInput.backendBrowser'),
                      disabled,
                    },
                  ]),
              { value: 'model', label: translate('settings.voiceInput.backendModel'), disabled },
            ]}
            value={preferences.enabled === false ? 'off' : preferences.backend}
            onChange={(value) => {
              void preferences.setBackend(value);
            }}
          />
        </div>
      </SettingsControlRow>
      {preferences.enabled !== false && preferences.backend === 'model' ? (
        <>
          <SettingsControlRow label={translate('settings.voiceInput.transcriptionModel')}>
            <div data-ui="settings.voice.transcription-model">
              <AIModelSelector
                loading={models.loading}
                models={models.transcription.models}
                providers={models.transcription.providers}
                selectedModelId={models.transcriptionSelectionId}
                onOpen={() => void models.refresh()}
                disabled={
                  disabled ||
                  (models.loading && !models.transcription.models.length) ||
                  models.promptSaving
                }
                onSelect={(id) => {
                  void models.selectTranscription(id);
                }}
              />
              {models.transcriptionUnavailable && (
                <p role="alert" className="break-words text-xs text-[var(--sniptale-color-danger)]">
                  {translate('aiModal.modelSelectionUnavailable')}{' '}
                  {preferences.transcription?.approvedModelCode}
                </p>
              )}
              {models.error ||
              models.transcriptionUnavailable ||
              models.correctionUnavailable ||
              !models.transcription.models.length ||
              (preferences.correction.enabled && !models.correction.models.length) ? (
                <div className="grid justify-items-start gap-2 pt-1">
                  {models.error && (
                    <p role="alert" className="text-xs text-[var(--sniptale-color-danger)]">
                      {translate('settings.voiceInput.modelsError')}
                    </p>
                  )}
                  <ProductActionButton
                    compact
                    tone="secondary"
                    className="w-fit"
                    disabled={models.loading || models.promptSaving}
                    onClick={() => {
                      void models.refresh();
                    }}
                  >
                    {translate('settings.voiceInput.reloadModels')}
                  </ProductActionButton>
                </div>
              ) : null}
            </div>
          </SettingsControlRow>

          <div data-ui="settings.voice.correction">
            <SettingsStateChoice
              label={translate('settings.voiceInput.correctionLabel')}
              value={preferences.correction.enabled}
              disabled={disabled}
              onChange={(next) => {
                void preferences.setCorrectionEnabled(next);
              }}
            />
          </div>
          {preferences.correction.enabled ? (
            <>
              <SettingsControlRow indented label={translate('settings.voiceInput.correctionModel')}>
                <div data-ui="settings.voice.correction-model">
                  <AIModelSelector
                    loading={models.loading}
                    models={models.correction.models}
                    providers={models.correction.providers}
                    selectedModelId={models.correctionSelectionId}
                    onOpen={() => void models.refresh()}
                    disabled={
                      disabled ||
                      (models.loading && !models.correction.models.length) ||
                      models.promptSaving
                    }
                    onSelect={(id) => {
                      void models.selectCorrection(id);
                    }}
                  />
                  {models.correctionUnavailable && (
                    <p
                      role="alert"
                      className="break-words text-xs text-[var(--sniptale-color-danger)]"
                    >
                      {translate('aiModal.modelSelectionUnavailable')}{' '}
                      {preferences.correction.model?.approvedModelCode}
                    </p>
                  )}
                </div>
              </SettingsControlRow>
              <VoiceCorrectionPrompt models={models} disabled={disabled} />
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

function VoiceCorrectionPrompt({
  models,
  disabled,
}: {
  models: VoiceInputSettingsController['models'];
  disabled: boolean;
}) {
  return (
    <div className="grid max-w-[600px] gap-1.5 pl-5 pt-1">
      <span
        id="voice-correction-prompt-label"
        className="text-[12px] text-[var(--sniptale-color-text-secondary)]"
      >
        {translate('settings.voiceInput.correctionPrompt')}
      </span>
      <SettingsDraftTextarea
        label={translate('settings.voiceInput.correctionPrompt')}
        data-ui="settings.voice.correction-prompt"
        aria-labelledby="voice-correction-prompt-label"
        value={models.prompt}
        maxLength={10000}
        rows={3}
        disabled={
          disabled || (models.loading && !models.correction.models.length) || models.promptSaving
        }
        placeholder={translate('settings.voiceInput.correctionPromptPlaceholder')}
        onChange={(event) => models.setPrompt(event.currentTarget.value)}
      />
      <div className="flex flex-wrap gap-2">
        <ProductActionButton
          compact
          tone={models.promptDirty ? 'primary' : 'secondary'}
          data-ui="settings.voice.prompt-save"
          disabled={disabled || models.loading || models.promptSaving || !models.promptDirty}
          onClick={() => {
            void models.savePrompt();
          }}
        >
          {translate('settings.voiceInput.savePrompt')}
        </ProductActionButton>
        <ProductActionButton
          compact
          tone="secondary"
          data-ui="settings.voice.prompt-reset"
          disabled={
            disabled || (models.loading && !models.correction.models.length) || models.promptSaving
          }
          onClick={() => {
            void models.resetPrompt();
          }}
        >
          {translate('settings.voiceInput.resetPrompt')}
        </ProductActionButton>
      </div>
    </div>
  );
}
