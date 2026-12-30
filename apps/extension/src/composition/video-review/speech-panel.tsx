import { useSequenceSpeech, originalAudition, previewRecognition } from './sequence-speech';
import { clipEnd, sequenceDuration } from '../../features/video/review/montage/clock';
import { sequenceRecordingMicrophones } from '../../features/video/review/montage/audio';
import { useAudioPresets } from '../audio-preset-resources/use-audio-presets';
import {
  ReviewAudioPresetControls,
  renderReviewAudioEffectAdd,
  useTemplateOriginal,
} from './audio-preset-drawer';
import { AudioProcessingFields } from '../../ui/audio/processing-fields';
import type { AudioProcessing } from '@sniptale/runtime-contracts/audio-effects';
import type { QuickEditOriginalAudio } from '../../features/video/review/advanced/types';
import type { ReviewBeforeAction } from './note-transitions';
import type { ReviewSpeechFlushRegistration } from './speech-edit-guard';
import type { useReviewAudio } from './use-review-audio';
import type { LoadedReview } from './use-session';
import { getAIProviderFailureKey } from '../../features/ai/provider-failure-copy';
import { useContext, useRef, useState, type ReactNode } from 'react';
import { EnhanceSpeech } from './speech-enhancement';
import { SpeechAccessContext } from './use-speech-enhancement';
import { SequenceSoundSelection } from './sequence-audio';
import {
  ArrowRight,
  AudioLines,
  Check,
  ChevronDown,
  FileText,
  LoaderCircle,
  Mic,
  PanelsTopLeft,
  RefreshCw,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  CheckboxField,
  NumericRow,
  SelectField,
  TextareaField,
} from '../../ui/compact-inspector-controls';
import { TextWithOverflowHint } from '../../ui/compact-inspector-controls/overflow-hint';
import { ReviewInspectorSections, type ReviewInspectorSection } from './inspector-sections';
import { SpeechTranscriptionModelField } from './speech-profile';
import { ReviewTextPhrase } from './speech-phrase';
import { useReviewText } from './use-review-text';
import { useReviewRecognition, type ReviewRecognitionAccess } from './use-recognition';
import {
  reviewTextOrigins,
  type ReviewTextFragment,
} from '../../features/video/review/text-document';
import { translate } from '../../platform/i18n';
import { ReviewButton, reviewTextButtonClassName, reviewTimeLabel } from './controls';

type Props = ReviewRecognitionAccess & {
  speechSource?: ReturnType<typeof useSequenceSpeech>;
  sound?: (applying: boolean) => ReactNode;
  soundSections?: (applying: boolean) => readonly ReviewInspectorSection[];
  renderInspectorSections?:
    | ((sections: readonly ReviewInspectorSection[]) => ReactNode)
    | undefined;
  renderSections?: (recognition: ReviewInspectorSection, applying: boolean) => ReactNode;
  mainVideo?: HTMLVideoElement | undefined;
  resultTime?: number | undefined;
  onJump?(time: number): void;
  onSelectText?(id: string): void;
  onEnableAdvanced?(): void;
};
type Recognition = ReturnType<typeof useReviewRecognition>;
const buttonClass = reviewTextButtonClassName + ' !h-auto min-h-8! whitespace-normal text-left';

/** A separate microphone is linked by the recording group, never by file name or proximity. */
function LinkedMicrophone({ disabled }: { disabled: boolean }) {
  const access = useContext(SpeechAccessContext);
  const selection = useContext(SequenceSoundSelection);
  const sequence = access?.model.document.sequence;
  if (!access || !sequence || !selection) return null;
  const matching = sequenceRecordingMicrophones(sequence, access.track);
  const mic = matching[0];
  if (!mic) return null;
  const label = translate('gallery.videoReview.enhanceSpeechMic');
  return matching.length === 1 ? (
    <ReviewButton
      label={label}
      leadingIcon={Mic}
      className={buttonClass}
      disabled={disabled}
      onClick={() => selection.open(mic)}
    />
  ) : (
    <SelectField
      label={label}
      disabled={disabled}
      value=""
      placeholder={label}
      hideLabel
      options={matching.map((sound) => ({
        value: sound.id,
        label:
          translate('gallery.videoReview.sequenceSoundMic') +
          ' · ' +
          reviewTimeLabel(sound.start) +
          '–' +
          reviewTimeLabel(clipEnd(sound)),
      }))}
      onChange={(id) => {
        const selected = matching.find((item) => item.id === id);
        if (selected) selection.open(selected);
      }}
    />
  );
}

