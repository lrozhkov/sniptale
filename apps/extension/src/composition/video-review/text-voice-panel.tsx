import { useStandaloneNavigationBlock } from './standalone-navigation';
import { getAIProviderFailureKey } from '../../features/ai/provider-failure-copy';
import type { VoiceProviderSelection } from '@sniptale/runtime-contracts/voice-input';
import { useCallback, useId, useRef, useState } from 'react';
import { Check, ChevronDown, LoaderCircle, RefreshCw, Volume2, X } from 'lucide-react';
import { SegmentedRow, ToggleField } from '../../ui/compact-inspector-controls';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { ReviewDetailDrawerChrome, ReviewDetailDrawerFooter } from './preset-drawer';
import { ReviewTextVoiceRecording } from './text-voice-recording';
import { ReviewTextVoiceGallery } from './text-voice-gallery';
import type { ReviewSpeechProfile } from '../../features/video/review/speech-transcript';
import { useReviewTextVoiceOperation, type ReviewTextVoiceAccess } from './use-text-voice';
import { SpeechSynthesisProfileFields } from '../../ui/video-text/speech/profile';
import {
  useAIScenarioModelSelection,
  useSyncedAISpeechProfile,
} from '../../workflows/ai-settings/use-scenario-model-selection';
import { ReviewButton, ReviewDetails, reviewTextButtonClassName } from './controls';
import { formatNumber, translate, useAppLocale } from '../../platform/i18n';
import { ReviewTextInspectorForm } from './text-inspector-form';

type Props = {
  access: ReviewTextVoiceAccess;
  ids: readonly string[];
  recordingMaximum?: number | undefined;
  onClose(): void;
  disabled?: boolean | undefined;
  embeddedHeader?: boolean | undefined;
};
const textVoiceErrors = {
  duration: 'gallery.videoReview.textVoiceProjectLimit',
  stale: 'gallery.videoReview.speechChanged',
  model: 'gallery.videoReview.speechMissingModel',
  failed: 'gallery.videoReview.speechFailed',
} as const;
const buttonClass = `${reviewTextButtonClassName} !h-auto min-h-8! whitespace-normal text-left`;
type VoiceSource = 'ai' | 'microphone' | 'gallery';
const sourceLabel = {
  ai: 'gallery.videoReview.textVoiceAI',
  microphone: 'gallery.videoReview.textVoiceMicrophone',
  gallery: 'gallery.videoReview.textVoiceAudioFile',
} as const;

/** Authored AI operation occupies the current inspector context and reuses the existing voice fields. */
export function ReviewTextVoiceForm(props: Props) {
  const operation = useReviewTextVoiceOperation(props);
  const [source, setSource] = useState<VoiceSource>('ai');
  useStandaloneNavigationBlock(
    source === 'microphone' ||
      operation.running ||
      operation.pendingApplyIds.length > 0 ||
      operation.previews.some((preview) => !operation.accepted.includes(preview.clipId))
  );
  const navigate = (action: () => void) =>
    props.access.context ? props.access.context.beforeAction(action) : action();
  const close = () => navigate(props.onClose);
  const sourceAudioAvailable = !!props.access.sourceAudioAvailable?.();
  const hasGalleryTake = operation.previews.some(
    (preview) => preview.textSnapshot.kind === 'gallery'
  );
  return (
    <ReviewTextInspectorForm
      dataUi="gallery.videoReview.textVoice"
      title={translate('gallery.videoReview.speechSynthesis')}
      onBack={close}
      embeddedHeader={props.embeddedHeader}
    >
      <ReviewDetailDrawerChrome>
        <SegmentedRow
          value={source}
          label={translate('gallery.videoReview.layerSource')}
          ariaLabel={translate('gallery.videoReview.textVoiceSource')}
          columns={3}
          options={(['ai', 'microphone', 'gallery'] as const).map((id) => ({
            value: id,
            label: translate(sourceLabel[id]),
            disabled:
              !!props.disabled ||
              operation.running ||
              (id !== 'ai' && props.ids.length !== 1) ||
              (id === 'microphone' && !props.access.context),
          }))}
          onChange={(next) =>
            navigate(() => {
              operation.clearError();
              setSource(next);
            })
          }
        />
      </ReviewDetailDrawerChrome>
      <div className="review-text-form-grid">
        <div className="review-text-form-primary sniptale-parameter-stack min-w-0">
          <ReviewDetails
            initiallyOpen
            preferenceId="text-voice-source-options"
            label={translate('gallery.videoReview.textVoiceSource')}
          >
            {props.ids.length > 1 ? (
              <p className="review-text-form-note !px-0">
                {translate('gallery.videoReview.textVoiceScope').replace(
                  '{count}',
                  String(props.ids.length)
                )}
              </p>
            ) : null}
            {props.ids.length !== 1 && (
              <p className="review-text-form-note !px-0">
                {translate('gallery.videoReview.textVoiceLocalSingle')}
              </p>
            )}
            <ToggleField
              label={translate('gallery.videoReview.textVoiceMuteSource')}
              value={operation.muteSource}
              disabled={
                props.disabled ||
                operation.running ||
                operation.pendingApplyIds.length > 0 ||
                (!sourceAudioAvailable && !operation.muteSource)
              }
              onChange={operation.setMuteSource}
            />
            {!sourceAudioAvailable && (
              <p className="review-text-form-note !px-0">
                {translate('gallery.videoReview.textVoiceMuteUnavailable')}
              </p>
            )}
          </ReviewDetails>
          {!props.access.session.getSnapshot().autosaveEnabled && (
            <p className="review-text-form-note">
              {translate('gallery.videoReview.textVoiceSaveDisclosure')}
            </p>
          )}
          <div hidden={source !== 'ai'} className="min-w-0">
            <TextVoiceSettings
              active={source === 'ai'}
              count={props.ids.length}
              operation={operation}
              disabled={props.disabled || source !== 'ai' || operation.pendingApplyIds.length > 0}
              autosaveEnabled={props.access.session.getSnapshot().autosaveEnabled}
              onIdleEscape={close}
            />
          </div>
          {source === 'microphone' && (
            <ReviewTextVoiceRecording
              access={props.access}
              fragmentId={props.ids[0]!}
              operation={operation}
              maximum={props.recordingMaximum}
              disabled={props.disabled}
            />
          )}
          {source === 'gallery' && (
            <ReviewTextVoiceGallery
              operation={operation}
              disabled={props.disabled}
              hasTake={hasGalleryTake}
            />
          )}
          <TextVoiceStatus operation={operation} source={source} />
        </div>
        <TextVoiceResults operation={operation} disabled={props.disabled} source={source} />
      </div>
    </ReviewTextInspectorForm>
  );
}

