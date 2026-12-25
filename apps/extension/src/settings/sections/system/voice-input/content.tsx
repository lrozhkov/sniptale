import { settingsInsetSurfaceClassName } from '../../../section-surface/classes';
import { useState } from 'react';
import { getVoiceInputProviderErrorKey } from '../../../../composition/voice-input/provider-error-copy';
import { ProductModalBody } from '@sniptale/ui/product-modal';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { AlertCircle, Download, History, Mic, Square } from 'lucide-react';
import { AudioAmplitudeBars } from '@sniptale/ui/audio-amplitude-bars';
import { ProductSelect } from '@sniptale/ui/product-form-controls';
import { usePushToTalk } from '@sniptale/ui/voice-input/use-push-to-talk';
import { translate, type TranslationKey } from '../../../../platform/i18n';
import {
  settingsCompactWorkbenchClassName,
  SettingsControlRow,
  SettingsEditorDialog,
  SettingsGroup,
  settingsSectionClassName,
} from '../../../section-surface';
import { SettingsDraftTextarea } from '../../../section-surface/draft-textarea';
import { InformationDisclosure } from '../../../../ui/compact-inspector-controls/disclosure';
import { VoiceModelPreferences } from './model-preferences';
import { VoiceInputHistoryPanel } from './history';
import type { VoiceInputSettingsController } from './controller-contract';

function statusKey(value: string): TranslationKey {
  const keys: Record<string, TranslationKey> = {
    standard: 'settings.voiceInput.statusStandard',
    prefixed: 'settings.voiceInput.statusPrefixed',
    unsupported: 'settings.voiceInput.statusUnsupported',
    granted: 'settings.voiceInput.statusGranted',
    prompt: 'settings.voiceInput.statusPrompt',
    denied: 'settings.voiceInput.statusDenied',
    'no-device': 'settings.voiceInput.statusNoDevice',
    'device-busy': 'settings.voiceInput.statusDeviceBusy',
    unavailable: 'settings.voiceInput.statusUnavailable',
    unknown: 'settings.voiceInput.statusUnknown',
    available: 'settings.voiceInput.statusAvailable',
    downloadable: 'settings.voiceInput.statusDownloadable',
    downloading: 'settings.voiceInput.statusDownloading',
    idle: 'settings.voiceInput.phaseIdle',
    checking: 'settings.voiceInput.phaseChecking',
    installing: 'settings.voiceInput.phaseInstalling',
    starting: 'settings.voiceInput.phaseStarting',
    listening: 'settings.voiceInput.phaseListening',
    stopping: 'settings.voiceInput.phaseStopping',
    'processing-asr': 'settings.voiceInput.phaseProcessingAsr',
    'processing-text': 'settings.voiceInput.phaseProcessingText',
    ended: 'settings.voiceInput.phaseEnded',
    error: 'settings.voiceInput.phaseError',
  };
  return keys[value] ?? 'settings.voiceInput.statusUnknown';
}

function phaseDescriptionKey(value: string): TranslationKey {
  const keys: Record<string, TranslationKey> = {
    idle: 'settings.voiceInput.phaseIdleDescription',
    checking: 'settings.voiceInput.phaseCheckingDescription',
    installing: 'settings.voiceInput.phaseInstallingDescription',
    starting: 'settings.voiceInput.phaseStartingDescription',
    listening: 'settings.voiceInput.phaseListeningDescription',
    stopping: 'settings.voiceInput.phaseStoppingDescription',
    'processing-asr': 'settings.voiceInput.phaseProcessingAsrDescription',
    'processing-text': 'settings.voiceInput.phaseProcessingTextDescription',
    ended: 'settings.voiceInput.phaseEndedDescription',
    error: 'settings.voiceInput.phaseErrorDescription',
  };
  return keys[value] ?? 'settings.voiceInput.phaseIdleDescription';
}