/** Original gain stays under the ordinary audio owner while recognition only proposes text. */
export function ReviewOriginalSpeechPanel(
  props: Omit<Props, 'target' | 'sound'> & {
    masterAudio: { volume: number; muted: boolean; audioProcessing?: AudioProcessing };
    onProcessingChange?(value: AudioProcessing | undefined): void;
    onMasterVolumeChange(volume: number): void;
    masterDisabled: boolean;
    recognitionEnabled?: boolean;
    readAuditionPosition?: (() => number) | undefined;
  }
) {
  const {
    masterAudio,
    onProcessingChange,
    onMasterVolumeChange,
    masterDisabled,
    recognitionEnabled = true,
    readAuditionPosition,
    ...speech
  } = props;
  const ownerKey = JSON.stringify(['gallery-original', props.original?.sourceAssetId]);
  const presets = useAudioPresets(ownerKey, masterAudio.audioProcessing);
  const window = originalAudition(
    props.speechSource,
    props.selection,
    () => readAuditionPosition?.() ?? props.mainVideo?.currentTime ?? 0
  );
  const audition = props.original && window ? { asset: props.original.file, ...window } : undefined;
  useTemplateOriginal(
    audition,
    JSON.stringify([props.occurrenceId, props.selection?.start, props.selection?.end])
  );
  const volume = (applying: boolean) => (
    <NumericRow
      appearance="plain"
      label={translate('gallery.videoReview.volume')}
      rangePresentation="field"
      scrub={{ min: 0, max: 200, step: 1 }}
      unit="%"
      min={0}
      max={200}
      step={1}
      precision={0}
      enterBehavior="blur"
      disabled={masterDisabled || applying}
      value={masterAudio.volume * 100}
      onPreviewValue={() => undefined}
      onCommitValue={(value) => {
        if (!masterDisabled && !applying) onMasterVolumeChange(value / 100);
      }}
    />
  );
  const soundSections = (applying: boolean): readonly ReviewInspectorSection[] => [
    {
      id: 'audio',
      label: translate('gallery.videoReview.volume'),
      icon: AudioLines,
      content: volume(applying),
    },
    ...(onProcessingChange
      ? [
          {
            id: 'audio-effects',
            label: translate('audioProcessing.title'),
            icon: SlidersHorizontal,
            content: (
              <>
                <EnhanceSpeech scope={{ kind: 'original' }} disabled={masterDisabled || applying} />
                <LinkedMicrophone disabled={masterDisabled || applying} />
                <ReviewAudioPresetControls
                  key={ownerKey}
                  {...presets}
                  audition={audition}
                  hasValue={!!masterAudio.audioProcessing}
                  disabled={masterDisabled || applying}
                  onApply={onProcessingChange}
                />
                <AudioProcessingFields
                  key={props.original?.sourceAssetId}
                  createDefaultProcessing={presets.createDefaultProcessing}
                  renderAdd={(controls) =>
                    renderReviewAudioEffectAdd(controls, audition, masterAudio.audioProcessing)
                  }
                  value={masterAudio.audioProcessing}
                  disabled={masterDisabled || applying}
                  onChange={onProcessingChange}
                />
              </>
            ),
          },
        ]
      : []),
  ];
  if (!recognitionEnabled)
    return props.renderInspectorSections ? (
      props.renderInspectorSections(soundSections(false))
    ) : (
      <ReviewInspectorSections sections={soundSections(false)} />
    );
  return (
    <ReviewSpeechPanel {...speech} target={{ kind: 'original' }} soundSections={soundSections} />
  );
}