/** Model/profile discovery can change without restarting the disposable take operation. */
function useTextVoiceProfile(operation: VoiceOperation) {
  const selection = useAIScenarioModelSelection('gallery-speech');
  const catalog = selection.configuration;
  const [profile, setProfile] = useState<ReviewSpeechProfile>();
  const profileReset = useRef<string | null>(null);
  const { changeProfile } = operation;
  const applySpeechProfile = useCallback(
    (next: ReviewSpeechProfile) => {
      changeProfile(next);
      setProfile(next);
    },
    [changeProfile]
  );
  useSyncedAISpeechProfile(selection, profile, profileReset, applySpeechProfile);
  const model = catalog?.models.find((entry) => entry.id === profile?.modelId);
  const provider = catalog?.providers.find((entry) => entry.id === model?.providerId);
  const prepareSelection = async (signal: AbortSignal, approved: VoiceProviderSelection) => {
    const prepared = await selection.prepareModelSelection(signal);
    const current = prepared.catalog.models.find((entry) => entry.id === prepared.modelId);
    const currentProvider = prepared.catalog.providers.find(
      (entry) => entry.id === current?.providerId
    );
    if (
      !current ||
      prepared.modelId !== profile?.modelId ||
      prepared.modelId !== approved.modelId ||
      current.providerId !== approved.approvedProviderId ||
      current.modelCode !== approved.approvedModelCode ||
      currentProvider?.destinationBinding !== approved.approvedDestination
    )
      throw new Error('model-unavailable');
  };
  return {
    ...selection,
    catalog,
    profile,
    setProfile,
    provider,
    model,
    prepareSelection,
    chooseModel(id: string | null) {
      if (!id || selection.selectionPending || !catalog?.models.some((entry) => entry.id === id))
        return;
      profileReset.current = id;
      operation.clearError();
      selection.chooseModel(id);
    },
  };
}

type VoiceOperation = ReturnType<typeof useReviewTextVoiceOperation>;

