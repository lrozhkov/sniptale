import { ScenarioEditorIcon } from '@sniptale/ui/editor-chrome';
import { ProductActionButton } from '@sniptale/ui/product-modal/actions';
import { useState, type ReactNode } from 'react';
import { ArrowUpRight, Info, X } from 'lucide-react';
import { PreviewFloatingControl } from '../../../composition/library-preview/preview-floating-control';
import { InspectorDisclosureView } from '../../../ui/compact-inspector-controls/disclosure';
import { translate } from '../../../platform/i18n';
import { openScenarioEditorPage } from '../../../platform/navigation/extension-pages/index';
import type {
  ScenarioProjectSummary,
  ScenarioPreviewStep,
} from '../../../features/scenario/contracts/types/project';
import { formatDate } from '../ui';
import { ScenarioPreviewStepCard } from './scenario-step-card';
import { ScenarioViewingActions } from './scenario-viewing-actions';
import { useScenarioPreviewSteps } from './use-scenario-preview-steps';
import './preview.css';

interface GalleryScenarioPreviewPanelProps {
  project: ScenarioProjectSummary;
  onClose: () => void;
}

function ScenarioPreviewSurface(props: { centered?: boolean; children: ReactNode }) {
  return (
    <div
      className={`@container flex min-h-0 flex-1 justify-center overflow-y-auto
        bg-[var(--sniptale-color-surface-canvas)] p-6 ${props.centered ? 'items-center' : 'items-start'}`}
    >
      {props.children}
    </div>
  );
}

function ScenarioPreviewEmptyState() {
  return (
    <div
      className="flex h-[240px] w-full max-w-xl flex-col items-center justify-center rounded-[6px]
        border border-dashed border-[var(--sniptale-color-border-soft)]
        bg-[var(--sniptale-color-surface-panel)] px-6
        text-center text-[var(--sniptale-color-text-secondary)]"
    >
      <ScenarioEditorIcon className="mb-3 h-7 w-7 text-[var(--sniptale-color-text-secondary)]" />
      <div className="text-[14px] leading-5 font-semibold text-[var(--sniptale-color-text-primary)]">
        {translate('gallery.app.scenarioProjectsTitle')}
      </div>
      <div className="mt-1.5 max-w-sm text-[13px] leading-[18px]">
        {translate('gallery.app.scenarioPreviewEmpty')}
      </div>
    </div>
  );
}

function ScenarioPreviewStepsGrid(props: { recentSteps: ScenarioPreviewStep[] }) {
  const gridClassName =
    props.recentSteps.length === 1
      ? 'grid w-full max-w-2xl grid-cols-1 items-start gap-4'
      : props.recentSteps.length === 2
        ? 'grid w-full max-w-5xl grid-cols-1 items-start gap-4 @xl:grid-cols-2'
        : 'grid w-full max-w-5xl grid-cols-1 items-start gap-4 @xl:grid-cols-2 @5xl:grid-cols-3';

  return (
    <div className={gridClassName}>
      {props.recentSteps.map((step) => (
        <ScenarioPreviewStepCard key={step.id} step={step} />
      ))}
    </div>
  );
}

function ScenarioPreviewHero(props: {
  recentSteps: ScenarioPreviewStep[];
  status: 'loading' | 'ready' | 'unavailable';
}) {
  const centered = props.status !== 'ready' || props.recentSteps.length === 0;
  return (
    <ScenarioPreviewSurface centered={centered}>
      {props.status !== 'ready' ? (
        <p
          role="status"
          className="text-center text-sm text-[var(--sniptale-color-text-secondary)]"
        >
          {translate(
            props.status === 'loading' ? 'gallery.app.loading' : 'gallery.preview.unavailableGuide'
          )}
        </p>
      ) : props.recentSteps.length === 0 ? (
        <ScenarioPreviewEmptyState />
      ) : (
        <ScenarioPreviewStepsGrid recentSteps={props.recentSteps} />
      )}
    </ScenarioPreviewSurface>
  );
}