function fallbackDescriptionKey(value: string): TranslationKey {
  const keys: Record<string, TranslationKey> = {
    'local-api-unsupported': 'settings.voiceInput.fallbackLocalApiUnsupported',
    'local-unavailable': 'settings.voiceInput.fallbackLocalUnavailable',
    'dictation-unsupported': 'settings.voiceInput.fallbackDictationUnsupported',
    'dictation-unavailable': 'settings.voiceInput.fallbackDictationUnavailable',
    'local-install-failed': 'settings.voiceInput.fallbackInstallFailed',
    'local-check-failed': 'settings.voiceInput.fallbackCheckFailed',
    'local-start-failed': 'settings.voiceInput.fallbackStartFailed',
  };
  return keys[value] ?? 'settings.voiceInput.fallbackLocalUnavailable';
}

const statusCardClassName = [
  'grid min-h-7 min-w-0 grid-cols-[minmax(0,1fr)_minmax(0,1fr)]',
  'items-baseline gap-x-3 gap-y-0.5 py-1.5',
].join(' ');

function StatusCard(props: {
  label: string;
  value: string;
  description?: string;
  error?: boolean;
}) {
  return (
    <div className={statusCardClassName}>
      <dt className="text-[13px] font-normal leading-[18px] text-[var(--sniptale-color-text-secondary)]">
        {props.label}
      </dt>
      <dd
        className={[
          'm-0 flex items-center justify-end gap-1.5 text-[13px] leading-[18px] tabular-nums',
          props.error
            ? 'text-[var(--sniptale-color-danger)]'
            : 'text-[var(--sniptale-color-text-primary)]',
        ].join(' ')}
      >
        {props.error ? <AlertCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : null}
        <span>{props.value}</span>
      </dd>
      {props.description ? (
        <dd className="col-span-2 m-0 text-xs leading-4 text-[var(--sniptale-color-text-secondary)]">
          {props.description}
        </dd>
      ) : null}
    </div>
  );
}

function ErrorNotice({
  error,
  busyOwner,
  errorCode,
}: {
  busyOwner: string | null;
  error: VoiceInputSettingsController['status']['error'];
  errorCode: VoiceInputSettingsController['status']['snapshot']['errorCode'];
}) {
  const message = resolveErrorNoticeMessage({ busyOwner, error, errorCode });
  if (!message) return null;
  return (
    <div
      role="alert"
      className={[
        'flex max-w-[720px] items-start gap-2.5 rounded-[4px] border px-3 py-2',
        'border-[color:color-mix(in_srgb,var(--sniptale-color-danger)_28%,transparent)]',
        'bg-[color:color-mix(in_srgb,var(--sniptale-color-danger)_6%,transparent)]',
        'text-[13px] leading-[18px] text-[var(--sniptale-color-danger)]',
      ].join(' ')}
    >
      <AlertCircle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <p className="m-0">{message}</p>
    </div>
  );
}

function resolveErrorNoticeMessage(args: {
  busyOwner: string | null;
  error: VoiceInputSettingsController['status']['error'];
  errorCode: VoiceInputSettingsController['status']['snapshot']['errorCode'];
}): string | null {
  if (args.busyOwner === 'video-recording') return translate('settings.voiceInput.busyVideo');
  if (args.errorCode === 'busy-speech') return translate('settings.voiceInput.busySpeech');
  if (args.busyOwner === 'privacy-erasure') return translate('settings.voiceInput.busyPrivacy');
  if (args.errorCode === 'unsupported') return translate('settings.voiceInput.errorUnsupported');
  if (args.errorCode === 'no-speech') return translate('settings.voiceInput.errorNoSpeech');
  if (args.errorCode === 'microphone-unavailable' || args.errorCode === 'microphone-busy') {
    return translate('settings.voiceInput.errorMicrophone');
  }
  if (args.errorCode === 'permission-denied') {
    return translate('settings.voiceInput.permissionError');
  }
  if (args.errorCode === 'language-not-supported') {
    return translate('settings.voiceInput.errorLanguage');
  }
  if (args.errorCode === 'service-not-allowed') {
    return translate('settings.voiceInput.errorServiceNotAllowed');
  }
  if (args.errorCode === 'network') {
    return translate('settings.voiceInput.errorNetwork');
  }
  if (args.errorCode === 'model-unavailable') return translate('settings.voiceInput.errorModel');
  if (args.errorCode === 'provider-failed') return translate('settings.voiceInput.errorProvider');
  if (args.errorCode === 'storage-failed' || args.errorCode === 'too-large')
    return translate('settings.voiceInput.historyError');
  if (args.errorCode === 'timeout') return translate('settings.voiceInput.errorTimeout');
  const providerKey = getVoiceInputProviderErrorKey(args.errorCode);
  if (providerKey) return translate(providerKey);
  if (args.error === 'permission') return translate('settings.voiceInput.permissionError');
  if (args.error === 'install') return translate('settings.voiceInput.installError');
  if (args.error === 'runtime') return translate('settings.voiceInput.runtimeError');
  return null;
}

