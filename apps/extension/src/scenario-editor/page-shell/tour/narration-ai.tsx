import { SpeechSynthesisProfileFields } from '../../../ui/video-text/speech/profile';
import { InformationDisclosure } from '../../../ui/compact-inspector-controls/disclosure';
import { getAIProviderFailureKey } from '../../../features/ai/provider-failure-copy';
import { useEffect, useRef, useState } from 'react';
import type { AISpeechModelParameters } from '../../../contracts/settings/model-operation';
import type { ScenarioNarrationText } from '../../../features/scenario/project/public';
import { useAIScenarioModelSelection } from '../../../workflows/ai-settings/use-scenario-model-selection';
import type { ScenarioNarrationPreview } from '../../../workflows/scenario-narration/generation';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { Translate, TranslationKey } from '../../../platform/i18n';
import type { AIConnectionReason } from '../../../contracts/settings/ai-catalog';
import {
  scenarioNarrationTargetKey,
  useScenarioNarrationAI,
  type ScenarioNarrationAccess,
} from './use-narration-ai';

function narrationFailureKey(reason?: AIConnectionReason | null): TranslationKey {
  return getAIProviderFailureKey(reason) ?? 'scenario.editor.guideOperationFailed';
}

type Profile = AISpeechModelParameters & { modelId: string };
/** Scenario-local form composes the checked model catalog and page-owned commands. */
export function TourNarrationAI({
  targets,
  access,
  disabled,
  t,
}: {
  targets: readonly ScenarioNarrationText[];
  access: ScenarioNarrationAccess;
  disabled: boolean;
  t: Translate;
}) {
  const form = useRef<HTMLElement>(null);
  useEffect(() => {
    form.current?.focus();
  }, []);
  const selection = useAIScenarioModelSelection('scenario-speech');
  const catalog = selection.configuration;
  const [profile, setProfile] = useState<Profile | null>(null);
  const profileReset = useRef<string | null>(null);
  const [approved, setApproved] = useState<string | null>(null);
  const [selected, setSelected] = useState(() => new Set(targets.map(scenarioNarrationTargetKey)));
  const operation = useScenarioNarrationAI(
    access,
    targets.filter((target) => selected.has(scenarioNarrationTargetKey(target))),
    async (frozenProfile, approvedSelection, signal) => {
      const prepared = await selection.prepareModelSelection(signal);
      const model = prepared.catalog.models.find((entry) => entry.id === prepared.modelId);
      const provider = prepared.catalog.providers.find((entry) => entry.id === model?.providerId);
      if (
        !model ||
        prepared.modelId !== frozenProfile.modelId ||
        prepared.modelId !== approvedSelection.modelId ||
        model.providerId !== approvedSelection.approvedProviderId ||
        model.modelCode !== approvedSelection.approvedModelCode ||
        provider?.destinationBinding !== approvedSelection.approvedDestination
      )
        throw new Error('model-unavailable');
    }
  );
  const { resetUnacceptedPreviews } = operation;
  useEffect(() => {
    if (selection.selectionPending) return;
    const replace = profileReset.current === selection.modelId && !selection.selectionFailed;
    profileReset.current = null;
    const model = catalog?.models.find((entry) => entry.id === selection.modelId);
    if (!model) return;
    if (profile?.modelId === model.id && !replace) return;
    const provider = catalog?.providers.find((entry) => entry.id === model.providerId);
    const next: Profile = model.audio?.speech
      ? { modelId: model.id, ...model.audio.speech }
      : {
          modelId: model.id,
          voiceId: '',
          responseFormat: provider?.connectionType === 'google' ? 'wav' : 'mp3',
        };
    if (resetUnacceptedPreviews()) setProfile(next);
  }, [
    catalog,
    selection.modelId,
    selection.selectionPending,
    selection.selectionFailed,
    profile,
    resetUnacceptedPreviews,
  ]);
  const model = catalog?.models.find((entry) => entry.id === profile?.modelId);
  const provider = catalog?.providers.find((entry) => entry.id === model?.providerId);
  const approvedSelection =
    model && provider?.destinationBinding
      ? {
          modelId: model.id,
          approvedProviderId: provider.id,
          approvedModelCode: model.modelCode,
          approvedDestination: provider.destinationBinding,
        }
      : null;
  const approvalKey = approvedSelection ? JSON.stringify(approvedSelection) : null;
  const isApproved = approvalKey !== null && approved === approvalKey;
  useEffect(() => setApproved(null), [approvalKey]);
  const attemptBusy = operation.running || operation.applying;
  const busy = attemptBusy || selection.selectionPending;
  return (
    <section
      ref={form}
      tabIndex={-1}
      data-tour-narration-ai
      className="tour-narration-ai"
      aria-label={t('scenario.editor.tourNarrationAI')}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') event.stopPropagation();
      }}
    >
      <div className="tour-narration-ai-body sniptale-parameter-stack">
        <p className="guide-inspector-hint">{t('scenario.editor.tourNarrationAISave')}</p>
        {targets.length > 1 && (
          <fieldset disabled={busy || disabled} className="space-y-2">
            <legend className="text-xs">{t('scenario.editor.tourNarrationAITargets')}</legend>
            {targets.map((target) => {
              const key = scenarioNarrationTargetKey(target);
              return (
                <label key={key} className="tour-narration-ai-target">
                  <input
                    type="checkbox"
                    className="sniptale-parameter-check"
                    data-ai-target={target.objectId}
                    checked={selected.has(key)}
                    onChange={(event) =>
                      setSelected((current) => {
                        const next = new Set(current);
                        if (event.target.checked) next.add(key);
                        else next.delete(key);
                        return next;
                      })
                    }
                  />
                  <span>{target.text}</span>
                </label>
              );
            })}
          </fieldset>
        )}
        <fieldset disabled={busy || disabled}>
          <SpeechSynthesisProfileFields
            catalog={catalog}
            loading={!catalog && !selection.configurationFailed}
            profile={profile ?? undefined}
            preferenceId="tour.narration.profile.advanced"
            speedControl="exact"
            onSelectModel={(id) => {
              if (
                !id ||
                selection.selectionPending ||
                !catalog?.models.some((entry) => entry.id === id)
              )
                return;
              profileReset.current = id;
              selection.chooseModel(id);
            }}
            onOpenModels={() => void selection.retryConfiguration()}
            onChange={(next) => {
              if (JSON.stringify(next) !== JSON.stringify(profile) && resetUnacceptedPreviews())
                setProfile(next);
            }}
          />
        </fieldset>
        {selection.configurationFailed && (
          <p role="alert" className="guide-inspector-hint">
            {t('scenario.editor.guideAiConfigurationFailed')}
          </p>
        )}
        {selection.selectionFailed && (
          <p role="alert" className="guide-inspector-hint">
            {t('scenario.editor.guideAiSelectionFailed')}
          </p>
        )}
        {selection.selectionUnavailable && (
          <p role="status" className="guide-inspector-hint">
            <bdi className="[overflow-wrap:anywhere]">{selection.unavailableModelName}</bdi>{' '}
            {t('scenario.editor.guideAiModelUnavailable')}
          </p>
        )}
        {selection.selectionPending && (
          <p role="status" className="guide-inspector-hint">
            {t('scenario.editor.loading')}
          </p>
        )}
        {(!catalog?.models.length ||
          selection.configurationFailed ||
          selection.selectionUnavailable) && (
          <ProductActionButton
            compact
            tone="secondary"
            onClick={() => void selection.retryConfiguration()}
            disabled={busy || disabled}
          >
            {t('gallery.videoReview.speechReloadModels')}
          </ProductActionButton>
        )}
        {provider && (
          <div className="tour-narration-ai-disclosure">
            <p>{t('gallery.videoReview.speechConsentText').replace('{provider}', provider.name)}</p>
            <InformationDisclosure label={t('common.actions.details')}>
              <p>
                {t(
                  profile?.instructions
                    ? 'gallery.videoReview.textVoicePromptSent'
                    : 'gallery.videoReview.textVoiceNoPrompt'
                )}
              </p>
              <p>{t('gallery.videoReview.textVoiceHistoryDisclosure')}</p>
            </InformationDisclosure>
            <label className="tour-narration-ai-target">
              <input
                className="sniptale-parameter-check"
                data-ai-consent
                type="checkbox"
                checked={isApproved}
                disabled={busy || disabled || !approvedSelection}
                onChange={(event) => setApproved(event.currentTarget.checked ? approvalKey : null)}
              />
              <span>{t('scenario.editor.tourNarrationAIConsent')}</span>
            </label>
          </div>
        )}
        {operation.running && (
          <p role="status" className="guide-inspector-hint">
            {t('scenario.editor.tourNarrationAIProgress')
              .replace('{done}', String(operation.completed))
              .replace('{total}', String(operation.total))}
          </p>
        )}
        {operation.failed && (
          <p role="alert" className="guide-inspector-hint">
            {t(narrationFailureKey(operation.providerFailureReason))}
          </p>
        )}
        <NarrationResults
          results={operation.ready}
          selected={selected}
          errors={operation.errors}
          disabled={disabled || busy}
          batch={targets.length > 1}
          onApply={operation.apply}
          t={t}
        />
        {targets
          .filter(
            (target) =>
              operation.errors[scenarioNarrationTargetKey(target)] &&
              !operation.ready.some(
                (entry) =>
                  scenarioNarrationTargetKey(entry.preview.scope.target) ===
                  scenarioNarrationTargetKey(target)
              )
          )
          .map((target) => (
            <p
              role="alert"
              className="guide-inspector-hint"
              key={scenarioNarrationTargetKey(target)}
            >
              {target.text}:{' '}
              {t(
                narrationFailureKey(
                  operation.errors[scenarioNarrationTargetKey(target)]?.providerReason
                )
              )}
            </p>
          ))}
      </div>
      <div className="tour-narration-ai-footer">
        <ProductActionButton
          compact
          data-ai-generate
          disabled={
            disabled ||
            busy ||
            !profile ||
            !profile.voiceId.trim() ||
            profile.modelId !== selection.modelId ||
            !approvedSelection ||
            !isApproved ||
            !operation.remaining
          }
          onClick={() => {
            if (
              profile &&
              profile.voiceId.trim() &&
              profile.modelId === selection.modelId &&
              approvedSelection &&
              isApproved
            )
              void operation.generate(profile, approvedSelection);
          }}
        >
          {t(
            targets.length > 1
              ? 'gallery.videoReview.speechGenerateSelected'
              : 'gallery.videoReview.speechGenerate'
          )}
        </ProductActionButton>
        {attemptBusy && (
          <ProductActionButton compact tone="secondary" onClick={operation.cancel}>
            {t('common.actions.cancel')}
          </ProductActionButton>
        )}
      </div>
    </section>
  );
}