/** Explicit source and selected voiceover commands share one canonical recognition workflow. */
export function ReviewSpeechPanel(props: Props) {
  const recognition = useReviewRecognition(props);
  const [resultView, setResultView] = useState<RecognitionResultView>();
  const job = recognition.proposal?.job;
  const view =
    job &&
    (resultView?.jobId === job.id
      ? resultView
      : { jobId: job.id, expanded: null, limit: 50, edited: false });
  const linkedTextId =
    props.target.kind === 'voiceover'
      ? recognition.snapshot.document.advancedContent.audio.voiceover.find(
          (clip) => props.target.kind === 'voiceover' && clip.id === props.target.clipId
        )?.textSnapshot?.textId
      : undefined;
  const related =
    recognition.snapshot.document.advancedContent.text?.fragments.filter(
      (fragment) =>
        fragment.id === linkedTextId ||
        (reviewTextOrigins(fragment).length > 0 &&
          reviewTextOrigins(fragment).every(
            (origin) =>
              origin.kind === props.target.kind &&
              (props.target.kind === 'original'
                ? origin.occurrenceId === props.occurrenceId
                : origin.clipId === props.target.clipId)
          ))
    ) ?? [];
  const section: ReviewInspectorSection = {
    id: 'recognition',
    label: translate('gallery.videoReview.recognitionTitle'),
    icon: FileText,
    content: (
      <div className="min-w-0 sniptale-parameter-stack">
        <RecognitionSettings
          recognition={recognition}
          access={props}
          pendingEdits={!!view?.edited && !recognition.accepted}
        />
        <RecognitionFeedback recognition={recognition} />
        {view && (
          <RecognitionResult
            key={view.jobId}
            recognition={recognition}
            access={props}
            view={view}
            onViewChange={setResultView}
          />
        )}
        {related.length > 0 && props.onSelectText && (
          <RecognitionRelatedText
            fragments={related}
            onSelect={props.onSelectText}
            disabled={recognition.running}
          />
        )}
      </div>
    ),
  };
  const renderInspectorSections =
    props.renderInspectorSections ??
    ((sections: readonly ReviewInspectorSection[]) => (
      <ReviewInspectorSections sections={sections} />
    ));
  return (
    <section
      className={
        props.renderInspectorSections ? 'flex min-h-0 min-w-0 flex-1 flex-col' : 'min-w-0 space-y-3'
      }
      data-ui="gallery.videoReview.speechPanel"
      onKeyDown={(event) => event.stopPropagation()}
    >
      {props.renderSections
        ? props.renderSections(section, recognition.applying)
        : renderInspectorSections([
            ...(props.soundSections
              ? props.soundSections(recognition.applying)
              : props.sound
                ? [
                    {
                      id: 'audio',
                      label: translate('gallery.videoReview.volume'),
                      icon: AudioLines,
                      content: props.sound(recognition.applying),
                    },
                  ]
                : []),
            section,
          ])}
    </section>
  );
}

/** Related authored and recognized text share the existing compact navigation controls. */
function RecognitionRelatedText(props: {
  fragments: readonly ReviewTextFragment[];
  onSelect(id: string): void;
  disabled: boolean;
}) {
  const [limit, setLimit] = useState(50);
  return (
    <div className="space-y-1">
      <p className="review-text-form-note">
        {translate('gallery.videoReview.recognitionRelatedText')}
      </p>
      {props.fragments.slice(0, limit).map((fragment) => (
        <ReviewButton
          key={fragment.id}
          label={fragment.text}
          className={buttonClass}
          disabled={props.disabled}
          onClick={() => props.onSelect(fragment.id)}
        >
          <TextWithOverflowHint className="block truncate" text={fragment.text} />
        </ReviewButton>
      ))}
      {props.fragments.length > limit && (
        <ReviewButton
          label={translate('gallery.videoReview.textFragmentMore')}
          leadingIcon={ChevronDown}
          className={buttonClass}
          onClick={() => setLimit((value) => value + 50)}
        >
          {translate('gallery.videoReview.textFragmentMore')}
        </ReviewButton>
      )}
    </div>
  );
}