function isActive(controller: VoiceInputSettingsController): boolean {
  return (
    controller.status.snapshot.sessionId !== null &&
    (controller.status.snapshot.phase === 'checking' ||
      controller.status.snapshot.phase === 'starting' ||
      controller.status.snapshot.phase === 'listening')
  );
}

function VoiceInputStatusGrid({ controller }: { controller: VoiceInputSettingsController }) {
  const effectiveMode = controller.status.snapshot.effectiveMode;
  const effectiveDescription =
    effectiveMode === 'model'
      ? translate('settings.voiceInput.effectiveModel')
      : effectiveMode === 'local'
        ? translate('settings.voiceInput.effectiveLocal')
        : effectiveMode === 'legacy'
          ? translate('settings.voiceInput.effectiveLegacy')
          : effectiveMode === 'browser-managed'
            ? translate('settings.voiceInput.effectiveBrowser')
            : undefined;
  const microphoneError =
    controller.status.microphoneAccess === 'denied' ||
    controller.status.microphoneAccess === 'no-device' ||
    controller.status.microphoneAccess === 'device-busy' ||
    controller.status.microphoneAccess === 'unavailable' ||
    (controller.preferences.microphoneDeviceId !== null &&
      !controller.status.microphones.some(
        (device) => device.deviceId === controller.preferences.microphoneDeviceId
      ));
  const selectedMicrophone = controller.status.microphones.find(
    (device) => device.deviceId === controller.preferences.microphoneDeviceId
  );
  const microphoneDescription =
    controller.preferences.microphoneDeviceId === null
      ? translate('settings.voiceInput.microphoneDefault')
      : selectedMicrophone?.label || translate('settings.voiceInput.microphoneUnavailable');
  const phaseDescription = translate(phaseDescriptionKey(controller.status.snapshot.phase));
  const fallbackDescription = controller.status.snapshot.fallbackReason
    ? translate(fallbackDescriptionKey(controller.status.snapshot.fallbackReason))
    : null;

  return (
    <dl className="m-0 grid gap-1" aria-live="polite">
      {controller.preferences.backend === 'browser' ? (
        <StatusCard
          label={translate('settings.voiceInput.apiStatus')}
          value={translate(statusKey(controller.status.snapshot.apiFlavor))}
          description={translate(
            controller.status.snapshot.qualitySupported
              ? 'settings.voiceInput.qualitySupported'
              : 'settings.voiceInput.qualityLegacy'
          )}
          error={controller.status.snapshot.apiFlavor === 'unsupported'}
        />
      ) : null}
      <StatusCard
        label={translate('settings.voiceInput.microphoneStatus')}
        value={translate(statusKey(controller.status.microphoneAccess))}
        description={microphoneDescription}
        error={microphoneError}
      />
      {controller.preferences.backend === 'browser' ? (
        <StatusCard
          label={translate('settings.voiceInput.packageStatus')}
          value={translate(
            controller.status.snapshot.localAvailability === 'unavailable'
              ? 'settings.voiceInput.localPackageUnavailable'
              : statusKey(controller.status.snapshot.localAvailability)
          )}
          description={
            controller.status.snapshot.localAvailability === 'unavailable'
              ? translate('settings.voiceInput.localPackageUnavailableDescription')
              : ''
          }
          error={controller.status.snapshot.localAvailability === 'unsupported'}
        />
      ) : null}
      <StatusCard
        label={translate('settings.voiceInput.runtimeStatus')}
        value={translate(statusKey(controller.status.snapshot.phase))}
        description={[phaseDescription, effectiveDescription, fallbackDescription]
          .filter(Boolean)
          .join(' · ')}
        error={controller.status.snapshot.phase === 'error'}
      />
    </dl>
  );
}

