import { useRef, useState } from 'react';
import { SearchField } from '../../ui/compact-inspector-controls/row-controls';
import { CompactSelect } from '../../ui/compact-inspector-controls';
import { FileText, Focus, ListFilter } from 'lucide-react';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { GuideInspectorGroup } from './inspector';
import type {
  GuideBlock,
  GuideProject,
  GuideStep,
} from '@sniptale/runtime-contracts/scenario/types/guide';
import { resolveGuideNumbering } from '../../features/scenario/project/public';
import type { Translate } from '../../platform/i18n';
import type { useGuideAiSession } from './use-ai-session';

type ScopeSession = Pick<
  ReturnType<typeof useGuideAiSession>,
  'mode' | 'chooseMode' | 'stepIds' | 'scope' | 'chooseStep' | 'chooseSteps' | 'pending'
>;

function blockExcerpt(block: GuideBlock): string {
  if (block.kind === 'heading') return block.text;
  if (block.kind === 'text' || block.kind === 'note')
    return block.paragraphs
      .map((paragraph) => paragraph.runs.map((run) => run.text).join(''))
      .join(' ');
  return block.caption || block.alt;
}

const blockTitles = {
  image: 'scenario.editor.guideAddImage',
  'image-slot': 'scenario.editor.guideAddImage',
  text: 'scenario.editor.guideAddText',
  heading: 'scenario.editor.guideHeading',
  note: 'scenario.editor.guideAddNote',
} as const;

/** Local scope navigation; filtering never mutates the session's explicit selection. */
export function GuideAiScopePicker({
  project,
  session,
  selectedStepId,
  selectedBlockId,
  disabled = false,
  onUseSelection,
  t,
}: {
  project: GuideProject;
  session: ScopeSession;
  selectedStepId: string | null;
  selectedBlockId: string | null;
  disabled?: boolean;
  onUseSelection?: (() => void) | undefined;
  t: Translate;
}) {
  const { mode, chooseMode, scope, pending } = session;
  const scopeTrigger = useRef<HTMLButtonElement>(null);
  const total = project.items.filter((item) => item.kind === 'step').length;
  const step = project.items.find((item) => item.kind === 'step' && item.id === selectedStepId);
  const block =
    mode === 'block' && step?.kind === 'step'
      ? step.blocks.find((candidate) => candidate.id === selectedBlockId)
      : undefined;
  const blockText = block ? blockExcerpt(block).trim() : '';
  const options = [
    ...(selectedBlockId
      ? [{ value: 'block' as const, label: t('scenario.editor.guideAiBlock') }]
      : []),
    ...(selectedStepId
      ? [{ value: 'step' as const, label: t('scenario.editor.guideAiStep') }]
      : []),
    { value: 'steps' as const, label: t('scenario.editor.guideAiSteps') },
    { value: 'all' as const, label: t('scenario.editor.guideAiAllSteps') },
  ];
  const scopeLabel = t('scenario.editor.guideAiScope');
  return (
    <GuideInspectorGroup id="ai-scope" icon={Focus} title={scopeLabel} collapsible={false}>
      <CompactSelect
        ref={scopeTrigger}
        aria-label={scopeLabel}
        appearance="plain"
        value={mode}
        options={options}
        disabled={disabled || pending}
        onChange={chooseMode}
      />
      {mode === 'all' && (
        <p className="guide-ai-scope-summary">{t('scenario.editor.guideAiAllStepsHint')}</p>
      )}
      {(mode === 'steps' || mode === 'all') && (
        <small className="guide-ai-scope-summary" aria-live="polite">
          {t('scenario.editor.guideAiSelectionCount')
            .replace('{selected}', String(scope.stepIds.length))
            .replace('{total}', String(total))}
        </small>
      )}
      {(mode === 'block' || mode === 'step') &&
        (scope.stepIds.length ? (
          <p className="guide-ai-scope-summary">
            {step?.title || t('scenario.editor.untitledStep')}
            {block && (
              <span className="guide-ai-block-context">
                {t(blockTitles[block.kind])}
                {blockText && ` · ${blockText}`}
              </span>
            )}
          </p>
        ) : (
          <p role="alert">{t('scenario.editor.guideAiScopeUnavailable')}</p>
        ))}
      {mode === 'steps' && (
        <GuideAiStepSelection
          project={project}
          session={{ ...session, pending: disabled || pending }}
          t={t}
        />
      )}
      {onUseSelection && (
        <ContentToolbarButton
          className="guide-ai-use-selection"
          title={t('scenario.editor.guideAiUseSelection')}
          disabled={disabled || pending}
          onClick={() => {
            scopeTrigger.current?.focus();
            onUseSelection();
          }}
        >
          <Focus size={14} aria-hidden="true" />
          {t('scenario.editor.guideAiUseSelection')}
        </ContentToolbarButton>
      )}
    </GuideInspectorGroup>
  );
}