/** The Generate action binds the provider displayed in the form to the request. */
export function TextVoiceSettings(props: {
  direct?: boolean;
  canGenerate?: boolean;
  active: boolean;
  count: number;
  operation: VoiceOperation;
  disabled?: boolean | undefined;
  autosaveEnabled: boolean;
  onIdleEscape(): void;
}) {
  const { operation } = props;
  const settings = useTextVoiceProfile(operation);
  const { profile, provider, model } = settings;
  const selection: VoiceProviderSelection | null =
    profile && provider?.destinationBinding && model && profile.modelId === settings.modelId
      ? {
          modelId: model.id,
          approvedProviderId: provider.id,
          approvedModelCode: model.modelCode,
          approvedDestination: provider.destinationBinding,
        }
      : null;
  const startLabel = translate(
    props.autosaveEnabled
      ? props.direct
        ? 'gallery.videoReview.aiVoiceoverGenerate'
        : props.count === 1
          ? 'gallery.videoReview.speechGenerate'
          : 'gallery.videoReview.speechGenerateSelected'
      : 'gallery.videoReview.textVoiceSaveStart'
  );
  const fieldsetDisabled = props.disabled || operation.running || settings.selectionPending;
  const startDisabled =
    fieldsetDisabled ||
    props.canGenerate === false ||
    !selection ||
    !profile?.voiceId.trim() ||
    operation.remaining === 0;
  const start = () => {
    if (startDisabled || !selection || !profile || !props.active) return;
    operation.generate(structuredClone(profile), selection, settings.prepareSelection);
  };
  return (
    <>
      <fieldset disabled={fieldsetDisabled} className="sniptale-parameter-stack min-w-0">
        <SpeechSynthesisProfileFields
          catalog={settings.catalog}
          loading={!settings.catalog && !settings.configurationFailed}
          profile={settings.profile}
          preferenceId="speech.profile.advanced"
          speedControl="exact"
          onIdleEscape={() => {
            if (!fieldsetDisabled) props.onIdleEscape();
          }}
          onSelectModel={settings.chooseModel}
          onChange={(profile) => {
            operation.changeProfile(profile);
            settings.setProfile(profile);
          }}
          onOpenModels={() => void settings.retryConfiguration()}
        />
        {settings.configurationFailed && (
          <p role="alert" className="review-text-form-alert">
            {translate('aiModal.modelCatalogFailed')}
          </p>
        )}
        {settings.selectionFailed && (
          <p role="alert" className="review-text-form-alert">
            {translate('aiModal.modelSelectionSaveFailed')}
          </p>
        )}
        {settings.selectionPending && (
          <p role="status" className="sr-only">
            {translate('common.states.saving')}
          </p>
        )}
        {settings.selectionUnavailable && (
          <p role="status" className="review-text-form-note">
            <bdi className="[overflow-wrap:anywhere]">{settings.unavailableModelName}</bdi>{' '}
            {translate('aiModal.modelSelectionUnavailable')}
          </p>
        )}
        {(!settings.catalog?.models.length ||
          settings.configurationFailed ||
          settings.selectionUnavailable) && (
          <div className="review-text-form-status">
            <ReviewButton
              label={translate('gallery.videoReview.speechReloadModels')}
              leadingIcon={RefreshCw}
              className={buttonClass}
              onClick={() => void settings.retryConfiguration()}
            >
              {translate('gallery.videoReview.speechReloadModels')}
            </ReviewButton>
          </div>
        )}
      </fieldset>
      {props.direct && provider && operation.remaining > 0 && (
        <p className="review-text-form-note">
          {translate('gallery.videoReview.aiVoiceoverDisclosure').replace(
            '{provider}',
            () => provider.name
          )}
        </p>
      )}
      {props.active && (!props.direct || operation.remaining > 0 || !props.count) && (
        <ReviewDetailDrawerFooter>
          <ReviewButton
            primary
            label={startLabel}
            leadingIcon={Volume2}
            className="review-text-footer-command min-w-0 shrink!"
            disabled={startDisabled}
            onClick={start}
          >
            {startLabel}
          </ReviewButton>
        </ReviewDetailDrawerFooter>
      )}
    </>
  );
}