export function VoiceInputPreferencesPanel({
  active,
  controller,
}: {
  active: boolean;
  controller: Pick<VoiceInputSettingsController, 'preferences'> & {
    status: Pick<
      VoiceInputSettingsController['status'],
      'microphonesLoading' | 'microphones' | 'checking' | 'installing'
    >;
  };
}) {
  return (
    <div className={`${settingsCompactWorkbenchClassName} space-y-1`}>
      <SettingsControlRow label={translate('settings.voiceInput.microphoneLabel')}>
        <ProductSelect
          aria-label={translate('settings.voiceInput.microphoneLabel')}
          containerClassName="settings-compact-select-shell"
          disabled={active || controller.preferences.saving || controller.status.microphonesLoading}
          value={controller.preferences.microphoneDeviceId ?? ''}
          onChange={(value) => {
            void controller.preferences.setMicrophoneDeviceId(value || null);
          }}
          options={[
            { value: '', label: translate('settings.voiceInput.microphoneDefault') },
            ...(controller.preferences.microphoneDeviceId &&
            !controller.status.microphones.some(
              (device) => device.deviceId === controller.preferences.microphoneDeviceId
            )
              ? [
                  {
                    value: controller.preferences.microphoneDeviceId,
                    label: translate('settings.voiceInput.microphoneUnavailable'),
                  },
                ]
              : []),
            ...controller.status.microphones.map((device, index) => ({
              value: device.deviceId,
              label:
                device.label ||
                `${translate('settings.voiceInput.microphoneFallback')} ${index + 1}`,
            })),
          ]}
        />
      </SettingsControlRow>
      {controller.preferences.backend === 'browser' || import.meta.env.MODE === 'standalone' ? (
        <SettingsControlRow label={translate('settings.voiceInput.languageLabel')}>
          <ProductSelect
            aria-label={translate('settings.voiceInput.languageLabel')}
            containerClassName="settings-compact-select-shell"
            disabled={
              active ||
              controller.preferences.saving ||
              controller.status.checking ||
              controller.status.installing
            }
            value={controller.preferences.language}
            onChange={(value) => {
              void controller.preferences.setLanguage(value === 'en-US' ? 'en-US' : 'ru-RU');
            }}
            options={[
              { value: 'ru-RU', label: translate('settings.voiceInput.languageRu') },
              { value: 'en-US', label: translate('settings.voiceInput.languageEn') },
            ]}
          />
        </SettingsControlRow>
      ) : null}
      {controller.preferences.backend === 'browser' ? (
        <SettingsControlRow label={translate('settings.voiceInput.modeLabel')}>
          <ProductSelect
            aria-label={translate('settings.voiceInput.modeLabel')}
            containerClassName="settings-compact-select-shell"
            disabled={
              active ||
              controller.preferences.saving ||
              controller.status.checking ||
              controller.status.installing
            }
            value={controller.preferences.mode}
            onChange={(value) => {
              void controller.preferences.setMode(
                value === 'browser-managed' ? 'browser-managed' : 'local-first'
              );
            }}
            options={[
              { value: 'local-first', label: translate('settings.voiceInput.modeLocalFirst') },
              {
                value: 'browser-managed',
                label: translate('settings.voiceInput.modeBrowserManaged'),
              },
            ]}
          />
        </SettingsControlRow>
      ) : null}
    </div>
  );
}

