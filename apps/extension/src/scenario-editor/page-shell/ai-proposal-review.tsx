import { useId, useState, type Ref } from 'react';
import { ChevronDown } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { Translate, TranslationKey } from '../../platform/i18n';
import type { GuideAiChange } from '../../features/scenario/project/ai-proposal';
import type { useGuideAiSession } from './use-ai-session';
import { GuideAiChangeValue } from './ai-parameter-preview';

const operationLabels = {
  replaceStructure: 'scenario.editor.guideAiStructure',
  replaceStep: 'scenario.editor.guideAiComposition',
  replaceBlock: 'scenario.editor.guideAiBlockParameters',
  setDocumentParameters: 'scenario.editor.guideAiDocumentParameters',
  setStepTitle: 'scenario.editor.guideStepTitle',
  setHeading: 'scenario.editor.guideHeading',
  setText: 'scenario.editor.guideAddText',
  setNote: 'scenario.editor.guideAddNote',
  setImageCaption: 'scenario.editor.guideImageCaption',
  setImageAlt: 'scenario.editor.guideImageAlt',
  setStepParameters: 'scenario.editor.guideAiStepParameters',
  setBlockParameters: 'scenario.editor.guideAiBlockParameters',
} satisfies Record<GuideAiChange['operation']['type'], TranslationKey>;

export function GuideAiProposalReview({
  session,
  images,
  headingRef,
  t,
}: {
  session: ReturnType<typeof useGuideAiSession>;
  images: Record<string, string | null>;
  headingRef: Ref<HTMLHeadingElement>;
  t: Translate;
}) {
  const { proposal, pending, accepted, chooseChange, chooseAllChanges, proposalChanged } = session;
  if (!proposal) return null;
  const groups = new Map<string | null, Array<{ change: GuideAiChange; index: number }>>();
  for (const [index, change] of proposal.changes.entries()) {
    const target = 'stepId' in change.operation ? change.operation.stepId : null;
    const entries = groups.get(target) ?? [];
    entries.push({ change, index });
    groups.set(target, entries);
  }
  return (
    <div className="guide-ai-proposals">
      <h3 ref={headingRef} tabIndex={-1}>
        {t('scenario.editor.guideAiReview')}
      </h3>
      {!proposal.changes.length && (
        <p className="guide-ai-note">{t('scenario.editor.guideAiNoChanges')}</p>
      )}
      {proposal.changes.length > 1 && (
        <div className="guide-ai-selection-commands">
          <ProductActionButton
            compact
            tone="secondary"
            disabled={pending || proposalChanged || accepted.size === proposal.changes.length}
            onClick={() => chooseAllChanges(true)}
          >
            {t('scenario.editor.guideAiSelectAllChanges')}
          </ProductActionButton>
          <ProductActionButton
            compact
            tone="secondary"
            disabled={pending || proposalChanged || !accepted.size}
            onClick={() => chooseAllChanges(false)}
          >
            {t('scenario.editor.guideAiClearSelection')}
          </ProductActionButton>
        </div>
      )}
      {Array.from(groups, ([id, entries]) => (
        <section className="guide-ai-review-group" key={id ?? ''}>
          <h4>
            {id
              ? proposal.project.items.find((item) => item.id === id)?.title.trim() ||
                t('scenario.editor.untitledStep')
              : t('scenario.editor.guideAiAllSteps')}
          </h4>
          {entries.map(({ change, index }) => (
            <GuideAiReviewChange
              key={index}
              change={change}
              index={index}
              accepted={accepted.has(index)}
              disabled={pending || proposalChanged}
              onAccept={(value) => chooseChange(index, value)}
              images={images}
              t={t}
            />
          ))}
        </section>
      ))}
    </div>
  );
}

function GuideAiReviewChange({
  change,
  index,
  accepted,
  disabled,
  onAccept,
  images,
  t,
}: {
  change: GuideAiChange;
  index: number;
  accepted: boolean;
  disabled: boolean;
  onAccept: (value: boolean) => void;
  images: Record<string, string | null>;
  t: Translate;
}) {
  const [expanded, setExpanded] = useState(index === 0);
  const id = useId();
  const label = t(operationLabels[change.operation.type]);
  return (
    <div className="guide-ai-change" data-accepted={accepted}>
      <div className="guide-ai-change-heading">
        <input
          type="checkbox"
          className="sniptale-parameter-check guide-ai-list-check"
          checked={accepted}
          disabled={disabled}
          aria-label={t('scenario.editor.guideAiAcceptChange')
            .replace('{number}', String(index + 1))
            .replace('{change}', label)}
          onChange={(event) => onAccept(event.target.checked)}
        />
        <button
          type="button"
          className="guide-inspector-disclosure sniptale-disclosure-trigger"
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <span>{label}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </button>
      </div>
      <div id={id} className="guide-ai-change-values" hidden={!expanded}>
        <div className="guide-ai-before">
          <small>{t('scenario.editor.guideAiBefore')}</small>
          <div>
            <GuideAiChangeValue images={images} change={change} side="before" t={t} />
          </div>
        </div>
        <div className="guide-ai-after">
          <small>{t('scenario.editor.guideAiAfter')}</small>
          {change.operation.type === 'setStepParameters' && change.operation.parameters.layout && (
            <small>{t('scenario.editor.appearanceLayoutHelp')}</small>
          )}
          <div>
            <GuideAiChangeValue images={images} change={change} side="after" t={t} />
          </div>
        </div>
      </div>
    </div>
  );
}
