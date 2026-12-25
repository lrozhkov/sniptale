import { ProductInput } from '../product-form-controls';
import { Fragment } from 'react';
import { ProductActionButton } from '../product-modal/actions';
import { FolderKanban, Plus, Search } from 'lucide-react';
import type { ReactNode } from 'react';
import {
  buildSearchableProjectPickerDataUi,
  buildSearchableProjectPickerRowRenderArgs,
  withSearchableProjectPickerDisabled,
  withSearchableProjectPickerOptionalProps,
} from './helpers';
import type {
  SearchableProjectPickerCreateProjectProps,
  SearchableProjectPickerProject,
  SearchableProjectPickerRowRenderArgs,
  SearchableProjectPickerSearchProps,
} from './types';

const ACTION_BUTTON_BASE_CLASS = [
  '!h-[var(--sniptale-control-height,32px)]',
  '!min-h-[var(--sniptale-control-height,32px)]',
  '!rounded-[var(--sniptale-control-radius,6px)]',
  '!px-2.5',
  'font-[var(--sniptale-font-interface)] text-[13px] leading-[18px]',
  'disabled:opacity-50',
].join(' ');

export function PickerSection(props: {
  children: ReactNode;
  hiddenTitle?: boolean;
  title: string;
}) {
  return (
    <section className="grid min-w-0 gap-1.5">
      {props.hiddenTitle ? null : (
        <div
          className="font-[var(--sniptale-font-interface)] text-[12px] leading-4 font-medium
          text-[var(--sniptale-color-text-secondary)]"
        >
          {props.title}
        </div>
      )}
      {props.children}
    </section>
  );
}

export function ProjectSearchField(props: SearchableProjectPickerSearchProps) {
  const inputDataUi =
    props.dataUiPrefix === undefined ? {} : { 'data-ui': `${props.dataUiPrefix}.search-input` };

  return (
    <label htmlFor={props.searchId} className="grid min-w-0 gap-1.5">
      {props.presentation === 'compact' ? null : (
        <span
          className="font-[var(--sniptale-font-interface)] text-[12px] leading-4 font-medium
          text-[var(--sniptale-color-text-secondary)]"
        >
          {props.searchPlaceholder}
        </span>
      )}
      <span className="relative block min-w-0">
        <Search
          className="pointer-events-none absolute top-1/2 left-2 z-10 size-4 -translate-y-1/2 opacity-70"
          aria-hidden="true"
        />
        <ProductInput
          id={props.searchId}
          value={props.value}
          onChange={(event) => props.onChange(event.target.value)}
          placeholder={props.searchPlaceholder}
          aria-label={props.searchPlaceholder}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-autocomplete="none"
          {...inputDataUi}
          className="w-full min-w-0 !pl-8"
        />
      </span>
    </label>
  );
}

function EmptyProjectState(props: {
  emptyLabel: string;
  noResultsLabel: string;
  projectsCount: number;
}) {
  return (
    <div
      className="rounded-[var(--sniptale-control-radius,6px)] border border-dashed
        border-[var(--sniptale-control-edge,var(--sniptale-color-field-border))]
        px-3 py-2.5 font-[var(--sniptale-font-interface)] text-[13px] leading-[18px]
        text-[var(--sniptale-color-text-secondary)]"
    >
      {props.projectsCount === 0 ? props.emptyLabel : props.noResultsLabel}
    </div>
  );
}