function VoiceInputActions({
  active,
  controller,
  installAvailable,
  pending,
}: {
  active: boolean;
  pending: boolean;
  controller: VoiceInputSettingsController;
  installAvailable: boolean;
}) {
  const startDisabled =
    pending ||
    (controller.preferences.backend === 'model' &&
      controller.models.transcriptionSelectionId === null) ||
    (controller.preferences.backend === 'model' &&
      controller.preferences.correction.enabled &&
      controller.models.correctionSelectionId === null) ||
    controller.status.microphoneAccess !== 'granted' ||
    controller.status.checking ||
    controller.status.installing ||
    controller.status.microphonesLoading ||
    controller.preferences.saving ||
    (controller.preferences.microphoneDeviceId !== null &&
      !controller.status.microphones.some(
        (device) => device.deviceId === controller.preferences.microphoneDeviceId
      ));
  const pushToTalk = usePushToTalk({
    active,
    disabled: startDisabled,
    onStart: () => void controller.actions.start(),
    onStop: controller.actions.stop,
  });
  return (
    <div className="flex flex-wrap gap-2">
      {controller.status.microphoneAccess !== 'granted' ? (
        <ProductActionButton
          compact
          tone="secondary"
          type="button"
          onClick={() => void controller.actions.requestMicrophone()}
        >
          <Mic aria-hidden="true" className="h-4 w-4" />
          {translate('settings.voiceInput.allowMicrophone')}
        </ProductActionButton>
      ) : null}
      {installAvailable ? (
        <ProductActionButton
          compact
          tone="secondary"
          disabled={
            controller.status.installing ||
            controller.status.snapshot.localAvailability === 'downloading'
          }
          type="button"
          onClick={() => void controller.actions.installPackage()}
        >
          <Download aria-hidden="true" className="h-4 w-4" />
          {translate('settings.voiceInput.install')}
        </ProductActionButton>
      ) : null}
      <ProductActionButton
        compact
        tone="primary"
        data-ui={active ? 'settings.voice.stop' : 'settings.voice.start'}
        disabled={!active && startDisabled}
        type="button"
        onClick={(event) => {
          if (event.detail !== 0) return;
          if (active) controller.actions.stop();
          else void controller.actions.start();
        }}
        onPointerCancel={pushToTalk.onPointerCancel}
        onPointerDown={(event) => {
          if (active) {
            if (event.button === 0) controller.actions.stop();
          } else pushToTalk.onPointerDown(event);
        }}
        onPointerUp={pushToTalk.onPointerUp}
      >
        {active ? (
          <Square aria-hidden="true" className="h-4 w-4" />
        ) : (
          <Mic aria-hidden="true" className="h-4 w-4" />
        )}
        {pushToTalk.holding
          ? translate('settings.voiceInput.releaseToStop')
          : active
            ? translate('settings.voiceInput.stop')
            : translate('settings.voiceInput.start')}
      </ProductActionButton>
      {pending ? (
        <ProductActionButton
          compact
          tone="secondary"
          data-ui="settings.voice.cancel"
          onClick={controller.actions.cancel}
        >
          {translate('settings.voiceInput.cancel')}
        </ProductActionButton>
      ) : null}
    </div>
  );
}

const testControlBarClassName = [
  'flex flex-wrap items-center gap-3 rounded-[4px] p-2.5',
  settingsInsetSurfaceClassName,
].join(' ');

function resolveTestStatus(args: {
  active: boolean;
  pending: boolean;
  phase: VoiceInputSettingsController['status']['snapshot']['phase'];
  microphoneAccess: VoiceInputSettingsController['status']['microphoneAccess'];
  microphoneUnavailable: boolean;
  modelMissing: boolean;
  soundDetected: boolean;
}): { label: string; tone: 'idle' | 'active' | 'detected' | 'error' } {
  if (args.pending) {
    return { label: translate(statusKey(args.phase)), tone: 'active' };
  }
  if (args.active) {
    if (args.phase === 'listening') {
      return {
        label: translate(
          args.soundDetected
            ? 'settings.voiceInput.signalDetected'
            : 'settings.voiceInput.signalListening'
        ),
        tone: args.soundDetected ? 'detected' : 'active',
      };
    }
    return { label: translate(statusKey(args.phase)), tone: 'active' };
  }
  if (args.phase === 'error') {
    return { label: translate('settings.voiceInput.phaseError'), tone: 'error' };
  }
  if (args.microphoneAccess !== 'granted') {
    const error =
      args.microphoneAccess === 'denied' ||
      args.microphoneAccess === 'no-device' ||
      args.microphoneAccess === 'device-busy' ||
      args.microphoneAccess === 'unavailable';
    return {
      label: translate(statusKey(args.microphoneAccess)),
      tone: error ? 'error' : 'idle',
    };
  }
  if (args.microphoneUnavailable) {
    return {
      label: translate('settings.voiceInput.microphoneUnavailable'),
      tone: 'error',
    };
  }
  if (args.modelMissing) {
    return {
      label: translate('aiModal.modelNotSelected'),
      tone: 'idle',
    };
  }
  return { label: translate('settings.voiceInput.signalIdle'), tone: 'idle' };
}

