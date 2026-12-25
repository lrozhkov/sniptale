// @vitest-environment jsdom

import type { GuideProject } from '@sniptale/runtime-contracts/scenario/types/guide';
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));

beforeAll(prepareScenarioTranslations);

import { createGuideProject, createGuideStep } from '../../features/scenario/project/factories';

const io = vi.hoisted(() => ({
  load: vi.fn(),
  acquire: vi.fn(),
  release: vi.fn(),
  previous: vi.fn(),
  asset: vi.fn(),
  create: vi.fn(),
  duplicate: vi.fn(),
  remove: vi.fn(),
  save: vi.fn(),
  importImages: vi.fn(),
  select: vi.fn(),
  mount: vi.fn(),
  list: vi.fn(),
}));
vi.mock('../../composition/persistence/sync-capture/checkpoint-publication', () => ({
  acquireSyncCheckpointEdit: io.acquire,
}));
vi.mock('./library-browser', () => ({
  GuideLibraryBrowser: ({
    onChoose,
  }: Pick<ComponentProps<typeof GuideLibraryBrowser>, 'onChoose'>) => (
    <button onClick={() => onChoose('library-image', 'one.png', 'image')}>Library image</button>
  ),
}));
vi.mock('./runtime/resource-session', () => ({ useGuideResourceSession: () => enterSession }));
const enterSession = async () => true;
vi.mock('../../composition/persistence/scenario/history', () => ({
  getScenarioEditingSnapshot: async (id: string) => {
    const project = await io.load(id);
    return project
      ? {
          project,
          workspaceRevision: 1,
          editingHistory: { version: 1, past: io.previous() ?? [], future: [] },
        }
      : null;
  },
}));
vi.mock('../../composition/persistence/scenario/store/project-records/assets', () => ({
  getScenarioAssetBlob: io.asset,
}));
vi.mock('../../composition/persistence/scenario/store/public', () => ({
  getScenarioAssetBlob: io.asset,
  createScenarioProjectRecord: io.create,
  duplicateScenarioProjectRecord: io.duplicate,
  deleteScenarioProjectRecord: io.remove,
  saveScenarioProjectRecord: io.save,
  importScenarioImages: io.importImages,
  listScenarioProjectSummaries: io.list,
  getScenarioProjectRecord: io.load,
}));
vi.mock('../platform/browser-driver', () => ({ replaceScenarioEditorSelectionInUrl: io.select }));
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  useAppLocale: () => 'en',
}));
vi.mock('../../ui/page-bootstrap', () => ({ renderPageShell: io.mount }));
import { useGuideHistory } from './runtime/history';
import { GUIDE_AUTOSAVE_IDLE_MS } from './runtime/autosave';
import { ScenarioEditorPage } from './ScenarioEditorPage';
import type { GuideLibraryBrowser } from './library-browser';
import { clickGuideControl, changeState } from './test-support/guide-controls';

let root: Root;
let container: HTMLDivElement;
function committedSnapshot(
  project: ReturnType<typeof createGuideProject>,
  workspaceRevision: number
) {
  return { project, workspaceRevision };
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  io.release.mockResolvedValue(undefined);
  io.acquire.mockResolvedValue({ release: io.release });
  io.previous.mockReturnValue([]);
  io.list.mockResolvedValue([]);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  window.history.replaceState({}, '', '/?projectId=guide');
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  const project = createGuideProject('Local guide', 'guide', 100);
  project.items.push(createGuideStep('First step', 'first'));
  io.load.mockResolvedValue(project);
  io.asset.mockResolvedValue(undefined);
  io.save.mockImplementation(async (value, { expectedRevision: revision, editingHistory }) => ({
    ...committedSnapshot({ ...value, updatedAt: 101 }, revision + 1),
    editingHistory,
  }));
  io.duplicate.mockImplementation(async (value, name) =>
    committedSnapshot({ ...value, id: 'copy', name, updatedAt: 102 }, 37)
  );
  io.remove.mockResolvedValue(undefined);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => root.render(<ScenarioEditorPage />));
}
async function click(label: string, scope: ParentNode = container) {
  await clickGuideControl(label, scope);
}

async function settleAutosave() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(GUIDE_AUTOSAVE_IDLE_MS);
  });
}

