import { ScenarioEditorIcon } from '@sniptale/ui/editor-chrome';
import { ArrowUpRight } from 'lucide-react';
import { buildScenarioEditorUrl } from '../../../platform/navigation/extension-pages/scenario-editor';
import { translate } from '../../../platform/i18n';
import type { ScenarioProjectSummary } from '../../../features/scenario/contracts/types/project';

export function GalleryScenarioProjectsCard(props: { scenarioProjects: ScenarioProjectSummary[] }) {
  return (
    <div
      className="mt-3 rounded-[6px] border border-[var(--sniptale-color-border-soft)]
        bg-[var(--sniptale-color-surface-panel)] p-3"
    >
      <div
        className="mb-2 flex items-center gap-2 text-[13px] leading-[18px] font-semibold
        text-[var(--sniptale-color-text-primary)]"
      >
        <ScenarioEditorIcon className="h-4 w-4 shrink-0 text-[var(--sniptale-color-accent-emphasis)]" />
        <span className="truncate">{translate('gallery.app.scenarioProjectsTitle')}</span>
      </div>
      <div className="grid gap-1">
        {props.scenarioProjects.length > 0 ? (
          props.scenarioProjects
            .slice(0, 4)
            .map((project) => <GalleryScenarioProjectLink key={project.id} project={project} />)
        ) : (
          <div className="px-2 py-1 text-xs leading-4 text-[var(--sniptale-color-text-muted)]">
            {translate('gallery.app.scenarioProjectsEmpty')}
          </div>
        )}
      </div>
    </div>
  );
}

function GalleryScenarioProjectLink(props: { project: ScenarioProjectSummary }) {
  return (
    <a
      href={buildScenarioEditorUrl({ projectId: props.project.id })}
      target="_blank"
      rel="noreferrer"
      className="flex min-h-8 items-center justify-between gap-2 rounded-[4px] border border-transparent
        px-2 py-1.5 text-[13px] leading-[18px] text-[var(--sniptale-color-text-primary)] transition-colors
        hover:bg-[var(--sniptale-color-surface-hover)]
        focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset
        focus-visible:ring-[var(--sniptale-color-focus-ring)]"
    >
      <span className="truncate font-medium">{props.project.name}</span>
      <span
        className="inline-flex shrink-0 items-center gap-1 text-xs leading-4
        text-[var(--sniptale-color-text-muted)]"
      >
        {translate('gallery.app.openScenarioProject')}
        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
    </a>
  );
}