function VoiceInputLevelMeter({
  active,
  level,
  peaks,
}: {
  active: boolean;
  level: number;
  peaks: readonly number[];
}) {
  const normalizedLevel = Math.max(0, Math.min(1, level));
  const percent = Math.round(normalizedLevel * 100);
  const soundDetected = active && normalizedLevel >= 0.04;
  const signalStatus = soundDetected
    ? translate('settings.voiceInput.signalDetected')
    : active
      ? translate('settings.voiceInput.signalListening')
      : translate('settings.voiceInput.signalIdle');
  return (
    <div
      aria-label={translate('settings.voiceInput.signalAriaLabel')}
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent}
      aria-valuetext={signalStatus}
      className={
        'flex h-8 min-w-[140px] flex-1 items-center justify-center overflow-hidden ' +
        'rounded-[4px] bg-[var(--sniptale-color-surface-input)] px-3'
      }
      role="meter"
    >
      <AudioAmplitudeBars
        active={active}
        className="h-5"
        peaks={peaks}
        soundDetected={soundDetected}
      />
    </div>
  );
}

function VoiceInputTestPanel({
  active,
  pending,
  controller,
}: {
  active: boolean;
  pending: boolean;
  controller: VoiceInputSettingsController;
}) {
  const transcript = `${controller.transcript.finalText}${controller.transcript.interimText}`;
  const normalizedLevel = Math.max(0, Math.min(1, controller.status.audioLevel));
  const soundDetected = active && normalizedLevel >= 0.04;
  const microphoneUnavailable =
    !controller.status.microphonesLoading &&
    controller.preferences.microphoneDeviceId !== null &&
    !controller.status.microphones.some(
      (device) => device.deviceId === controller.preferences.microphoneDeviceId
    );
  const modelMissing =
    controller.preferences.backend === 'model' &&
    (controller.models.transcriptionSelectionId === null ||
      (controller.preferences.correction.enabled &&
        controller.models.correctionSelectionId === null));
  const testStatus = resolveTestStatus({
    active,
    pending,
    phase: controller.status.snapshot.phase,
    microphoneAccess: controller.status.microphoneAccess,
    microphoneUnavailable,
    modelMissing,
    soundDetected,
  });
  const statusDotClass =
    testStatus.tone === 'detected'
      ? 'bg-[var(--sniptale-color-accent)]'
      : testStatus.tone === 'error'
        ? 'bg-[var(--sniptale-color-danger)]'
        : testStatus.tone === 'active'
          ? 'bg-[var(--sniptale-color-text-primary)]'
          : 'bg-[var(--sniptale-color-text-dim)]';
  const statusTextClass =
    testStatus.tone === 'error'
      ? 'text-[var(--sniptale-color-danger)]'
      : testStatus.tone === 'detected' || testStatus.tone === 'active'
        ? 'text-[var(--sniptale-color-text-primary)]'
        : 'text-[var(--sniptale-color-text-secondary)]';
  const installAvailable =
    !active &&
    controller.status.microphoneAccess === 'granted' &&
    controller.preferences.backend === 'browser' &&
    controller.preferences.mode === 'local-first' &&
    (controller.status.snapshot.localAvailability === 'downloadable' ||
      controller.status.snapshot.localAvailability === 'downloading');
  return (
    <SettingsGroup
      title={translate('settings.voiceInput.testTitle')}
      className={settingsCompactWorkbenchClassName}
    >
      <div className="space-y-3 pt-1" data-ui="settings.voice.test-workbench">
        <div className={testControlBarClassName} data-ui="settings.voice.microphone-test">
          <VoiceInputActions
            active={active}
            controller={controller}
            installAvailable={installAvailable}
            pending={pending}
          />
          <VoiceInputLevelMeter
            active={active}
            level={controller.status.audioLevel}
            peaks={controller.status.audioPeaks}
          />
          <span
            data-ui="settings.voice.test-status"
            role="status"
            className={`inline-flex min-w-0 items-center gap-1.5 text-xs leading-4 ${statusTextClass}`}
          >
            <span
              aria-hidden="true"
              className={`h-2 w-2 shrink-0 rounded-full ${statusDotClass}`}
            />
            <span>{testStatus.label}</span>
          </span>
        </div>
        <SettingsDraftTextarea
          label={translate('settings.voiceInput.textareaLabel')}
          className="!min-h-24 w-full !text-[13px] !leading-5"
          placeholder={translate('settings.voiceInput.textareaPlaceholder')}
          readOnly={active || pending}
          value={transcript}
          onChange={(event) => controller.transcript.setFinalText(event.target.value)}
        />
      </div>
    </SettingsGroup>
  );
}

