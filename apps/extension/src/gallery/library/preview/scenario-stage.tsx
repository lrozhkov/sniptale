import type { ReactNode } from 'react';
import { translate } from '../../../platform/i18n';
import type { ScenarioPreviewStep } from '../../../features/scenario/contracts/types/project';
import { isGalleryScenarioExportItem, isGalleryScenarioItem, type GalleryItem } from '../items';
import { ScenarioPreviewStepCard } from './scenario-step-card';
import { useScenarioPreviewSteps } from './use-scenario-preview-steps';

function ScenarioPreviewSurface(props: { children: ReactNode }) {
  return <div className="grid w-full max-w-6xl gap-4">{props.children}</div>;
}

function ScenarioPreviewEmptyState(props: { exportMode: boolean }) {
  return (
    <div
      className="flex h-[240px] w-full max-w-xl flex-col items-center justify-center rounded-[4px]
        border border-dashed border-[var(--sniptale-color-border-soft)]
        bg-[color:color-mix(in_srgb,var(--sniptale-color-surface-panel)_82%,transparent)]
        px-6 text-center text-[var(--sniptale-color-text-secondary)]"
    >
      <div className="text-[14px] leading-5 font-semibold text-[var(--sniptale-color-text-primary)]">
        {props.exportMode
          ? translate('gallery.preview.kindScenarioExport')
          : translate('gallery.app.scenarioProjectsTitle')}
      </div>
      <div className="mt-2 max-w-sm text-sm leading-6">
        {translate('gallery.app.scenarioPreviewEmpty')}
      </div>
    </div>
  );
}

function ScenarioPreviewStepsGrid(props: {
  exportMode: boolean;
  recentSteps: ScenarioPreviewStep[];
  title: string;
}) {
  return (
    <ScenarioPreviewSurface>
      <div className="mb-2">
        <div className="text-[13px] font-medium leading-[18px] text-[var(--sniptale-color-text-muted-strong)]">
          {props.exportMode
            ? translate('gallery.preview.kindScenarioExport')
            : translate('gallery.preview.folderScenario')}
        </div>
        <div className="mt-2 break-words text-[14px] leading-5 font-semibold text-[var(--sniptale-color-text-primary)]">
          {props.title}
        </div>
      </div>
      {props.exportMode ? (
        <p className="text-sm text-[var(--sniptale-color-text-secondary)]">
          {translate('gallery.preview.exportCurrentProjectSteps')}
        </p>
      ) : null}
      {props.recentSteps.length === 0 ? (
        <ScenarioPreviewEmptyState exportMode={props.exportMode} />
      ) : (
        <div className="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
          {props.recentSteps.map((step) => (
            <ScenarioPreviewStepCard key={step.id} step={step} />
          ))}
        </div>
      )}
    </ScenarioPreviewSurface>
  );
}

export function PreviewScenarioStage(props: { item: GalleryItem; trashMode?: boolean }) {
  const { item } = props;
  const exportMode = isGalleryScenarioExportItem(item);
  const project = exportMode || isGalleryScenarioItem(item) ? item.project : undefined;
  const { status, recentSteps } = useScenarioPreviewSteps(project);

  if (status !== 'ready')
    return (
      <p role="status">
        {translate(
          status === 'loading' ? 'gallery.app.loading' : 'gallery.preview.unavailableGuide'
        )}
      </p>
    );
  return (
    <ScenarioPreviewStepsGrid
      exportMode={exportMode}
      recentSteps={recentSteps}
      title={props.item.filename}
    />
  );
}