async function editField(selector: string, value: string) {
  const field = container.querySelector(selector);
  if (!(field instanceof HTMLInputElement) && !(field instanceof HTMLTextAreaElement))
    throw new Error('Missing field');
  await act(async () => {
    field.focus();
    const prototype =
      field instanceof HTMLInputElement
        ? HTMLInputElement.prototype
        : HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')?.set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

it('saves the edited project title and added steps against the loaded revision', async () => {
  await render();
  expect(container.querySelectorAll('article')).toHaveLength(1);
  await editField('input[aria-label="Scenario"]', 'Renamed guide');
  await click('Add step');
  expect(container.querySelectorAll('article')).toHaveLength(2);
  await settleAutosave();
  expect(io.save).toHaveBeenCalledWith(
    expect.objectContaining({
      version: 4,
      name: 'Renamed guide',
      items: expect.arrayContaining([expect.objectContaining({ id: 'first' })]),
    }),
    {
      expectedRevision: 1,
      historyActionId: expect.any(String),
      editingHistory: expect.objectContaining({
        version: 1,
        past: expect.any(Array),
        future: expect.any(Array),
      }),
    }
  );
  expect(io.save).toHaveBeenCalledOnce();
  const [saved, options] = io.save.mock.calls[0]!;
  expect(saved.items).toHaveLength(2);
  expect(options.editingHistory.past.map((project: GuideProject) => project.name)).toEqual([
    'Local guide',
    'Renamed guide',
  ]);
  expect(options.editingHistory.past[1].items).toHaveLength(1);
  expect(container.querySelector('[aria-label="Autosave: Saved"]')).not.toBeNull();
  expect(container.querySelector('.guide-page-feedback')).toBeNull();
});

it('keeps recoverable edits after save failure and allows retry', async () => {
  io.save.mockRejectedValueOnce(new Error('quota'));
  await render();
  await click('Add step');
  await settleAutosave();
  expect(container.querySelectorAll('article')).toHaveLength(2);
  expect(container.textContent).toContain('Your edits remain in the editor');
  await click('Retry');
  expect(io.save).toHaveBeenCalledTimes(2);
  expect(container.querySelector('[aria-label="Autosave: Saved"]')).not.toBeNull();
  expect(container.querySelector('.guide-page-feedback')).toBeNull();
});

it('preserves edits and stops repeated saves after a concurrent project change', async () => {
  const error = new Error('Changed elsewhere');
  error.name = 'StaleScenarioAggregateRevisionError';
  io.save.mockRejectedValueOnce(error);
  await render();
  await click('Add step');
  await settleAutosave();
  expect(container.textContent).toContain('This project changed in another tab');
  expect(container.querySelectorAll('article')).toHaveLength(2);
  await settleAutosave();
  expect(io.save).toHaveBeenCalledTimes(1);
});

it('recovers a conflicted edit buffer by copying it and retains it if copying fails', async () => {
  const error = new Error('Changed elsewhere');
  error.name = 'StaleScenarioAggregateRevisionError';
  io.save.mockRejectedValueOnce(error);
  await render();
  await click('Add step');
  await settleAutosave();
  io.duplicate.mockRejectedValueOnce(new Error('quota'));
  await click('Duplicate project');
  expect(container.querySelectorAll('article')).toHaveLength(2);
  expect(container.textContent).toContain('Could not create a copy');
  expect(container.textContent).toContain('This project changed in another tab');
  await settleAutosave();
  expect(io.save).toHaveBeenCalledTimes(1);
  await click('Duplicate project');
  expect(io.duplicate).toHaveBeenLastCalledWith(
    expect.objectContaining({ id: 'guide', items: expect.any(Array) }),
    'Local guide — copy'
  );
  expect(io.select).toHaveBeenLastCalledWith({ projectId: 'copy' });
  expect(container.querySelectorAll('article')).toHaveLength(2);
  expect(container.textContent).not.toContain('Could not create a copy');
  expect(
    container.querySelector<HTMLButtonElement>(
      '.guide-insertion-item[data-end="true"] .guide-action-menu-anchor > button'
    )?.disabled
  ).toBe(false);
  await click('Add step');
  await settleAutosave();
  expect(io.save).toHaveBeenLastCalledWith(expect.objectContaining({ id: 'copy' }), {
    expectedRevision: 37,
    historyActionId: expect.any(String),
    editingHistory: expect.objectContaining({
      version: 1,
      past: expect.any(Array),
      future: expect.any(Array),
    }),
  });
});

it('preserves Undo during autosave and adopts the acknowledged revision', async () => {
  let complete: (() => void) | undefined;
  io.save.mockImplementation(
    (project) =>
      new Promise((resolve) => {
        complete = () => resolve(committedSnapshot({ ...project, updatedAt: 101 }, 2));
      })
  );
  await render();
  await click('Add step');
  await settleAutosave();
  const main = container.querySelector('main');
  if (!main) throw new Error('Missing page');
  await act(async () =>
    main.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true, cancelable: true })
    )
  );
  expect(container.querySelectorAll('article')).toHaveLength(1);
  const pendingUndoClose = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(pendingUndoClose);
  expect(pendingUndoClose.defaultPrevented).toBe(true);
  await act(async () => complete?.());
  expect(container.querySelectorAll('article')).toHaveLength(1);
  io.save.mockImplementation(async (project) =>
    committedSnapshot({ ...project, updatedAt: 102 }, 2)
  );
  await settleAutosave();
  expect(io.save).toHaveBeenLastCalledWith(expect.objectContaining({ items: expect.any(Array) }), {
    expectedRevision: 2,
    historyActionId: expect.any(String),
    editingHistory: expect.objectContaining({
      version: 1,
      past: expect.any(Array),
      future: expect.any(Array),
    }),
  });
});

