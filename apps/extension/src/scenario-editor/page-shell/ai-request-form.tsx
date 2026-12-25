import { PencilLine, SlidersHorizontal, Images, Check } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { InspectorParameterRow } from '../../ui/compact-inspector-controls/layout';
import { GuideInspectorGroup } from './inspector';
import { GuideAiPromptField } from './ai-prompt-field';
import type { GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import { GuideAiScopePicker } from './ai-scope-picker';
import { AIModelSelector } from '../../features/ai/model-selector';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { Translate } from '../../platform/i18n';
import type { useGuideAiSession } from './use-ai-session';

/** Presents request scope, instructions, model and optional image context. */
export function GuideAiRequestForm({
  project,
  session,
  selectedStepId,
  selectedBlockId,
  disabled,
  onUseSelection,
  t,
}: {
  project: GuideProject;
  session: ReturnType<typeof useGuideAiSession>;
  selectedStepId: string | null;
  selectedBlockId: string | null;
  disabled: boolean;
  onUseSelection?: (() => void) | undefined;
  t: Translate;
}) {
  const {
    configuration,
    configurationFailed,
    selectionUnavailable,
    selectionFailed,
    retryConfiguration,
    modelId,
    chooseModel,
    instruction,
    writeInstruction,
    includeImages,
    chooseImages,
    pending,
    imageCount,
    modelAcceptsImages,
  } = session;
  const locked = pending || disabled;
  const framesLabel = t('scenario.editor.guideAiImageFrames').replace(
    '{count}',
    String(imageCount)
  );
  return (
    <>
      <GuideAiScopePicker
        project={project}
        session={session}
        selectedStepId={selectedStepId}
        selectedBlockId={selectedBlockId}
        disabled={locked}
        onUseSelection={onUseSelection}
        t={t}
      />
      <GuideInspectorGroup
        id="ai-instruction"
        icon={PencilLine}
        title={t('scenario.editor.guideAiInstruction')}
      >
        <GuideAiPromptField
          value={instruction}
          onChange={writeInstruction}
          disabled={locked}
          t={t}
        />
      </GuideInspectorGroup>
      <GuideInspectorGroup
        id="ai-parameters"
        icon={SlidersHorizontal}
        title={t('scenario.editor.guideAiParameters')}
      >
        <InspectorParameterRow label={t('scenario.editor.aiEditorModel')} stacked>
          <AIModelSelector
            loading={!configuration && !configurationFailed}
            models={configuration?.models ?? []}
            providers={configuration?.providers ?? []}
            selectedModelId={modelId}
            onSelect={chooseModel}
            disabled={locked}
          />
        </InspectorParameterRow>
        {!configuration && configurationFailed && (
          <p role="status" className="guide-ai-note">
            {t('scenario.editor.guideAiConfigurationFailed')}
          </p>
        )}
        {selectionFailed && <p role="alert">{t('scenario.editor.guideAiSelectionFailed')}</p>}
        {selectionUnavailable && (
          <p role="status" className="guide-ai-note">
            <bdi className="[overflow-wrap:anywhere]">{session.unavailableModelName}</bdi>{' '}
            {t('scenario.editor.guideAiModelUnavailable')}
          </p>
        )}
        {configurationFailed && (
          <ProductActionButton
            compact
            tone="secondary"
            className="guide-ai-retry"
            disabled={locked}
            onClick={retryConfiguration}
          >
            {t('scenario.editor.guideAiRetry')}
          </ProductActionButton>
        )}
        {configuration && !configuration.models.length && (
          <p className="guide-ai-note">{t('scenario.editor.guideAiConfigure')}</p>
        )}
        {imageCount > 0 && (
          <div className="guide-ai-attachments">
            <ContentToolbarButton
              tone="property"
              className="guide-ai-chip"
              title={framesLabel}
              aria-pressed={includeImages}
              disabled={locked || !modelAcceptsImages}
              onClick={() => chooseImages(!includeImages)}
            >
              {includeImages ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <Images size={14} aria-hidden="true" />
              )}
              <span>{framesLabel}</span>
            </ContentToolbarButton>
            {modelId && !modelAcceptsImages && (
              <small>{t('scenario.editor.guideAiImageUnavailable')}</small>
            )}
          </div>
        )}
      </GuideInspectorGroup>
    </>
  );
}