function ProjectPickerList(props: {
  activeProjectId: string | null;
  dataUiPrefix?: string;
  disabled?: boolean;
  onSelectProject: (projectId: string) => void;
  presentation: 'compact' | 'default';
  projects: SearchableProjectPickerProject[];
  renderProjectRow?: (args: SearchableProjectPickerRowRenderArgs) => ReactNode;
}) {
  const listDataUi = buildSearchableProjectPickerDataUi(props.dataUiPrefix, 'project-list');
  return (
    <div
      className="grid max-h-[320px] gap-1 overflow-y-auto overflow-x-hidden"
      {...(listDataUi === undefined ? {} : { 'data-ui': listDataUi })}
    >
      {props.projects.map((project) => {
        const rowDataUi = buildSearchableProjectPickerDataUi(props.dataUiPrefix, 'project');

        return props.renderProjectRow ? (
          <Fragment key={project.id}>
            {props.renderProjectRow(
              buildSearchableProjectPickerRowRenderArgs({
                active: project.id === props.activeProjectId,
                onSelect: () => props.onSelectProject(project.id),
                project,
                ...(props.dataUiPrefix === undefined ? {} : { dataUiPrefix: props.dataUiPrefix }),
              })
            )}
          </Fragment>
        ) : (
          <ProjectPickerRow
            key={project.id}
            active={project.id === props.activeProjectId}
            onSelect={() => props.onSelectProject(project.id)}
            presentation={props.presentation}
            project={project}
            {...withSearchableProjectPickerDisabled(props.disabled)}
            {...(rowDataUi === undefined ? {} : { dataUi: rowDataUi })}
          />
        );
      })}
    </div>
  );
}

export function CreateProjectSection(props: SearchableProjectPickerCreateProjectProps) {
  const createButtonDataUi = buildSearchableProjectPickerDataUi(
    props.dataUiPrefix,
    'create-button'
  );

  if (!props.canCreate) {
    return null;
  }

  return (
    <ProductActionButton
      tone="primary"
      disabled={props.disabled}
      onClick={() => void props.onCreateProject()}
      {...(createButtonDataUi === undefined ? {} : { 'data-ui': createButtonDataUi })}
      className={`w-full gap-1.5 ${ACTION_BUTTON_BASE_CLASS}`}
    >
      <Plus className="size-4 shrink-0" aria-hidden="true" />
      {props.createButtonLabel}
    </ProductActionButton>
  );
}

export function ProjectListState(props: {
  activeProjectId: string | null;
  dataUiPrefix?: string;
  disabled?: boolean;
  emptyLabel: string;
  noResultsLabel: string;
  onSelectProject: (projectId: string) => void;
  presentation: 'compact' | 'default';
  projects: SearchableProjectPickerProject[];
  renderProjectRow?: (args: SearchableProjectPickerRowRenderArgs) => ReactNode;
  visibleProjects: SearchableProjectPickerProject[];
}) {
  if (props.visibleProjects.length === 0) {
    return (
      <EmptyProjectState
        emptyLabel={props.emptyLabel}
        noResultsLabel={props.noResultsLabel}
        projectsCount={props.projects.length}
      />
    );
  }

  return (
    <ProjectPickerList
      activeProjectId={props.activeProjectId}
      onSelectProject={props.onSelectProject}
      presentation={props.presentation}
      projects={props.visibleProjects}
      {...withSearchableProjectPickerDisabled(props.disabled)}
      {...withSearchableProjectPickerOptionalProps(props)}
    />
  );
}

function ProjectPickerRow(props: {
  active: boolean;
  dataUi?: string;
  disabled?: boolean;
  onSelect: () => void;
  presentation: 'compact' | 'default';
  project: SearchableProjectPickerProject;
}) {
  const rowDataUi = props.dataUi === undefined ? {} : { 'data-ui': props.dataUi };

  return (
    <ProductActionButton
      tone="toggle"
      active={props.active}
      aria-pressed={props.active}
      disabled={props.disabled}
      onClick={props.onSelect}
      title={props.project.name}
      {...rowDataUi}
      className={`min-w-0 w-full !justify-start gap-2 ${ACTION_BUTTON_BASE_CLASS}`}
    >
      {props.presentation === 'compact' ? null : (
        <FolderKanban className="size-4 shrink-0" aria-hidden="true" />
      )}
      <span className="min-w-0 flex-1 truncate text-left">{props.project.name}</span>
    </ProductActionButton>
  );
}