function ScenarioPreviewSidebarHeader(props: {
  onClose: () => void;
  project: ScenarioProjectSummary;
}) {
  const updated = formatDate(props.project.updatedAt);
  const isNew = updated === formatDate(props.project.createdAt);
  return (
    <div
      className="flex shrink-0 items-start justify-between gap-3 border-b
      border-[var(--sniptale-color-border-subtle)] pb-3"
    >
      <div className="min-w-0">
        <h2 className="break-words text-[14px] leading-5 font-medium">{props.project.name}</h2>
        <div className="mt-0.5 text-xs text-[var(--sniptale-color-text-secondary)]">
          {translate(isNew ? 'gallery.app.createdLabel' : 'gallery.app.updatedLabel')} {updated}
        </div>
      </div>
      <PreviewFloatingControl
        dismiss
        ariaLabel={translate('common.actions.close')}
        onClick={props.onClose}
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </PreviewFloatingControl>
    </div>
  );
}

function ScenarioPreviewEditorButton(props: { projectId: string; disabled: boolean }) {
  return (
    <ProductActionButton
      compact
      tone="secondary"
      type="button"
      disabled={props.disabled}
      onClick={() => void openScenarioEditorPage(props.projectId)}
      className="gallery-preview-action"
    >
      <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
      {translate('gallery.preview.openInEditor')}
    </ProductActionButton>
  );
}

function ScenarioPreviewSidebar(props: {
  onClose: () => void;
  project: ScenarioProjectSummary;
  stepCount: number | null;
  canEdit: boolean;
}) {
  const [propertiesOpen, setPropertiesOpen] = useState(true);
  return (
    <aside
      className="flex min-h-0 w-[360px] shrink-0 flex-col overflow-hidden border-l
        border-[var(--sniptale-color-border-soft)] bg-[var(--sniptale-color-surface-panel)]
        p-3 text-[var(--sniptale-color-text-primary)]"
    >
      <ScenarioPreviewSidebarHeader project={props.project} onClose={props.onClose} />
      <div className="mt-3 min-h-0 space-y-3 overflow-y-auto">
        <div className="space-y-1">
          <ScenarioPreviewEditorButton projectId={props.project.id} disabled={!props.canEdit} />
          {props.canEdit && (
            <ScenarioViewingActions projectId={props.project.id} layout="inspector" />
          )}
        </div>
        <div className="border-t border-[var(--sniptale-color-border-subtle)] pt-2.5">
          <InspectorDisclosureView
            dataUi="gallery.preview.properties"
            level="section"
            icon={Info}
            label={translate('gallery.preview.properties')}
            open={propertiesOpen}
            onOpenChange={setPropertiesOpen}
            bodyClassName="gallery-preview-disclosure-body"
          >
            <dl className="gallery-preview-properties">
              <div className="gallery-preview-property">
                <dt>{translate('gallery.app.scenarioStepCount')}</dt>
                <dd>{props.stepCount ?? '—'}</dd>
              </div>
              <div className="gallery-preview-property">
                <dt>{translate('gallery.app.createdLabel')}</dt>
                <dd>{formatDate(props.project.createdAt)}</dd>
              </div>
            </dl>
          </InspectorDisclosureView>
        </div>
      </div>
    </aside>
  );
}

export function GalleryScenarioPreviewPanel(props: GalleryScenarioPreviewPanelProps) {
  const { recentSteps, status } = useScenarioPreviewSteps(props.project);
  const stepCount = status === 'ready' ? recentSteps.length : null;

  return (
    <div
      className="gallery-preview-panel fixed inset-0 z-40 flex
        bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-overlay)_72%,black_20%)]"
    >
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-4">
        <div
          className="flex h-full w-full max-w-7xl overflow-hidden rounded-[8px]
            border border-[var(--sniptale-color-border-soft)]
            bg-[var(--sniptale-color-surface-panel)]
            text-[var(--sniptale-color-text-primary)] shadow-sm"
        >
          <ScenarioPreviewHero recentSteps={recentSteps} status={status} />
          <ScenarioPreviewSidebar
            project={props.project}
            stepCount={stepCount}
            canEdit={status === 'ready'}
            onClose={props.onClose}
          />
        </div>
      </div>
    </div>
  );
}