/** Source disclosure stays independent of model/provider consent and never widens a lost selection. */
function recognitionSourceDisclosure(
  recognition: Pick<Recognition, 'selectionOnly' | 'selectionUnavailable'>,
  access: Pick<Props, 'target' | 'selection' | 'occurrenceId'>
) {
  return {
    selectable:
      access.target.kind === 'original' && !!(access.selection || recognition.selectionOnly),
    label: recognition.selectionUnavailable
      ? 'gallery.videoReview.recognitionSelectionMissing'
      : recognition.selectionOnly
        ? access.occurrenceId
          ? 'gallery.videoReview.recognitionClipSelection'
          : 'gallery.videoReview.recognitionOriginalScopeSelection'
        : access.target.kind === 'original'
          ? access.occurrenceId
            ? 'gallery.videoReview.recognitionClipAll'
            : 'gallery.videoReview.recognitionOriginalScopeAll'
          : 'gallery.videoReview.recognitionScopeAll',
  } as const;
}

/** Approval is bound to the displayed provider and captured model, never inferred from a changed selector. */
function RecognitionSettings({
  recognition,
  access,
  pendingEdits,
}: {
  recognition: Recognition;
  access: Props;
  pendingEdits: boolean;
}) {
  const [consenting, setConsenting] = useState<string | null>(null);
  const approved = useRef(new Set<string>());
  const model = recognition.catalogs?.transcription.models.find(
    (entry) => entry.id === recognition.modelId
  );
  const provider = recognition.catalogs?.transcription.providers.find(
    (entry) => entry.id === model?.providerId
  );
  const approvalKey = JSON.stringify([
    provider?.id,
    provider?.incarnation,
    provider?.connectionType,
    provider?.destinationBinding,
    recognition.modelId,
    access.target.kind === 'original' ? access.occurrenceId : access.target.clipId,
    recognition.selectionOnly ? [access.selection?.start, access.selection?.end] : 'whole',
    recognition.multimodal ? 'audio-instructions' : 'audio',
  ]);
  const disabled = recognition.running || recognition.selectionPending || !!consenting;
  const hasModels = (recognition.catalogs?.transcription.models.length ?? 0) > 0;
  const loadingModels = !recognition.catalogs && !recognition.configurationFailed;
  const catalogEmpty = !!recognition.catalogs && !hasModels;
  const showModelSelector =
    loadingModels ||
    hasModels ||
    (!recognition.configurationFailed && !recognition.modelUnavailable);
  const showModelReload =
    !loadingModels &&
    (catalogEmpty ||
      recognition.configurationFailed ||
      recognition.modelUnavailable ||
      recognition.error === 'model');
  const modelError = recognition.configurationFailed
    ? 'aiModal.modelCatalogFailed'
    : recognition.selectionFailed
      ? 'aiModal.modelSelectionSaveFailed'
      : recognition.modelUnavailable
        ? 'aiModal.modelSelectionUnavailable'
        : null;
  const scope = recognitionSourceDisclosure(recognition, access);
  const sourceUnavailable = access.sourceAudioAvailable === false;
  const startBlocked =
    pendingEdits ||
    recognition.selectionPending ||
    sourceUnavailable ||
    recognition.selectionUnavailable;
  const sourceNotice = sourceUnavailable
    ? 'gallery.videoReview.originalAudioUnavailable'
    : recognition.selectionUnavailable && !consenting && recognition.error !== 'selection'
      ? scope.label
      : null;
  const label = translate(
    recognition.snapshot.autosaveEnabled
      ? 'gallery.videoReview.recognitionStart'
      : 'gallery.videoReview.recognitionSaveStart'
  );
  const reloadLabel = translate('gallery.videoReview.speechReloadModels');
  return (
    <div className="space-y-2">
      <fieldset disabled={disabled} className="min-w-0 sniptale-parameter-stack">
        {access.speechSource?.selector && (
          <fieldset className="min-w-0 m-0 p-0 border-0" disabled={pendingEdits}>
            {access.speechSource.selector}
          </fieldset>
        )}
        {showModelSelector && (
          <SpeechTranscriptionModelField
            speech={recognition}
            onOpenModels={recognition.reloadModels}
          />
        )}
        {modelError && (
          <p
            role="alert"
            className={
              recognition.configurationFailed || recognition.selectionFailed
                ? 'review-text-form-alert'
                : 'review-text-form-note'
            }
          >
            {recognition.modelUnavailable && recognition.rememberedModelName ? (
              <>
                <bdi className="[overflow-wrap:anywhere]">
                  {recognition.rememberedModelName}
                </bdi>{' '}
              </>
            ) : null}
            {translate(modelError)}
          </p>
        )}
        {showModelReload && (
          <div className="review-text-form-status">
            <ReviewButton
              label={reloadLabel}
              leadingIcon={RefreshCw}
              className="review-text-footer-command"
              onClick={() => {
                recognition.clearError();
                void recognition.reloadModels();
              }}
            >
              {reloadLabel}
            </ReviewButton>
          </div>
        )}
        {!recognition.multimodal && (
          <SelectField
            label={translate('gallery.videoReview.recognitionGrouping')}
            value={recognition.grouping}
            options={[
              {
                value: 'sentences',
                label: translate('gallery.videoReview.recognitionSentences'),
              },
              {
                value: 'sentences-pauses',
                label: translate('gallery.videoReview.recognitionPauses'),
              },
            ]}
            onChange={(value) => {
              if (value === 'sentences' || value === 'sentences-pauses')
                recognition.setGrouping(value);
            }}
          />
        )}
        {recognition.multimodal && <MultimodalRecognitionSettings recognition={recognition} />}
        {scope.selectable && (
          <CheckboxField
            value={recognition.selectionOnly}
            onChange={recognition.setSelectionOnly}
            label={translate('gallery.videoReview.recognitionSelection')}
          />
        )}
        {sourceNotice && (
          <p role="status" className="review-text-form-note">
            {translate(sourceNotice)}
          </p>
        )}
        {pendingEdits && !recognition.running && !recognition.proposal?.receipt && (
          <p role="status" className="review-text-form-note">
            {translate('gallery.videoReview.recognitionPendingEdits')}
          </p>
        )}
        <div className="review-text-form-actions">
          <ReviewButton
            primary
            label={label}
            leadingIcon={FileText}
            className="review-text-footer-command"
            disabled={!model || !provider || startBlocked}
            onClick={() => {
              if (!provider) return;
              if (approved.current.has(approvalKey)) recognition.recognize(provider.id);
              else setConsenting(approvalKey);
            }}
          >
            {label}
          </ReviewButton>
        </div>
      </fieldset>
      {consenting && provider && (
        <div
          className={
            'sniptale-parameter-stack min-w-0 rounded-[var(--sniptale-radius-sm)] ' +
            'border border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-input)] p-2'
          }
        >
          <p className="review-text-form-note !px-0 font-medium text-[var(--sniptale-color-text-primary)]">
            {translate(
              recognition.multimodal
                ? 'gallery.videoReview.speechConsentAudioInstructions'
                : 'gallery.videoReview.speechConsentAudio'
            ).replace('{provider}', provider.name)}{' '}
            · {model?.displayName}
          </p>
          <p className="review-text-form-note !px-0">{translate(scope.label)}</p>
          {!recognition.snapshot.autosaveEnabled && (
            <p className="review-text-form-note !px-0">
              {translate('gallery.videoReview.textVoiceSaveDisclosure')}
            </p>
          )}
          <p className="review-text-form-note !px-0">
            {translate('gallery.videoReview.recognitionHistoryDisclosure')}
          </p>
          <div className="review-text-form-actions !mx-0">
            <ReviewButton
              label={translate('common.actions.cancel')}
              leadingIcon={X}
              className="review-text-footer-command"
              onClick={() => setConsenting(null)}
            >
              {translate('common.actions.cancel')}
            </ReviewButton>
            <ReviewButton
              primary
              label={translate('gallery.videoReview.speechConsentContinue')}
              leadingIcon={ArrowRight}
              className="review-text-footer-command"
              disabled={consenting !== approvalKey || recognition.running || startBlocked}
              onClick={() => {
                if (consenting !== approvalKey) return;
                approved.current.add(approvalKey);
                setConsenting(null);
                recognition.recognize(provider.id);
              }}
            >
              {translate('gallery.videoReview.speechConsentContinue')}
            </ReviewButton>
          </div>
        </div>
      )}
    </div>
  );
}