it('keeps image import undoable and saves Undo against its new revision', async () => {
  vi.stubGlobal('URL', { createObjectURL: vi.fn(() => 'blob:preview'), revokeObjectURL: vi.fn() });
  io.importImages.mockImplementation(async ({ project }) =>
    committedSnapshot(
      {
        ...project,
        updatedAt: 105,
        items: [...project.items, createGuideStep('Imported', 'imported')],
      },
      37
    )
  );
  await render();
  await editField('article#first .guide-step-title', 'Unsaved title');
  await click('Project media');
  await click('Image library');
  await click('Library image', document.body);
  await click('Import selected', document.body);
  await click('Close', document.body);
  expect(io.importImages.mock.calls[0]?.[0]).toMatchObject({
    baseUpdatedAt: 100,
    project: { items: [{ title: 'Unsaved title' }] },
    expectedRevision: 1,
  });
  expect(container.querySelectorAll('article')).toHaveLength(2);
  await click('Undo');
  expect(container.querySelectorAll('article')).toHaveLength(1);
  expect(container.querySelector('article .guide-step-title')).toHaveProperty(
    'value',
    'Unsaved title'
  );
  await settleAutosave();
  expect(io.save).toHaveBeenLastCalledWith(expect.anything(), {
    expectedRevision: 37,
    historyActionId: expect.any(String),
    editingHistory: expect.objectContaining({
      version: 1,
      past: expect.any(Array),
      future: expect.any(Array),
    }),
  });
});

it('skips autosave when Undo then Redo restores the durable snapshot', async () => {
  await render();
  await click('Add step');
  await settleAutosave();
  expect(io.save).toHaveBeenCalledTimes(1);
  await click('Undo');
  await click('Redo');
  const unchangedClose = new Event('beforeunload', { cancelable: true });
  await act(async () => window.dispatchEvent(unchangedClose));
  expect(unchangedClose.defaultPrevented).toBe(false);
  await settleAutosave();
  expect(io.save).toHaveBeenCalledTimes(1);
  expect(container.querySelector('.guide-page-feedback')).toBeNull();
});

it('opens stored revisions in ordinary undo and autosaves against the current revision', async () => {
  const previous = createGuideProject('Previous guide', 'guide', 90);
  io.previous.mockReturnValue([previous]);
  await render();
  await click('Undo');
  expect(container.querySelector('input')?.value).toBe('Previous guide');
  await settleAutosave();
  expect(io.save).toHaveBeenCalledWith(previous, {
    expectedRevision: 1,
    historyActionId: expect.any(String),
    editingHistory: expect.objectContaining({
      version: 1,
      past: expect.any(Array),
      future: expect.any(Array),
    }),
  });
  await click('Redo');
  expect(container.querySelector('input')?.value).toBe('Local guide');
});

it('protects actual page input across held pointer saves and completes without blur', async () => {
  await render();
  const field = container.querySelector('input[aria-label="Scenario"]')!;
  const pointer = (kind: string) => {
    const event = new Event(kind, { bubbles: true });
    Object.defineProperty(event, 'pointerId', { value: 4 });
    field.dispatchEvent(event);
  };
  act(() => pointer('pointerdown'));
  await editField('input[aria-label="Scenario"]', 'Intermediate');
  expect(io.acquire).toHaveBeenCalledOnce();
  await settleAutosave();
  expect(io.save).toHaveBeenCalledOnce();
  expect(io.release).not.toHaveBeenCalled();
  await editField('input[aria-label="Scenario"]', 'Completed');
  await act(async () => {
    pointer('pointerup');
    await vi.advanceTimersByTimeAsync(0);
  });
  expect(io.save).toHaveBeenCalledTimes(2);
  expect(io.save.mock.calls.at(-1)![0].name).toBe('Completed');
  expect(io.release).toHaveBeenCalledOnce();
  expect(document.activeElement).toBe(field);
});

