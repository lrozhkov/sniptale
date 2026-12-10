// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createScenarioExportItem, createScenarioItem } from '../actions/test-support/index';

const { readCommittedScenarioPreviewStepsMock } = vi.hoisted(() => ({
  readCommittedScenarioPreviewStepsMock: vi.fn(),
}));

vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

vi.mock(
  '../../../composition/persistence/scenario/store/project-steps/project-step-queries',
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import('../../../composition/persistence/scenario/store/project-steps/project-step-queries')
    >()),
    readCommittedScenarioPreviewSteps: readCommittedScenarioPreviewStepsMock,
  })
);

import { PreviewScenarioStage } from './scenario-stage';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

async function flushEffects() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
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

it('renders an empty scenario preview when no recent steps are available', async () => {
  readCommittedScenarioPreviewStepsMock.mockResolvedValue([]);

  act(() => {
    root?.render(<PreviewScenarioStage item={createScenarioItem()} />);
  });
  await flushEffects();

  expect(container?.textContent).toContain('gallery.app.scenarioProjectsTitle');
  expect(container?.textContent).toContain('gallery.app.scenarioPreviewEmpty');
});

it('renders recent steps for scenario exports', async () => {
  readCommittedScenarioPreviewStepsMock.mockResolvedValue(
    Array.from({ length: 8 }, (_, index) => ({
      id: `step-${index}`,
      position: index,
      numberLabel: String(index + 1),
      images: [],
      title: index === 0 ? 'First step' : `Step title ${index}`,
    }))
  );

  act(() => {
    root?.render(
      <PreviewScenarioStage
        item={createScenarioExportItem({
          filename: 'scenario.html',
          project: {
            availability: 'available' as const,
            createdAt: 1,
            id: 'project-1',
            name: 'Scenario',
            tags: [],
            updatedAt: 2,
          },
        })}
      />
    );
  });
  await flushEffects();

  expect(container?.textContent).toContain('gallery.preview.kindScenarioExport');
  expect(container?.textContent).toContain('scenario.html');
  expect(container?.textContent).toContain('First step');
  expect(container?.textContent).toContain('gallery.app.scenarioStepLabel 1');
  expect(container?.querySelectorAll('article')).toHaveLength(8);
});

it('shows Trash scenario steps without guide or tour navigation links', async () => {
  readCommittedScenarioPreviewStepsMock.mockResolvedValue([
    { id: 'step-1', position: 0, numberLabel: '1', images: [], title: 'Deleted step' },
  ]);
  act(() => root?.render(<PreviewScenarioStage item={createScenarioItem()} trashMode />));
  await flushEffects();
  expect(container?.textContent).toContain('Deleted step');
  expect(container?.querySelector('a[href]')).toBeNull();
});

it('keeps the active preview when a previous revision finishes reading later', async () => {
  const saved = createScenarioItem();
  const item = { ...saved, project: { ...saved.project, availability: 'pending' as const } };
  const oldStep = { id: 'step-1', position: 0, numberLabel: '1', images: [], title: 'Old step' };
  const oldRead = Promise.withResolvers<(typeof oldStep)[]>();
  readCommittedScenarioPreviewStepsMock
    .mockReturnValueOnce(oldRead.promise)
    .mockResolvedValueOnce([{ ...oldStep, title: 'Current step' }]);

  act(() => {
    root?.render(
      <PreviewScenarioStage
        item={{ ...item, project: { ...item.project, workspaceRevision: 1 } }}
      />
    );
  });
  await act(async () => {
    root?.render(
      <PreviewScenarioStage
        item={{ ...item, project: { ...item.project, workspaceRevision: 2 } }}
      />
    );
  });
  expect(readCommittedScenarioPreviewStepsMock).toHaveBeenNthCalledWith(1, item.project.id, 1);
  expect(readCommittedScenarioPreviewStepsMock).toHaveBeenNthCalledWith(2, item.project.id, 2);
  expect(container?.textContent).toContain('Current step');

  await act(async () => {
    oldRead.resolve([oldStep]);
  });
  expect(container?.textContent).toContain('Current step');
  expect(container?.textContent).not.toContain('Old step');
});

it('re-reads preview steps when a restore or cross-tab update refreshes the same revision', async () => {
  const saved = createScenarioItem();
  const baseStep = { id: 'step-1', position: 0, numberLabel: '1', images: [], title: 'Before' };
  readCommittedScenarioPreviewStepsMock
    .mockResolvedValueOnce([baseStep])
    .mockResolvedValueOnce([{ ...baseStep, title: 'Restored' }]);

  const makeItem = (updatedAt: number) => ({
    ...saved,
    updatedAt,
    project: {
      ...saved.project,
      availability: 'pending' as const,
      workspaceRevision: 3,
      updatedAt,
      lifecycle: { savedAt: 1, storageClass: 'library' as const, updatedAt },
    },
  });

  await act(async () => {
    root?.render(<PreviewScenarioStage item={makeItem(10)} />);
  });
  expect(container?.textContent).toContain('Before');

  await act(async () => {
    root?.render(<PreviewScenarioStage item={makeItem(20)} />);
  });
  expect(readCommittedScenarioPreviewStepsMock).toHaveBeenCalledTimes(2);
  expect(container?.textContent).toContain('Restored');
});
