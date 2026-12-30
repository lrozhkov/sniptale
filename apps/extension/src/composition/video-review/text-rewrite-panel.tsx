import { useStandaloneNavigationBlock } from './standalone-navigation';
import { getAIProviderFailureKey } from '../../features/ai/provider-failure-copy';
import { LoaderCircle, WandSparkles, X } from 'lucide-react';
import { ReviewButton, ReviewDetails, reviewTextButtonClassName } from './controls';
import { TextRewriteSettings } from '../../ui/video-text/rewrite/settings';
import { useReviewTextRewrite } from './use-text-rewrite';
import { TextRewriteProposal } from '../../ui/video-text/rewrite/proposal';
import type { ReviewTextVoiceAccess } from './use-text-voice';
import { translate } from '../../platform/i18n';
import { ReviewDetailDrawerFooter } from './preset-drawer';
import { ReviewTextInspectorForm } from './text-inspector-form';

const buttonClass = `${reviewTextButtonClassName} !h-auto min-h-8! whitespace-normal text-left`;
const errors = {
  stale: 'gallery.videoReview.speechChanged',
  'model-unavailable': 'gallery.videoReview.speechMissingModel',
  'too-large': 'gallery.videoReview.textRewriteBudget',
  invalid: 'gallery.videoReview.textRewriteInvalid',
  'invalid-response': 'gallery.videoReview.textRewriteInvalid',
  failed: 'gallery.videoReview.speechFailed',
} as const;

/** Uses the current inspector, existing fields and one disposable proposal, with no second dialog. */
export function ReviewTextRewriteForm(props: {
  access: ReviewTextVoiceAccess;
  ids: readonly string[];
  wholeDocument: boolean;
  onClose(): void;
  disabled?: boolean | undefined;
  embeddedHeader?: boolean | undefined;
}) {
  const operation = useReviewTextRewrite(props);
  const { preview } = operation;
  useStandaloneNavigationBlock(
    operation.running || (!operation.accepted && (!!preview || !!operation.options.prompt))
  );
  const error = operation.error ?? operation.disclosureError;
  const providerFailureKey = getAIProviderFailureKey(operation.providerFailureReason);
  const label = (key: keyof typeof errors) => translate(errors[key]);
  const mode = translate(
    operation.options.mode === 'script'
      ? 'gallery.videoReview.textRewriteScript'
      : 'gallery.videoReview.textRewritePhrases'
  );
  const settings = (
    <TextRewriteSettings
      options={operation.options}
      catalog={operation.catalog}
      modelId={operation.modelId}
      locked={!!props.disabled || operation.running || !!preview}
      wholeDocument={props.wholeDocument}
      windowFallback={(preview?.context ?? operation.disclosure?.context)?.window}
      resultDuration={operation.resultDuration}
      catalogError={operation.catalogError}
      selectionPending={operation.selectionPending}
      selectionUnavailable={operation.selectionUnavailable}
      unavailableModelName={operation.unavailableModelName}
      selectionFailed={operation.selectionFailed}
      onOptionsChange={(change) => operation.setOptions((current) => ({ ...current, ...change }))}
      onModelChange={operation.setModelId}
      onReloadModels={operation.reloadModels}
    />
  );
  return (
    <ReviewTextInspectorForm
      dataUi="gallery.videoReview.textRewrite"
      title={translate('gallery.videoReview.textRewriteTitle')}
      onBack={props.onClose}
      embeddedHeader={props.embeddedHeader}
      backDisabled={operation.running}
      backOnEscape
    >
      <div className="review-text-form-grid">
        <div className="review-text-form-primary sniptale-parameter-stack min-w-0">
          {props.wholeDocument || props.ids.length > 1 ? (
            <p className="review-text-form-note">
              {translate(
                props.wholeDocument
                  ? 'gallery.videoReview.textRewriteAllScope'
                  : 'gallery.videoReview.textRewriteSelectedScope'
              ).replace('{count}', String(props.ids.length))}
            </p>
          ) : null}
          {preview?.proposal ? (
            <ReviewDetails
              preferenceId="text-rewrite-request"
              label={`${translate('gallery.videoReview.textRewriteMode')} · ${mode}`}
            >
              {settings}
            </ReviewDetails>
          ) : (
            settings
          )}
          <p className="review-text-form-note">
            {translate('gallery.videoReview.textRewriteDisclosure')}
          </p>
          {!props.access.session.getSnapshot().autosaveEnabled ? (
            <p className="review-text-form-note">
              {translate('gallery.videoReview.textVoiceSaveDisclosure')}
            </p>
          ) : null}
          {error && (
            <p role="alert" className="review-text-form-alert">
              {providerFailureKey
                ? translate(providerFailureKey)
                : label(error in errors ? (error as keyof typeof errors) : 'failed')}
            </p>
          )}
          {operation.running ? (
            <div role="status" className="review-text-form-status">
              <LoaderCircle size={14} className="animate-spin" />
              {translate('gallery.videoReview.textRewriteWaiting').replace(
                '{seconds}',
                String(operation.elapsed)
              )}
              {!operation.applying && (
                <ReviewButton
                  label={translate('common.actions.cancel')}
                  leadingIcon={X}
                  className={buttonClass}
                  onClick={operation.cancel}
                >
                  {translate('common.actions.cancel')}
                </ReviewButton>
              )}
            </div>
          ) : (
            !preview && (
              <ReviewDetailDrawerFooter>
                <ReviewButton
                  primary
                  label={translate('gallery.videoReview.textRewriteStart')}
                  leadingIcon={WandSparkles}
                  className="review-text-footer-command"
                  disabled={
                    !!props.disabled ||
                    !operation.disclosure ||
                    !operation.modelId ||
                    operation.selectionPending
                  }
                  onClick={operation.start}
                >
                  {translate('gallery.videoReview.textRewriteStart')}
                </ReviewButton>
              </ReviewDetailDrawerFooter>
            )
          )}
        </div>
        {preview?.proposal && (
          <div className="review-text-form-secondary min-w-0">
            <TextRewriteProposal
              context={preview.context}
              proposal={preview.proposal}
              running={operation.running}
              accepted={operation.accepted}
              receiptMode={preview.receiptMode}
              disabled={props.disabled}
              onEdit={operation.edit}
              onApply={operation.apply}
              onDiscard={operation.discard}
            />
          </div>
        )}
      </div>
    </ReviewTextInspectorForm>
  );
}