it('restores both history branches through the React owner without treating loading as an edit', async () => {
  let history!: ReturnType<typeof useGuideHistory>;
  const edited = vi.fn();
  function Probe() {
    history = useGuideHistory({ canEdit: () => true, onEdit: edited, onFailure: vi.fn() });
    return (
      <>
        <output>{history.project?.name}</output>
        <button aria-label="Restore undo" onClick={history.undo} disabled={!history.canUndo}>
          Undo
        </button>
        <button aria-label="Restore redo" onClick={history.redo} disabled={!history.canRedo}>
          Redo
        </button>
      </>
    );
  }
  await act(async () => root.render(<Probe />));
  const current = createGuideProject('Restored current', 'guide', 100);
  const before = { ...current, name: 'Before current' };
  const after = { ...current, name: 'After current' };
  act(() => history.reset(current, [before], [after]));
  expect(edited).not.toHaveBeenCalled();
  expect(history.actionId).toBeUndefined();
  expect(history.editingHistory).toEqual({ version: 1, past: [before], future: [after] });
  const redo = container.querySelector('[aria-label="Restore redo"]');
  const undo = container.querySelector('[aria-label="Restore undo"]');
  if (!(redo instanceof HTMLButtonElement) || !(undo instanceof HTMLButtonElement))
    throw new Error('History controls did not mount');
  expect(redo.disabled).toBe(false);
  expect(undo.disabled).toBe(false);
  await act(async () => redo.click());
  expect(container.querySelector('output')?.textContent).toBe('After current');
  await act(async () => undo.click());
  expect(container.querySelector('output')?.textContent).toBe('Restored current');
  expect(edited).toHaveBeenCalledTimes(2);
  expect(io.save).not.toHaveBeenCalled();
});

it('keeps consecutive numeric holds as separate Undo actions in one persisted checkpoint', async () => {
  await render();
  const link = container.querySelector<HTMLAnchorElement>('a[href="#first"]');
  if (!link) throw new Error('Missing step navigation');
  await act(async () => link.click());
  await click('Numbering');
  await changeState(container, 'Numbering reset');
  const input = () => container.querySelector<HTMLInputElement>('input[aria-label="Start at"]')!;
  const increase = container.querySelector<HTMLButtonElement>('[aria-label="Start at increase"]');
  if (!increase) throw new Error('Missing numeric stepper');
  const pointer = async (type: string, target: EventTarget) => {
    await act(async () =>
      target.dispatchEvent(
        new MouseEvent(type, {
          bubbles: true,
          cancelable: true,
          button: 0,
        })
      )
    );
  };
  await pointer('pointerdown', increase);
  for (const elapsed of [220, 70, 70]) {
    await act(async () => vi.advanceTimersByTimeAsync(elapsed));
  }
  expect(input().value).toBe('4');
  await pointer('pointerup', increase);
  await pointer('pointerdown', increase);
  await pointer('pointerup', increase);
  expect(input().value).toBe('5');
  await click('Undo');
  expect(input().value).toBe('4');
  await click('Undo');
  expect(input().value).toBe('1');
  await click('Redo');
  expect(input().value).toBe('4');
  await click('Redo');
  expect(input().value).toBe('5');
  await settleAutosave();
  expect(io.save).toHaveBeenCalledOnce();
  const [saved, options] = io.save.mock.calls[0]!;
  expect(saved.items[0].numbering?.restartAt).toBe(5);
  expect(
    options.editingHistory.past.slice(-2).map((project: GuideProject) => {
      const item = project.items[0];
      return item?.kind === 'step' ? item.numbering?.restartAt : undefined;
    })
  ).toEqual([1, 4]);
  expect(options.editingHistory.future).toEqual([]);
});

it('keeps a caret click inside the focused field in the current text edit', async () => {
  await render();
  await editField('input[aria-label="Scenario"]', 'Local guide A');
  const title = container.querySelector<HTMLInputElement>('input[aria-label="Scenario"]')!;
  await act(async () =>
    title.dispatchEvent(
      new MouseEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        button: 0,
      })
    )
  );
  await act(async () =>
    title.dispatchEvent(
      new MouseEvent('pointerup', {
        bubbles: true,
        cancelable: true,
        button: 0,
      })
    )
  );
  await editField('input[aria-label="Scenario"]', 'Local guide AB');
  await click('Undo');
  expect(title.value).toBe('Local guide');
  await click('Redo');
  expect(title.value).toBe('Local guide AB');
});