/** Ready audio presentation keeps explicit Apply and accepted rows separate from attempt state. */
function NarrationResults({
  results,
  selected,
  errors,
  disabled,
  batch,
  onApply,
  t,
}: {
  results: ReturnType<typeof useScenarioNarrationAI>['ready'];
  selected: ReadonlySet<string>;
  errors: ReturnType<typeof useScenarioNarrationAI>['errors'];
  disabled: boolean;
  batch: boolean;
  onApply(previews: readonly ScenarioNarrationPreview[]): Promise<void>;
  t: Translate;
}) {
  const ready = results
    .filter(
      (entry) =>
        !entry.accepted && selected.has(scenarioNarrationTargetKey(entry.preview.scope.target))
    )
    .map((entry) => entry.preview);
  return (
    <>
      {results.length > 0 && (
        <div className="space-y-3" data-ai-results>
          {results.map(({ preview, accepted }) => {
            const key = scenarioNarrationTargetKey(preview.scope.target);
            return (
              <div className="tour-narration-ai-result" key={key}>
                <p className="text-xs">{preview.text}</p>
                {!accepted && (
                  <audio
                    data-ai-preview
                    controls
                    preload="metadata"
                    src={preview.url}
                    className="max-w-full"
                    aria-label={t('scenario.editor.tourNarrationAIPreview')}
                  />
                )}
                {accepted ? (
                  <p role="status" className="text-xs">
                    {t('scenario.editor.tourNarrationAIApplied')}
                  </p>
                ) : (
                  <ProductActionButton
                    compact
                    data-ai-apply={preview.scope.target.objectId}
                    disabled={disabled}
                    onClick={() => void onApply([preview])}
                  >
                    {t('scenario.editor.tourNarrationAIApply')}
                  </ProductActionButton>
                )}
                {errors[key] && (
                  <p role="alert" className="guide-inspector-hint">
                    {t(narrationFailureKey(errors[key]?.providerReason))}
                  </p>
                )}
              </div>
            );
          })}
          {batch && (
            <ProductActionButton
              compact
              data-ai-apply-all
              disabled={disabled || !ready.length}
              onClick={() => void onApply(ready)}
            >
              {t('scenario.editor.tourNarrationAIApplyAll')}
            </ProductActionButton>
          )}
        </div>
      )}
    </>
  );
}
