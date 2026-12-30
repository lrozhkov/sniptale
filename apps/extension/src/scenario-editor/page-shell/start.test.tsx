// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  cover: vi.fn(),
  cards: vi.fn(),
  gallery: vi.fn(),
  locale: 'en' as 'en' | 'ru',
}));
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  useAppLocale: () => mocks.locale,
}));
vi.mock('../../composition/persistence/scenario/store/public', () => ({
  listScenarioProjectSummaries: mocks.list,
  getScenarioAssetBlob: vi.fn(),
}));
vi.mock('../../composition/persistence/media-library', () => ({
  getMediaAssetBlob: vi.fn(),
}));
vi.mock('../../platform/navigation/extension-pages', () => ({ openGalleryPage: mocks.gallery }));
vi.mock('../../composition/persistence/projects', () => ({
  getVideoProject: vi.fn(),
  getProjectAsset: vi.fn(),
}));
vi.mock('../../composition/persistence/recordings', () => ({ getRecording: vi.fn() }));
vi.mock('../../composition/persistence/scenario/projects', () => ({
  getScenarioAsset: vi.fn(),
  getScenarioProjectEntry: vi.fn(),
}));
vi.mock('../../composition/persistence/aggregate-presentations', () => ({
  getAggregatePresentation: mocks.cover,
}));
vi.mock('../../composition/library-preview/catalog', async (original) => ({
  ...(await original<typeof import('../../composition/library-preview/catalog')>()),
  readPickerRemote: mocks.cards,
}));
import { ScenarioEditorStart } from './start';
import { UnsupportedScenarioTourError } from './runtime/open-existing';

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const create = vi.fn();
const openExisting = vi.fn();
const reload = vi.fn();
function state(status: string = 'empty') {
  return { status, create, openExisting, reload } as unknown as React.ComponentProps<
    typeof ScenarioEditorStart
  >['state'];
}
async function render(status = 'empty') {
  await act(async () =>
    root.render(<ScenarioEditorStart state={state(status)} t={(key) => key} />)
  );
}
function actions() {
  return [...container.querySelectorAll<HTMLButtonElement>('[data-ui="editor.start"] button')];
}
beforeEach(() => {
  mocks.locale = 'en';
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.list.mockReset().mockResolvedValue([]);
  mocks.cover.mockReset().mockResolvedValue(undefined);
  mocks.cards.mockReset().mockResolvedValue([]);
  mocks.gallery.mockReset();
  create.mockReset().mockResolvedValue(true);
  openExisting.mockReset().mockResolvedValue(undefined);
  reload.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

it('formats recent project dates in the selected locale and updates after a locale change', async () => {
  mocks.list.mockResolvedValue([
    {
      id: 'dated',
      name: 'Dated project',
      updatedAt: new Date(2026, 8, 23, 12).getTime(),
      availability: 'available',
    },
  ]);
  mocks.locale = 'ru';
  await render();
  expect(container.textContent).toContain('23.09.2026');
  mocks.locale = 'en';
  await render();
  expect(container.textContent).toContain('9/23/2026');
  expect(container.textContent).not.toContain('23.09.2026');
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

it('lists compatible scenario projects and reopens one through state authority', async () => {
  mocks.list.mockResolvedValue([
    { id: 'trashed', name: 'Trash', updatedAt: 9, lifecycle: { trashedAt: 9 } },
    { id: 'ready', name: 'Ready', updatedAt: 8, availability: 'available' },
    { id: 'old', name: 'Old', updatedAt: 7, availability: 'unsupported' },
  ]);
  await render();
  expect(container.textContent).toContain('Ready');
  expect(container.querySelector('header [data-application-mark="guides-tours"]')).not.toBeNull();
  expect(container.textContent).not.toContain('Trash');
  expect(actions()[3]?.disabled).toBe(true);
  await act(async () => actions()[2]?.click());
  expect(openExisting).toHaveBeenCalledWith('ready');
  await act(async () => actions()[0]?.click());
  expect(create).not.toHaveBeenCalled();
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('[aria-label="scenario.editor.referenceMode"]')!
      .click()
  );
  expect(create).toHaveBeenCalledWith('scenario.editor.referenceMode', 'guide');
});

it('shows a retry for a missing direct link and keeps project creation available', async () => {
  await render('missing');
  expect(container.textContent).toContain('scenario.editor.guideMissing');
  await act(async () => actions()[2]?.click());
  expect(reload).toHaveBeenCalledOnce();
  expect(actions()[0]?.disabled).toBe(false);
});

it('opens Gallery if the project list fails and reports a failed create', async () => {
  mocks.list.mockRejectedValueOnce(new Error('storage'));
  create.mockResolvedValueOnce(false);
  await render();
  await act(async () => actions()[0]?.click());
  const tour = () =>
    container.querySelector<HTMLButtonElement>('[aria-label="scenario.editor.tourMode"]')!;
  await act(async () => tour().click());
  expect(container.textContent).toContain('shared.editorStart.createFailed');
  await act(async () => actions()[0]?.click());
  await act(async () => tour().click());
  expect(create).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenLastCalledWith('scenario.editor.tourMode', 'tour');
  await act(async () => actions()[1]?.click());
  expect(mocks.gallery).toHaveBeenCalledOnce();
});

it('captures the saved project revision for its visible-card cover request', async () => {
  mocks.list.mockResolvedValue([
    {
      id: 'current',
      name: 'Current',
      updatedAt: 10,
      workspaceRevision: 4,
      availability: 'available',
      width: 640,
      height: 360,
    },
  ]);
  await render();
  expect(mocks.cover).toHaveBeenCalledWith(
    { kind: 'scenario', id: 'current' },
    { signal: expect.any(AbortSignal) }
  );
});

it('keeps only compatible project cards and excludes their individual exports', async () => {
  const card = {
    selection: {
      rootKind: 'scenario-project',
      rootId: 'target',
      sourceDigest: 'a',
      operationId: 'one',
    },
    label: 'Remote project',
    updatedAt: 4,
  };
  mocks.cards.mockResolvedValue([
    card,
    { ...card, label: 'Saved HTML', scenarioExport: { id: 'export' } },
    { ...card, label: 'Image', selection: { ...card.selection, rootKind: 'media' } },
  ]);
  await render();
  expect(container.textContent).toContain('Remote project');
  expect(container.textContent).not.toContain('Saved HTML');
  expect(container.textContent).not.toContain('Image');
  expect(openExisting).not.toHaveBeenCalled();
  expect(mocks.cover).not.toHaveBeenCalled();
});

it('explains an unsupported direct-link tour while keeping retry and creation available', async () => {
  await render('unsupported');
  expect(container.textContent).toContain('scenario.editor.tourUnsupportedOpen');
  expect(actions()[0]?.disabled).toBe(false);
  const retry = actions().find((button) =>
    button.textContent?.includes('shared.editorStart.retry')
  );
  expect(retry).toBeDefined();
  await act(async () => retry!.click());
  expect(reload).toHaveBeenCalledOnce();
});

it('explains a recent project becoming unsupported during activation', async () => {
  mocks.list.mockResolvedValue([
    { id: 'changed', name: 'Changed tour', updatedAt: 7, availability: 'available' },
  ]);
  openExisting.mockRejectedValueOnce(new UnsupportedScenarioTourError());
  await render();
  const row = actions().find((button) => button.textContent?.includes('Changed tour'));
  expect(row).toBeDefined();
  await act(async () => row!.click());
  expect(container.textContent).toContain('scenario.editor.tourUnsupportedOpen');
  expect(openExisting).toHaveBeenCalledWith('changed');
});