export function VoiceInputSettingsContent(controller: VoiceInputSettingsController) {
  const [historyOpen, setHistoryOpen] = useState(false);
  const active = isActive(controller);
  const phase = controller.status.snapshot.phase;
  const pending = phase === 'stopping' || phase === 'processing-asr' || phase === 'processing-text';
  const showModelHistory =
    controller.preferences.enabled !== false && controller.preferences.backend === 'model';
  return (
    <section className={settingsSectionClassName}>
      <ErrorNotice
        error={controller.status.error}
        busyOwner={controller.status.snapshot.busyOwner}
        errorCode={controller.status.snapshot.errorCode}
      />

      <div className="min-w-0 space-y-4" data-ui="settings.voice.layout">
        <SettingsGroup className={settingsCompactWorkbenchClassName}>
          <VoiceModelPreferences
            controller={controller}
            disabled={active || pending || controller.preferences.saving}
          />
          {controller.preferences.enabled !== false ? (
            <div className="pt-1">
              <VoiceInputPreferencesPanel active={active || pending} controller={controller} />
            </div>
          ) : null}
          {showModelHistory ? (
            <SettingsControlRow
              label={translate('settings.voiceInput.historyTitle')}
              valueClassName="flex justify-start"
            >
              <ProductActionButton
                compact
                tone="secondary"
                type="button"
                data-ui="settings.voice.history-open"
                onClick={() => setHistoryOpen(true)}
              >
                <History aria-hidden="true" className="h-4 w-4" />
                {translate('settings.voiceInput.historyOpen')}
              </ProductActionButton>
            </SettingsControlRow>
          ) : null}
        </SettingsGroup>
        {controller.preferences.enabled !== false ? (
          <>
            <div className="w-full max-w-[624px]">
              <InformationDisclosure label={translate('settings.voiceInput.diagnosticsTitle')}>
                <VoiceInputStatusGrid controller={controller} />
                {controller.preferences.backend === 'browser' ? (
                  <div className="space-y-1 pt-2 text-xs leading-5 text-[var(--sniptale-color-text-secondary)]">
                    <p>{translate('settings.voiceInput.localDisclosure')}</p>
                    <p>{translate('settings.voiceInput.browserDisclosure')}</p>
                  </div>
                ) : null}
              </InformationDisclosure>
            </div>
            <VoiceInputTestPanel active={active} pending={pending} controller={controller} />
          </>
        ) : null}
      </div>

      {showModelHistory ? (
        <SettingsEditorDialog
          isOpen={historyOpen}
          onClose={() => setHistoryOpen(false)}
          title={translate('settings.voiceInput.historyTitle')}
          width="520px"
        >
          <ProductModalBody compact className="flex flex-col">
            <VoiceInputHistoryPanel
              hideHeading
              showRetry={controller.preferences.backend === 'model'}
              refreshToken={phase}
              canRetry={controller.models.transcriptionSelectionId !== null}
            />
          </ProductModalBody>
        </SettingsEditorDialog>
      ) : null}
    </section>
  );
}