function GuideAiStepSelection({
  project,
  session,
  t,
}: {
  project: GuideProject;
  session: ScopeSession;
  t: Translate;
}) {
  const [query, setQuery] = useState('');
  const [selectedOnly, setSelectedOnly] = useState(false);
  const { stepIds, chooseStep, chooseSteps, pending } = session;
  const selected = new Set(stepIds);
  const numbers = resolveGuideNumbering(project.items);
  const groups: Array<{ id: string; title: string; steps: GuideStep[] }> = [
    { id: project.id, title: '', steps: [] },
  ];
  for (const item of project.items) {
    if (item.kind === 'section')
      groups.push({
        id: item.id,
        title: item.title || t('scenario.editor.guideAddSection'),
        steps: [],
      });
    else groups[groups.length - 1]!.steps.push(item);
  }
  const needle = query.trim().toLocaleLowerCase();
  const excerpts = new Map(
    groups.flatMap(({ steps }) =>
      steps.map(
        (step) =>
          [step.id, step.blocks.map(blockExcerpt).filter(Boolean).join(' ').slice(0, 240)] as const
      )
    )
  );
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      steps: group.steps.filter(
        (step) =>
          (!selectedOnly || selected.has(step.id)) &&
          `${group.title} ${step.title} ${excerpts.get(step.id) ?? ''}`
            .toLocaleLowerCase()
            .includes(needle)
      ),
    }))
    .filter((group) => group.steps.length);
  const visibleIds = visibleGroups.flatMap((group) => group.steps.map((step) => step.id));
  return (
    <div className="guide-ai-step-selection">
      <div className="guide-ai-selection-tools">
        <div className="guide-ai-selection-search">
          <SearchField
            label={t('scenario.editor.guideAiSearchSteps')}
            placeholder={t('scenario.editor.guideAiSearchSteps')}
            value={query}
            disabled={pending}
            onChange={setQuery}
          />
        </div>
        <ContentToolbarButton
          tone="property"
          title={t(selectedOnly ? 'aiModal.showAllDataLabel' : 'aiModal.showSelectedOnlyLabel')}
          aria-pressed={selectedOnly}
          disabled={pending}
          onClick={() => setSelectedOnly((current) => !current)}
        >
          <ListFilter size={14} aria-hidden="true" />
        </ContentToolbarButton>
      </div>
      <div className="guide-ai-selection-commands">
        <ProductActionButton
          compact
          tone="secondary"
          disabled={pending || !visibleIds.some((id) => !selected.has(id))}
          onClick={() => chooseSteps(visibleIds, true)}
        >
          {t('scenario.editor.guideAiSelectVisible')}
        </ProductActionButton>
        <ProductActionButton
          compact
          tone="secondary"
          disabled={pending || !stepIds.length}
          onClick={() => chooseSteps(stepIds, false)}
        >
          {t('scenario.editor.guideAiClearSelection')}
        </ProductActionButton>
      </div>
      <div className="guide-ai-selection-list">
        {visibleGroups.map((group) => (
          <div className="guide-ai-selection-group" key={group.id}>
            {group.title && <div className="guide-ai-selection-section">{group.title}</div>}
            {group.steps.map((step) => (
              <label
                className="guide-ai-selection-row"
                data-selected={selected.has(step.id)}
                key={step.id}
              >
                <input
                  type="checkbox"
                  className="sniptale-parameter-check guide-ai-list-check"
                  checked={selected.has(step.id)}
                  disabled={pending}
                  aria-label={step.title || t('scenario.editor.guideStepTitle')}
                  onChange={(event) => chooseStep(step.id, event.target.checked)}
                />
                <span className="guide-ai-selection-number" aria-hidden="true">
                  {numbers.get(step.id)?.label ?? <FileText size={14} />}
                </span>
                <span className="guide-ai-selection-copy">
                  <strong>{step.title || t('scenario.editor.guideStepTitle')}</strong>
                  <small>{excerpts.get(step.id) || t('scenario.editor.guideAiEmptyStep')}</small>
                </span>
              </label>
            ))}
          </div>
        ))}
        {!visibleIds.length && (
          <p role="status" className="guide-ai-selection-empty">
            {t('scenario.editor.guideAiNoMatchingSteps')}
          </p>
        )}
      </div>
    </div>
  );
}