function RecognitionFeedback({ recognition }: { recognition: Recognition }) {
  const hasModelError =
    recognition.configurationFailed || recognition.selectionFailed || recognition.modelUnavailable;
  return (
    <>
      {recognition.selectionPending && !recognition.running && (
        <p role="status" className="sr-only">
          {translate('common.states.saving')}
        </p>
      )}
      {recognition.running && (
        <div role="status" className="review-text-form-status">
          <LoaderCircle size={14} className="animate-spin" />
          {translate('gallery.videoReview.textVoiceWaiting').replace(
            '{seconds}',
            String(recognition.elapsed)
          )}
          <span>
            {recognition.completed} / {recognition.total}
          </span>
          {!recognition.applying && (
            <ReviewButton
              label={translate('common.actions.cancel')}
              leadingIcon={X}
              className="review-text-footer-command"
              onClick={recognition.cancel}
            >
              {translate('common.actions.cancel')}
            </ReviewButton>
          )}
        </div>
      )}
      {recognition.error && !hasModelError && (
        <p role="alert" className="review-text-form-alert">
          {translate(
            getAIProviderFailureKey(recognition.providerFailureReason) ??
              (recognition.error === 'too-large'
                ? 'gallery.videoReview.recognitionTooLarge'
                : recognition.error === 'invalid-response'
                  ? 'gallery.videoReview.recognitionInvalidResponse'
                  : recognition.error === 'selection'
                    ? 'gallery.videoReview.recognitionSelectionMissing'
                    : recognition.error === 'stale'
                      ? 'gallery.videoReview.speechChanged'
                      : recognition.error === 'model'
                        ? 'gallery.videoReview.speechMissingModel'
                        : 'gallery.videoReview.speechFailed')
          )}
        </p>
      )}
    </>
  );
}

