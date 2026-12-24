// @vitest-environment jsdom

import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CreateProjectSection, PickerSection, ProjectListState, ProjectSearchField } from './parts';
import { CommandPressScope } from '../control-language/press';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

function renderProjectListState(props: ComponentProps<typeof ProjectListState>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);

  act(() => {
    root?.render(<ProjectListState {...props} />);
  });

  return container;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

describe('searchable project picker parts chrome', () => {
  it('renders unified tokenized search and section chrome without legacy radii', () => {
    const markup = renderToStaticMarkup(
      <PickerSection title="Recent" hiddenTitle>
        <ProjectSearchField
          onChange={() => undefined}
          presentation="compact"
          searchId="search"
          searchPlaceholder="Find project"
          value=""
        />
      </PickerSection>
    );

    expect(markup).not.toContain('Recent');
    expect(markup).toContain('placeholder="Find project"');
    expect(markup).toContain('sniptale-input');
    expect(markup).not.toContain('rounded-[18px]');
    expect(markup).not.toContain('rounded-[16px]');
    expect(markup).not.toContain('rounded-[14px]');
  });
});

describe('searchable project picker parts states', () => {
  it('renders empty, create, and custom row states', () => {
    const onCreateProject = vi.fn();
    const createMarkup = renderToStaticMarkup(
      <CreateProjectSection
        canCreate
        createButtonLabel="Create"
        onCreateProject={onCreateProject}
      />
    );

    expect(createMarkup).toContain('Create');
    expect(createMarkup).toContain('cursor-pointer');

    const renderedContainer = renderProjectListState({
      activeProjectId: 'project-1',
      dataUiPrefix: 'picker',
      emptyLabel: 'Empty',
      noResultsLabel: 'No results',
      onSelectProject: () => undefined,
      presentation: 'default',
      projects: [{ id: 'project-1', name: 'Project 1' }],
      visibleProjects: [{ id: 'project-1', name: 'Project 1' }],
      renderProjectRow: ({ project }) => <div data-ui="custom-row">{project.name}</div>,
    });

    expect(renderedContainer.querySelector('[data-ui="custom-row"]')?.textContent).toBe(
      'Project 1'
    );
    expect(
      renderedContainer.querySelector('[data-ui="picker.project-list"]')?.className
    ).not.toContain('pr-1');
  });

  it.each(['compact', 'default'] as const)(
    'renders a clickable default project row in %s presentation',
    (presentation) => {
      const onSelectProject = vi.fn();
      const renderedContainer = renderProjectListState({
        activeProjectId: 'project-1',
        emptyLabel: 'Empty',
        noResultsLabel: 'No results',
        onSelectProject,
        presentation,
        projects: [{ id: 'project-1', name: 'Project 1' }],
        visibleProjects: [{ id: 'project-1', name: 'Project 1' }],
      });
      const projectButton = renderedContainer.querySelector<HTMLButtonElement>('button');

      expect(projectButton?.className).toContain('cursor-pointer');
      act(() => projectButton?.click());
      expect(onSelectProject).toHaveBeenCalledWith('project-1');
    }
  );
});

describe('searchable project picker parts prefixed helpers', () => {
  it('passes prefixed project data-ui and create-button data-ui through owner-local helpers', () => {
    const createMarkup = renderToStaticMarkup(
      <CreateProjectSection
        canCreate
        createButtonLabel="Create"
        dataUiPrefix="picker"
        onCreateProject={() => undefined}
      />
    );

    expect(createMarkup).toContain('data-ui="picker.create-button"');

    const renderedContainer = renderProjectListState({
      activeProjectId: 'project-1',
      dataUiPrefix: 'picker',
      emptyLabel: 'Empty',
      noResultsLabel: 'No results',
      onSelectProject: () => undefined,
      presentation: 'default',
      projects: [{ id: 'project-1', name: 'Project 1' }],
      visibleProjects: [{ id: 'project-1', name: 'Project 1' }],
      renderProjectRow: ({ dataUi, project }) => <div data-ui={dataUi}>{project.name}</div>,
    });

    expect(renderedContainer.querySelector('[data-ui="picker.project"]')?.textContent).toBe(
      'Project 1'
    );
    expect(renderedContainer.querySelector('[data-ui="picker.project-list"]')).not.toBeNull();
  });
});

it('uses unified control tokens for create and row actions and adopts CommandPressScope', () => {
  const unscopedCreate = renderToStaticMarkup(
    <CreateProjectSection canCreate createButtonLabel="Create" onCreateProject={() => undefined} />
  );
  const scopedMarkup = renderToStaticMarkup(
    <CommandPressScope value={true}>
      <ProjectListState
        activeProjectId="project-1"
        disabled
        emptyLabel="Empty"
        noResultsLabel="No results"
        onSelectProject={() => undefined}
        presentation="compact"
        projects={[{ id: 'project-1', name: 'Project 1' }]}
        visibleProjects={[{ id: 'project-1', name: 'Project 1' }]}
      />
      <CreateProjectSection
        canCreate
        disabled
        createButtonLabel="Create"
        onCreateProject={() => undefined}
      />
    </CommandPressScope>
  );

  expect(unscopedCreate).toContain('--sniptale-control-radius');
  expect(unscopedCreate).toContain('--sniptale-control-height');
  expect(unscopedCreate).not.toContain('rounded-[14px]');
  expect(unscopedCreate).not.toContain('data-command-press');

  expect(scopedMarkup).toContain('data-command-tone="primary"');
  expect(scopedMarkup).toContain('data-command-tone="toggle"');
  expect(scopedMarkup).toContain('data-command-active="true"');
  expect(scopedMarkup).toContain('sniptale-command-content');
  expect(scopedMarkup).toContain('disabled=""');
});
