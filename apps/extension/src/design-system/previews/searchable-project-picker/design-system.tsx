import { renderProjectSearchField } from '../../../ui/compact-inspector-controls/text-field';
import { useState } from 'react';
import type { AppLocale } from '../../../platform/i18n';
import { designSystemPreview, type DesignSystemVariantPreview } from '../support/provider';
import { getSearchableProjectPickerPreviewCopy } from './preview-copy';
import { SearchableProjectPicker } from '@sniptale/ui/searchable-project-picker';

type PreviewProject = ReturnType<typeof getSearchableProjectPickerPreviewCopy>['projects'][number];

function InteractiveProjectPickerPreview(args: {
  dataUiPrefix: string;
  initialActiveProjectId: string | null;
  initialProjects: PreviewProject[];
  copy: ReturnType<typeof getSearchableProjectPickerPreviewCopy>;
}) {
  const [projects, setProjects] = useState<PreviewProject[]>(() => args.initialProjects);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(
    args.initialActiveProjectId
  );
  const [query, setQuery] = useState('');

  function handleCreateProject() {
    const trimmed = query.trim();
    if (!trimmed) return;
    const normalized = trimmed.toLocaleLowerCase();
    const existing = projects.find(
      (project) => project.name.trim().toLocaleLowerCase() === normalized
    );
    if (existing) {
      setActiveProjectId(existing.id);
      setQuery('');
      return;
    }
    const created: PreviewProject = {
      id: `local-${projects.length + 1}`,
      name: trimmed,
    };
    setProjects((current) => [...current, created]);
    setActiveProjectId(created.id);
    setQuery('');
  }

  return (
    <div
      data-ui={args.dataUiPrefix}
      className="sniptale-compact-workspace w-full max-w-[336px] rounded-[var(--sniptale-radius-md)]
        border border-[var(--sniptale-control-edge)] bg-[var(--sniptale-color-surface-panel)] p-2
        [&_[data-ui$='project-list']]:max-h-[148px]"
    >
      <SearchableProjectPicker
        activeProjectId={activeProjectId}
        allProjectsLabel={args.copy.allProjectsLabel}
        createButtonLabel={args.copy.createButtonLabel}
        dataUiPrefix={args.dataUiPrefix}
        emptyLabel={args.copy.emptyLabel}
        noResultsLabel={args.copy.noResultsLabel}
        onCreateProject={handleCreateProject}
        renderSearchField={renderProjectSearchField}
        onSearchQueryChange={setQuery}
        onSelectProject={setActiveProjectId}
        presentation="compact"
        projects={projects}
        recentProjectsLabel={args.copy.recentProjectsLabel}
        searchPlaceholder={args.copy.searchPlaceholder}
        searchQuery={query}
      />
    </div>
  );
}

export function buildSearchableProjectPickerPreviews(
  locale: AppLocale
): DesignSystemVariantPreview[] {
  const copy = getSearchableProjectPickerPreviewCopy(locale);

  return [
    designSystemPreview(
      'shared.ui.searchable-project-picker',
      'default',
      <InteractiveProjectPickerPreview
        key={`${locale}-default`}
        copy={copy}
        dataUiPrefix="design-system.searchable-project-picker.default"
        initialActiveProjectId="release-checklist"
        initialProjects={copy.projects}
      />
    ),
    designSystemPreview(
      'shared.ui.searchable-project-picker',
      'empty',
      <InteractiveProjectPickerPreview
        key={`${locale}-empty`}
        copy={copy}
        dataUiPrefix="design-system.searchable-project-picker.empty"
        initialActiveProjectId={null}
        initialProjects={copy.emptyProjects}
      />
    ),
  ];
}