type RecognitionResultView = {
  jobId: string;
  expanded: string | null;
  limit: number;
  edited: boolean;
};

/** The panel keeps the open phrase and page for this proposal across presentation changes. */
function RecognitionResult({
  recognition,
  access,
  view,
  onViewChange,
}: {
  recognition: Recognition;
  access: Props;
  view: RecognitionResultView;
  onViewChange(view: RecognitionResultView): void;
}) {
  const editor = useReviewText({
    local: true,
    document: previewRecognition(recognition.proposal?.document, access.speechSource),
    setText: (update) =>
      recognition.setText((current) => {
        const next = update(current);
        if (!view.edited && next && next !== current) onViewChange({ ...view, edited: true });
        return next;
      }),
    sourceDuration: recognition.snapshot.document.sequence
      ? sequenceDuration(
          recognition.snapshot.document.sequence,
          recognition.snapshot.document.advancedContent.audio
        )
      : recognition.snapshot.snapshot.workspace.source.duration,
    edits: recognition.snapshot.document.edits,
    sourceTime: access.mainVideo?.currentTime ?? 0,
    select: () => undefined,
    seek: (time) => access.onJump?.(time),
    pause: () => access.mainVideo?.pause(),
  });
  const proposal = recognition.proposal;
  if (!proposal) return null;
  const { expanded, limit } = view;
  const busy = recognition.running || recognition.accepted || !!proposal.receipt;
  const applyLabel = translate(
    recognition.snapshot.autosaveEnabled
      ? 'gallery.videoReview.recognitionApply'
      : 'gallery.videoReview.recognitionSaveApply'
  );
  return (
    <section
      className="min-w-0 sniptale-parameter-stack"
      data-ui="gallery.videoReview.recognitionResult"
      aria-label={translate('gallery.videoReview.recognitionPreview')}
    >
      {editor.document.fragments.some((fragment) => fragment.alignment !== 'word') && (
        <p className="review-text-form-note">
          {translate('gallery.videoReview.recognitionApproximate')}
        </p>
      )}
      {!editor.document.fragments.length && (
        <p role="status" className="review-text-form-note">
          {translate('gallery.videoReview.recognitionEmpty')}
        </p>
      )}
      {editor.error && (
        <p role="alert" className="review-text-form-alert">
          {translate('gallery.videoReview.textFragmentInvalid')}
        </p>
      )}
      {!recognition.accepted && proposal.job.relatedIds.length > 0 && (
        <SelectField
          label={translate('gallery.videoReview.recognitionMode')}
          value={recognition.mode}
          disabled={busy}
          options={[
            { value: 'add', label: translate('gallery.videoReview.recognitionAdd') },
            { value: 'replace', label: translate('gallery.videoReview.recognitionReplace') },
          ]}
          onChange={(value) => {
            if (value === 'add' || value === 'replace') recognition.setMode(value);
          }}
        />
      )}
      {!recognition.accepted && recognition.mode === 'replace' && (
        <p className="review-text-form-note">
          {translate('gallery.videoReview.recognitionReplaceHint')}
        </p>
      )}
      {proposal.receipt && !recognition.accepted && (
        <p className="review-text-form-note">
          {translate('gallery.videoReview.recognitionReceiptHint')}
        </p>
      )}
      {recognition.accepted ? (
        <div className="space-y-1">
          <p role="status" className="review-text-form-note">
            {translate('gallery.videoReview.recognitionAdded')}
          </p>
          {access.onEnableAdvanced && (
            <div className="review-text-form-status">
              <ReviewButton
                label={translate('gallery.videoReview.advancedEditing')}
                leadingIcon={PanelsTopLeft}
                className="review-text-footer-command"
                disabled={recognition.running}
                onClick={() => access.beforeAction(() => access.onEnableAdvanced?.())}
              >
                {translate('gallery.videoReview.advancedEditing')}
              </ReviewButton>
            </div>
          )}
        </div>
      ) : (
        <div className="review-text-form-actions">
          <ReviewButton
            label={translate('gallery.videoReview.recognitionDiscard')}
            leadingIcon={X}
            className="review-text-footer-command"
            disabled={busy}
            onClick={recognition.discard}
          >
            {translate('gallery.videoReview.recognitionDiscard')}
          </ReviewButton>
          <ReviewButton
            primary
            label={applyLabel}
            leadingIcon={Check}
            className="review-text-footer-command"
            disabled={recognition.running || !editor.document.fragments.length}
            onClick={recognition.apply}
          >
            {applyLabel}
          </ReviewButton>
        </div>
      )}
      {editor.document.fragments.slice(0, limit).map((fragment, index) => (
        <ReviewTextPhrase
          key={fragment.id}
          fragment={fragment}
          next={editor.document.fragments[index + 1]}
          editor={editor}
          expanded={expanded === fragment.id}
          index={index}
          busy={busy}
          limit={
            fragment.timeDomain === 'source'
              ? recognition.snapshot.snapshot.workspace.source.duration
              : editor.projection.resultDuration
          }
          onToggle={() =>
            onViewChange({ ...view, expanded: expanded === fragment.id ? null : fragment.id })
          }
          onJump={() => {
            access.mainVideo?.pause();
            access.onJump?.(editor.sourceInterval(fragment).start);
          }}
        />
      ))}
      {editor.document.fragments.length > limit && (
        <ReviewButton
          label={translate('gallery.videoReview.textFragmentMore')}
          leadingIcon={ChevronDown}
          className={buttonClass}
          onClick={() => onViewChange({ ...view, limit: limit + 50 })}
        >
          {translate('gallery.videoReview.textFragmentMore')}
        </ReviewButton>
      )}
    </section>
  );
}

