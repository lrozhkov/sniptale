import { EditorBackButton } from '@sniptale/ui/editor-chrome';
import { useLayoutEffect, useRef, type Ref } from 'react';
import { LoaderCircle, Sparkles } from 'lucide-react';
import { ContentToolbarButton } from '@sniptale/ui/content-toolbar';
import { FloatingChromePanel } from '@sniptale/ui/floating-chrome';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import type { GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import type { Translate } from '../../platform/i18n';
import { handleInspectorBackKey, ScenarioInspectorHeader } from './panel-header';
import { useGuideAiSession } from './use-ai-session';
import { GuideAiRequestForm } from './ai-request-form';
import { GuideAiProposalReview } from './ai-proposal-review';
import './ai-assistant.css';

export function GuideAiEntry({
  active,
  disabled,
  onToggle,
  status,
  triggerRef,
  t,
}: {
  active: boolean;
  disabled: boolean;
  onToggle: () => void;
  status: string;
  triggerRef?: Ref<HTMLButtonElement>;
  t: Translate;
}) {
  const available = ['ready', 'saved', 'dirty', 'saving', 'failed'].includes(status);
  return (
    <ContentToolbarButton
      ref={triggerRef}
      title={t('scenario.editor.guideAiOpen')}
      tone="property"
      className="guide-labeled-action"
      data-header-collapse="3"
      aria-pressed={active}
      aria-controls="guide-inspector-panel"
      disabled={!active && (disabled || !available)}
      onClick={onToggle}
    >
      <Sparkles size={16} aria-hidden="true" />
      <span data-command-caption>{t('scenario.editor.guideAiOpen')}</span>
    </ContentToolbarButton>
  );
}

type InspectorProps = {
  open: boolean;
  project: GuideProject;
  images?: Record<string, string | null>;
  selectedStepId: string | null;
  selectedBlockId: string | null;
  currentSelection?: { stepId: string; blockId: string | null } | undefined;
  onUseSelection?: (() => void) | undefined;
  disabled: boolean;
  prepareProject: () => Promise<GuideProject | null>;
  onChange: (project: GuideProject) => void;
  onBack: () => void;
  onClose: () => void;
  onReload?: (() => Promise<void>) | undefined;
  t: Translate;
};

/** Hosts one disposable request in the same right rail as guide properties. */
export function GuideAiInspector(props: InspectorProps) {
  const { open, project, images = {}, selectedStepId, selectedBlockId, disabled, t } = props;
  const panel = useRef<HTMLDivElement>(null);
  const review = useRef<HTMLHeadingElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const session = useGuideAiSession({ ...props, onClose: props.onBack });
  const { proposal, phase } = session;
  const reviewing = proposal !== null;
  const changed = useRef(false);

  useLayoutEffect(() => {
    if (open) panel.current?.focus({ preventScroll: true });
  }, [open]);
  useLayoutEffect(() => {
    if (reviewing === changed.current) return;
    changed.current = reviewing;
    const hadFocus = panel.current?.contains(document.activeElement);
    if (scroll.current) scroll.current.scrollTop = 0;
    if (hadFocus) {
      const field = reviewing ? review.current : panel.current?.querySelector('textarea');
      field?.focus({ preventScroll: true });
    }
  }, [reviewing]);

  const title = t('scenario.editor.guideAiOpen');
  return (
    <FloatingChromePanel
      ref={panel}
      role="complementary"
      id="guide-inspector-panel"
      data-ui="scenario-editor.ai-inspector"
      aria-label={title}
      tabIndex={-1}
      hidden={!open}
      className="guide-inspector-panel guide-ai-inspector guide-panel-with-actions
        sniptale-inspector-surface sniptale-inspector-fields"
      onKeyDown={(event) => handleInspectorBackKey(event, props.onBack)}
    >
      <ScenarioInspectorHeader
        title={title}
        leading={
          <EditorBackButton
            label={t('scenario.editor.guideAiBackInspector')}
            onBack={props.onBack}
          />
        }
        presentation="sections"
        showSection={false}
        onClose={props.onClose}
        t={t}
      />
      <div ref={scroll} className="guide-panel-scroll guide-ai-scroll-body">
        <div className="guide-ai-body" aria-busy={Boolean(phase)}>
          {reviewing ? (
            <GuideAiProposalReview session={session} images={images} headingRef={review} t={t} />
          ) : (
            <GuideAiRequestForm
              project={project}
              session={session}
              selectedStepId={selectedStepId}
              selectedBlockId={selectedBlockId}
              disabled={disabled}
              onUseSelection={
                props.currentSelection && props.onUseSelection
                  ? () => {
                      session.chooseMode(props.currentSelection?.blockId ? 'block' : 'step');
                      props.onUseSelection?.();
                    }
                  : undefined
              }
              t={t}
            />
          )}
        </div>
      </div>
      <footer className="guide-ai-footer">
        <GuideAiFeedback session={session} disabled={disabled} onReload={props.onReload} t={t} />
        <GuideAiActions session={session} disabled={disabled} t={t} />
      </footer>
    </FloatingChromePanel>
  );
}

type Session = ReturnType<typeof useGuideAiSession>;

function GuideAiFeedback({
  session,
  disabled,
  onReload,
  t,
}: {
  session: Session;
  disabled: boolean;
  onReload?: (() => Promise<void>) | undefined;
  t: Translate;
}) {
  const { phase, failure, proposalChanged, editRequest } = session;
  const error = proposalChanged ? 'scenario.editor.guideAiChanged' : failure;
  return (
    <div className="guide-ai-feedback">
      {error && <p role="alert">{t(error)}</p>}
      {failure === 'scenario.editor.guideAiStale' && !proposalChanged && onReload && (
        <ProductActionButton
          tone="secondary"
          compact
          className="guide-ai-retry"
          disabled={disabled}
          onClick={() => {
            editRequest();
            void onReload();
          }}
        >
          {t('scenario.editor.guideAiReload')}
        </ProductActionButton>
      )}
      <p role="status" className="guide-ai-pending">
        {phase && (
          <>
            <LoaderCircle size={16} className="guide-ai-spinner" aria-hidden="true" />
            {t(
              phase === 'apply'
                ? 'scenario.editor.guideAiChecking'
                : 'scenario.editor.guideAiPending'
            )}
          </>
        )}
        {!phase &&
          session.proposal &&
          session.proposal.changes.length > 0 &&
          t('scenario.editor.guideAiSuggestionCount').replace(
            '{count}',
            String(session.proposal.changes.length)
          )}
      </p>
    </div>
  );
}

function GuideAiActions({
  session,
  disabled,
  t,
}: {
  session: Session;
  disabled: boolean;
  t: Translate;
}) {
  const {
    phase,
    pending,
    proposal,
    accepted,
    scope,
    modelId,
    instruction,
    failure,
    proposalChanged,
  } = session;
  const canSend = Boolean(
    modelId && (scope.document || scope.stepIds.length) && instruction.trim()
  );
  const canApply =
    accepted.size > 0 && !proposalChanged && failure !== 'scenario.editor.guideAiStale';
  return (
    <div className="guide-ai-actions">
      {phase ? (
        <ProductActionButton tone="secondary" compact onClick={session.cancel}>
          {t('scenario.editor.guideAiCancelWaiting')}
        </ProductActionButton>
      ) : proposal ? (
        <ProductActionButton
          tone="secondary"
          compact
          disabled={pending}
          onClick={session.editRequest}
        >
          {t('scenario.editor.guideAiBack')}
        </ProductActionButton>
      ) : null}
      <ProductActionButton
        tone="primary"
        compact
        disabled={disabled || pending || !(proposal ? canApply : canSend)}
        onClick={() => void session.run(proposal !== null)}
      >
        {proposal
          ? t('scenario.editor.guideAiApply').replace('{count}', String(accepted.size))
          : t('scenario.editor.guideAiSend')}
      </ProductActionButton>
    </div>
  );
}
