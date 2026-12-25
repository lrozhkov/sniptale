import type { ReactNode } from 'react';
import { translate } from '../../../platform/i18n';
import type { ScenarioPreviewStep } from '../../../features/scenario/contracts/types/project';
import { isGalleryScenarioExportItem, isGalleryScenarioItem, type GalleryItem } from '../items';
import { ScenarioPreviewStepCard } from './scenario-step-card';
import { useScenarioPreviewSteps } from './use-scenario-preview-steps';

function ScenarioPreviewSurface(props: { children: ReactNode }) {
  return <div className="@container grid w-full max-w-6xl gap-4">{props.children}</div>;
}

function ScenarioPreviewEmptyState(props: { exportMode: boolean }) {
  return (
    <div
      className="mx-auto flex h-[240px] w-full max-w-xl flex-col items-center justify-center rounded-[6px]
        border border-dashed border-[var(--sniptale-color-border-soft)]
        bg-[var(--sniptale-color-surface-panel)]
        px-6 text-center text-[var(--sniptale-color-text-secondary)]"
    >
      <div className="text-[14px] leading-5 font-semibold text-[var(--sniptale-color-text-primary)]">
        {props.exportMode
          ? translate('gallery.preview.kindScenarioExport')
          : translate('gallery.app.scenarioProjectsTitle')}
      </div>
      <div className="mt-1.5 max-w-sm text-[13px] leading-[18px]">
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
  const gridClassName =
    props.recentSteps.length === 1
      ? 'grid w-full max-w-2xl grid-cols-1 items-start gap-4'
      : props.recentSteps.length === 2
        ? 'grid grid-cols-1 items-start gap-4 @xl:grid-cols-2'
        : 'grid grid-cols-1 items-start gap-4 @xl:grid-cols-2 @5xl:grid-cols-3';

  return (
    <ScenarioPreviewSurface>
      <header className="space-y-1">
        <div className="text-xs font-medium text-[var(--sniptale-color-text-secondary)]">
          {props.exportMode
            ? translate('gallery.preview.kindScenarioExport')
            : translate('gallery.preview.folderScenario')}
        </div>
        <div className="break-words text-[14px] leading-5 font-semibold text-[var(--sniptale-color-text-primary)]">
          {props.title}
        </div>
        {props.exportMode ? (
          <p className="pt-0.5 text-[13px] leading-[18px] text-[var(--sniptale-color-text-secondary)]">
            {translate('gallery.preview.exportCurrentProjectSteps')}
          </p>
        ) : null}
      </header>
      {props.recentSteps.length === 0 ? (
        <ScenarioPreviewEmptyState exportMode={props.exportMode} />
      ) : (
        <div className={gridClassName}>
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
      <p
        role="status"
        className="py-12 text-center text-sm text-[var(--sniptale-color-text-secondary)]"
      >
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