function MultimodalRecognitionSettings({ recognition }: { recognition: Recognition }) {
  return (
    <div className="min-w-0 sniptale-parameter-stack">
      <SelectField
        label={translate('gallery.videoReview.recognitionProcessingMode')}
        value={recognition.recognitionMode}
        options={[
          { value: 'transcribe', label: translate('gallery.videoReview.recognitionVerbatim') },
          { value: 'rewrite', label: translate('gallery.videoReview.recognitionRewrite') },
        ]}
        onChange={(value) => {
          if (value === 'transcribe' || value === 'rewrite') recognition.setRecognitionMode(value);
        }}
      />
      <SelectField
        label={translate('gallery.videoReview.recognitionGrouping')}
        value={recognition.granularity}
        options={[
          { value: 'phrase', label: translate('gallery.videoReview.recognitionPhrases') },
          { value: 'sentence', label: translate('gallery.videoReview.recognitionSentences') },
          { value: 'paragraph', label: translate('gallery.videoReview.recognitionParagraphs') },
        ]}
        onChange={(value) => {
          if (value === 'phrase' || value === 'sentence' || value === 'paragraph')
            recognition.setGranularity(value);
        }}
      />
      {recognition.recognitionMode === 'rewrite' && (
        <TextareaField
          label={translate('gallery.videoReview.recognitionInstructions')}
          rows={3}
          maxLength={10000}
          value={recognition.prompt}
          onChange={recognition.setPrompt}
        />
      )}
    </div>
  );
}