/** Paging bounds playback elements; acceptance always uses the whole ready proposal set. */
export function TextVoiceResults({
  batchOnly,
  operation,
  disabled,
  source,
}: {
  batchOnly?: boolean;
  operation: Pick<
    ReturnType<typeof useReviewTextVoiceOperation>,
    'previews' | 'accepted' | 'running' | 'apply' | 'pendingApplyIds'
  >;
  disabled?: boolean | undefined;
  source: VoiceSource;
}) {
  const locale = useAppLocale();
  const takesId = useId();
  const [limit, setLimit] = useState(50);
  const accepted = new Set(operation.accepted);
  const visible = operation.previews.filter((preview) => {
    if (preview.textSnapshot.kind !== source) return false;
    if (source === 'microphone') return accepted.has(preview.clipId);
    return true;
  });
  const pending = visible.filter((preview) => !accepted.has(preview.clipId));
  if (!visible.length) return null;
  const previewLabel = translate('gallery.videoReview.speechPreview');
  return (
    <div className="review-text-voice-takes review-text-form-secondary !px-0">
      <ReviewDetails
        initiallyOpen
        preferenceId="text-voice-takes"
        label={visible.length > 1 ? `${previewLabel} · ${visible.length}` : previewLabel}
      >
        {visible.slice(0, limit).map((preview, index) => {
          const titleId = `${takesId}-title-${index}`;
          const filename = 'filename' in preview && preview.filename ? preview.filename : null;
          const primaryTitle =
            preview.textSnapshot.kind === 'ai'
              ? preview.textSnapshot.text
              : (filename ?? preview.textSnapshot.text);
          const takeSource =
            preview.textSnapshot.kind === 'gallery'
              ? 'library' in preview && preview.library
                ? translate('gallery.videoReview.textVoiceGallery')
                : translate('gallery.videoReview.textVoiceAudioFile')
              : translate(sourceLabel[preview.textSnapshot.kind]);
          return (
            <div
              key={preview.clipId}
              className={[
                'review-text-voice-take rounded-[var(--sniptale-editor-radius,6px)]',
                'bg-[var(--sniptale-color-surface-panel)]',
              ].join(' ')}
            >
              <div className="review-text-voice-take-header">
                <p id={titleId} className="review-text-voice-take-title">
                  <TextWithOverflowHint className="block truncate" text={primaryTitle} />
                </p>
                <p className="review-text-voice-take-meta">
                  {takeSource} ·{' '}
                  {translate('gallery.videoReview.textVoiceDuration').replace(
                    '{duration}',
                    formatNumber(preview.duration, { maximumFractionDigits: 2 }, locale)
                  )}
                </p>
              </div>
              <audio
                className="review-text-voice-audio"
                controls
                src={preview.url}
                aria-label={previewLabel}
                aria-describedby={titleId}
              />
              {!batchOnly && (
                <div className="review-text-voice-take-footer">
                  {accepted.has(preview.clipId) ? (
                    <p className="review-text-voice-accepted">
                      <Check size={14} aria-hidden="true" />
                      <span>{translate('gallery.videoReview.textVoiceAccepted')}</span>
                    </p>
                  ) : (
                    <ReviewButton
                      primary
                      label={translate('gallery.videoReview.speechApply')}
                      leadingIcon={Check}
                      aria-describedby={titleId}
                      className="review-text-footer-command"
                      disabled={
                        disabled ||
                        operation.running ||
                        (operation.pendingApplyIds.length > 0 &&
                          (operation.pendingApplyIds.length !== 1 ||
                            operation.pendingApplyIds[0] !== preview.clipId))
                      }
                      onClick={() => operation.apply([preview])}
                    >
                      {translate('gallery.videoReview.speechApply')}
                    </ReviewButton>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {visible.length > limit && (
          <ReviewButton
            label={translate('gallery.videoReview.textFragmentMore')}
            leadingIcon={ChevronDown}
            className={buttonClass}
            onClick={() => setLimit((value) => value + 50)}
          >
            {translate('gallery.videoReview.textFragmentMore')}
          </ReviewButton>
        )}
      </ReviewDetails>
      {!batchOnly && pending.length > 1 && operation.pendingApplyIds.length !== 1 && (
        <ReviewDetailDrawerFooter className="review-text-voice-take-footer">
          <ReviewButton
            primary
            label={translate('gallery.videoReview.speechApplySelected')}
            leadingIcon={Check}
            className="review-text-footer-command min-w-0 shrink!"
            disabled={disabled || operation.running}
            onClick={() =>
              operation.apply(
                operation.pendingApplyIds.length
                  ? pending.filter((preview) => operation.pendingApplyIds.includes(preview.clipId))
                  : pending
              )
            }
          >
            {translate('gallery.videoReview.speechApplySelected')}
          </ReviewButton>
        </ReviewDetailDrawerFooter>
      )}
    </div>
  );
}

export function TextVoiceStatus({
  operation,
  source,
}: {
  operation: VoiceOperation;
  source: VoiceSource;
}) {
  return (
    <>
      {operation.running && (
        <div role="status" className="review-text-form-status">
          <LoaderCircle size={14} className="animate-spin" aria-hidden="true" />
          {translate('gallery.videoReview.textVoiceWaiting').replace(
            '{seconds}',
            String(operation.elapsed)
          )}
          <span className="tabular-nums">
            {operation.completed} / {operation.total}
          </span>
          <ReviewButton
            label={translate('common.actions.cancel')}
            leadingIcon={X}
            className={buttonClass}
            onClick={operation.cancel}
          >
            {translate('common.actions.cancel')}
          </ReviewButton>
        </div>
      )}
      {operation.error && (operation.error !== 'model' || source === 'ai') && (
        <p role="alert" className="review-text-form-alert">
          {translate(
            getAIProviderFailureKey(operation.providerFailureReason) ??
              textVoiceErrors[operation.error]
          )}
        </p>
      )}
    </>
  );
}