/** Original speech controls bind to the existing audio and timeline authorities. */
export function ReviewSourceSpeechBinding({
  resource,
  originalAudio,
  recognitionEnabled,
  disabled,
  sourceAssetId,
  sourceAudioAvailable,
  selection,
  beforeAction,
  registerSpeechFlush,
  onEnableAdvanced,
  media,
  onOriginalChange,
  flush,
  renderInspectorSections,
}: {
  resource: LoadedReview;
  originalAudio: QuickEditOriginalAudio;
  recognitionEnabled: boolean;
  disabled: boolean;
  sourceAssetId: string;
  sourceAudioAvailable: boolean;
  selection: Parameters<typeof ReviewOriginalSpeechPanel>[0]['selection'];
  beforeAction: ReviewBeforeAction;
  registerSpeechFlush(owner: ReviewSpeechFlushRegistration): () => void;
  onEnableAdvanced?: (() => void) | undefined;
  media: {
    readVideo(): HTMLVideoElement | null;
    readPosition?(): { sourceTime: number };
    pause(): void;
    seek(time: number, playing?: boolean): void;
  };
  onOriginalChange: ReturnType<typeof useReviewAudio>['setOriginal'];
  flush(): Promise<void>;
  renderInspectorSections?: Props['renderInspectorSections'];
}) {
  const source = useSequenceSpeech();
  return (
    <ReviewOriginalSpeechPanel
      key={source?.active}
      occurrenceId={source?.active}
      speechSource={source}
      renderInspectorSections={renderInspectorSections}
      recognitionEnabled={recognitionEnabled}
      readAuditionPosition={() =>
        media.readPosition?.().sourceTime ?? media.readVideo()?.currentTime ?? 0
      }
      mainVideo={media.readVideo() ?? undefined}
      masterAudio={originalAudio}
      masterDisabled={disabled}
      onMasterVolumeChange={(volume) => onOriginalChange({ volume })}
      onProcessingChange={(audioProcessing) =>
        onOriginalChange({
          audioProcessing: audioProcessing ?? { version: 1, bypassed: true, effects: [] },
        })
      }
      onJump={(time) => {
        media.pause();
        media.seek(time, false);
      }}
      session={resource.session}
      original={
        source
          ? source.original
          : 'url' in resource.file
            ? undefined
            : { file: resource.file, sourceAssetId }
      }
      selection={selection}
      beforeAction={beforeAction}
      flushAdvanced={flush}
      registerSpeechFlush={registerSpeechFlush}
      sourceAudioAvailable={source ? !!source.choice : sourceAudioAvailable}
      {...(onEnableAdvanced ? { onEnableAdvanced } : {})}
    />
  );
}
