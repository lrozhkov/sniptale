// @vitest-environment jsdom
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
import { act, type ComponentProps } from 'react';
import type { GuideLibraryBrowser } from './library-browser';
import { createRoot, type Root } from 'react-dom/client';
import { beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));

beforeAll(prepareScenarioTranslations);

import {
  createGuideParagraphs,
  createGuideProject,
  createGuideStep,
  createTourDocument,
} from '../../features/scenario/project/factories';
const io = vi.hoisted(() => ({
  load: vi.fn(),
  save: vi.fn(),
  request: vi.fn(),
  session: vi.fn(),
  select: vi.fn(),
  importImages: vi.fn(),
  library: false,
  exit: vi.fn(),
}));
vi.mock('../../ui/library-page-navigation', async (original) => {
  const navigation = await original<typeof import('../../ui/library-page-navigation')>();
  return {
    ...navigation,
    isLibraryPage: () => io.library,
    LibraryPageNavigation: ({
      prepareExit,
      disabled,
    }: ComponentProps<typeof navigation.LibraryPageNavigation>) =>
      io.library && (
        <navigation.LibraryPageButtons
          back
          disabled={Boolean(disabled)}
          onExit={(destination) => {
            void prepareExit?.().then((allowed) => {
              if (allowed) io.exit(destination);
            });
          }}
        />
      ),
  };
});
vi.mock('./library-browser', () => ({
  GuideLibraryBrowser: ({
    onChoose,
    previewContent,
  }: Pick<ComponentProps<typeof GuideLibraryBrowser>, 'onChoose' | 'previewContent'>) => (
    <>
      <button onClick={() => onChoose('library-image', 'one.png', 'image')}>Library image</button>
      <button onClick={() => onChoose('library-video', 'clip.mp4', 'video')}>Library video</button>
      {previewContent}
    </>
  ),
}));
vi.mock('./video-frame-resources', () => ({
  GuideVideoFrameResources: ({
    onAddTextStep,
  }: {
    onAddTextStep?: (title: string, description: string) => boolean;
  }) =>
    onAddTextStep ? (
      <button onClick={() => onAddTextStep('Context', 'Read before continuing')}>
        Frameless step
      </button>
    ) : (
      <p>No frameless action</p>
    ),
}));
vi.mock('../../workflows/ai-settings/query', () => ({
  requestAIScenarioModelSelection: async () => ({
    scenario: 'scenario-edit',
    providers: [
      {
        id: 'provider',
        name: 'NeuralDeep',
        connectionType: 'neuraldeep',
        incarnation: 'one',
        destinationKind: 'external',
        createdAt: 1,
        hasStoredApiKey: true,
      },
    ],
    models: [{ id: 'model', providerId: 'provider', modelCode: 'model', displayName: 'Model' }],
    remembered: null,
    resolution: { status: 'initial', modelId: 'model', previousSelection: null, reason: null },
  }),
  rememberAIScenarioModelSelection: async () => undefined,
}));
vi.mock('./runtime/ai-request', () => ({
  requestGuideAiProposal: io.request,
  verifyGuideAiBasis: async () => 1,
  GuideAiStaleError: class extends Error {},
}));
vi.mock('./runtime/resource-session', () => ({ useGuideResourceSession: () => enterSession }));
const enterSession = (projectId: string | null) => io.session(projectId);
vi.mock('../../composition/persistence/scenario/history', () => ({
  getScenarioEditingSnapshot: async () => {
    const project = await io.load();
    return project
      ? { project, workspaceRevision: 1, editingHistory: { version: 1, past: [], future: [] } }
      : null;
  },
}));
vi.mock('../../composition/persistence/scenario/store/project-records/assets', () => ({
  getScenarioAssetBlob: vi.fn(),
}));
vi.mock('../../composition/persistence/scenario/store/public', () => ({
  getScenarioAssetBlob: vi.fn(),
  createScenarioProjectRecord: vi.fn(),
  duplicateScenarioProjectRecord: vi.fn(),
  deleteScenarioProjectRecord: vi.fn(),
  saveScenarioProjectRecord: io.save,
  importScenarioImages: io.importImages,
}));
vi.mock('../platform/browser-driver', () => ({ replaceScenarioEditorSelectionInUrl: io.select }));
vi.mock('../../platform/i18n', async (original) => ({
  ...(await original<typeof import('../../platform/i18n')>()),
  useAppLocale: () => 'en',
}));
import { GUIDE_AUTOSAVE_IDLE_MS } from './runtime/autosave';
vi.mock('../../composition/gradient-preset-resources/use-gradient-preset-catalog', () => ({
  useGradientPresetCatalog: () => ({ presets: [], status: 'ready' }),
}));
import { ScenarioEditorPage } from './ScenarioEditorPage';
import { clickGuideControl } from './test-support/guide-controls';
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  io.library = false;
  io.exit.mockReset();
  window.history.replaceState({}, '', '/?projectId=guide');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  const project = createGuideProject('Local guide', 'guide', 100);
  project.items.push(createGuideStep('Step', 'step'));
  project.tour = createTourDocument();
  io.select.mockReset();
  io.importImages.mockReset();
  io.load.mockReset();
  io.load.mockResolvedValue(project);
  io.session.mockReset();
  io.session.mockResolvedValue(true);
  io.save.mockReset();
  io.request.mockReset();
  io.request.mockResolvedValue({ baseRevision: 3, changes: [] });
  io.save.mockImplementation(async (value) => ({
    project: { ...value, updatedAt: 101 },
    workspaceRevision: 2,
  }));
});
it('keeps the information note control mounted and enabled through autosave', async () => {
  const project = createGuideProject('Local guide', 'guide', 100);
  const step = createGuideStep('Step', 'step');
  step.blocks = [
    { kind: 'note', id: 'note', tone: 'info', paragraphs: createGuideParagraphs('Before') },
  ];
  project.items = [step];
  io.load.mockResolvedValue(project);
  let finish!: () => void;
  io.save.mockImplementationOnce(
    (source) =>
      new Promise((resolve) => {
        finish = () => resolve({ project: { ...source, updatedAt: 101 }, workspaceRevision: 2 });
      })
  );
  await act(async () => root.render(<ScenarioEditorPage />));
  const button = host.querySelector<HTMLButtonElement>('.guide-note-callout button')!;
  const field = host.querySelector<HTMLTextAreaElement>('.guide-note-callout textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
      field,
      'After'
    );
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(host.querySelector('.guide-note-callout button')).toBe(button);
  expect(button.disabled).toBe(false);
  await settle();
  expect(io.save).toHaveBeenCalledOnce();
  expect(host.querySelector('.guide-note-callout button')).toBe(button);
  expect(button.disabled).toBe(false);
  await act(async () => finish());
  expect(host.querySelector('.guide-note-callout button')).toBe(button);
  expect(button.disabled).toBe(false);
});
it.each(['stacked', 'side-by-side', 'comparison', 'text'] as const)(
  'adds a %s step with immediate text editing and no image prompt',
  async (layout) => {
    const project = createGuideProject('Guide', 'guide', 100);
    const step = createGuideStep('First', 'step');
    step.layout = layout;
    project.items = [step];
    io.load.mockResolvedValue(project);
    await act(async () => root.render(<ScenarioEditorPage />));
    await act(async () => host.querySelector<HTMLElement>('article#step')!.focus());
    await clickGuideControl('Add step', host);
    const added = host.querySelectorAll<HTMLElement>('article')[1]!;
    expect(added.dataset['layout']).toBe(layout);
    expect(added.querySelector('.guide-image-slot')).toBeNull();
    const body = added.querySelector<HTMLTextAreaElement>('.guide-description');
    expect(body).not.toBeNull();
    expect(document.activeElement).toBe(body);
  }
);
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
async function autosave(enabled: boolean) {
  await act(async () =>
    host.querySelector<HTMLButtonElement>('[data-ui="autosave-control"] button')!.click()
  );
  const toggle = document.querySelector<HTMLInputElement>('[role=switch]')!;
  if (toggle.checked !== enabled) await act(async () => toggle.click());
  await act(async () =>
    toggle.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  );
}
async function settle() {
  await act(async () => vi.advanceTimersByTimeAsync(GUIDE_AUTOSAVE_IDLE_MS));
}

async function openLibraryGuide() {
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
  };
  io.library = true;
  await act(async () => root.render(<ScenarioEditorPage />));
}

async function requestLibraryExit(destination: 'close' | 'back') {
  const button = host.querySelector<HTMLButtonElement>(
    `.guide-page-header [data-ui="library.page.${destination}"]`
  );
  expect(button).not.toBeNull();
  await act(async () => button!.click());
  await act(async () => vi.advanceTimersByTimeAsync(0));
}

async function chooseExitAction(label: string) {
  const button = [
    ...document.querySelectorAll<HTMLButtonElement>('dialog[role=alertdialog] button'),
  ].find((element) => element.textContent === label);
  expect(button).toBeDefined();
  await act(async () => button!.click());
  await act(async () => vi.advanceTimersByTimeAsync(0));
}

it('keeps the active guide open until Library exit saves the latest edit', async () => {
  let finish!: () => void;
  io.save.mockImplementationOnce(
    (project) =>
      new Promise((resolve) => {
        finish = () => resolve({ project: { ...project, updatedAt: 101 }, workspaceRevision: 2 });
      })
  );
  await openLibraryGuide();
  await changeProjectName('First draft');
  await settle();
  await changeProjectName('Latest draft');
  await requestLibraryExit('back');
  expect(io.exit).not.toHaveBeenCalled();
  expect(io.save).toHaveBeenCalledOnce();
  await act(async () => finish());
  expect(io.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ name: 'Latest draft' }),
    expect.objectContaining({ expectedRevision: 2 })
  );
  expect(io.exit).toHaveBeenCalledExactlyOnceWith('back');
});

it('keeps a tour draft on Library exit cancellation and saves it only on confirmation', async () => {
  await openLibraryGuide();
  await autosave(false);
  await clickGuideControl('Switch to tour', host);
  await changeProjectName('Manual tour');
  await requestLibraryExit('close');
  expect(document.activeElement?.textContent).toBe('Cancel');
  await chooseExitAction('Cancel');
  expect(io.save).not.toHaveBeenCalled();
  expect(io.exit).not.toHaveBeenCalled();
  expect(host.querySelector('input[aria-label="Scenario"]')).toHaveProperty('value', 'Manual tour');
  await requestLibraryExit('back');
  await chooseExitAction('Save and close');
  expect(io.save).toHaveBeenCalledOnce();
  expect(io.exit).toHaveBeenCalledExactlyOnceWith('back');
});

it('keeps a conflicting guide open until the user explicitly discards Library edits', async () => {
  io.save.mockRejectedValueOnce(
    Object.assign(new Error('Conflict'), { name: 'StaleScenarioAggregateRevisionError' })
  );
  await openLibraryGuide();
  await changeProjectName('Local draft');
  await requestLibraryExit('close');
  expect(io.exit).not.toHaveBeenCalled();
  expect(document.activeElement?.textContent).toBe('Cancel');
  await act(async () => {
    document.querySelector('dialog[role=alertdialog]')!.dispatchEvent(new Event('cancel'));
  });
  expect(host.querySelector('input[aria-label="Scenario"]')).toHaveProperty('value', 'Local draft');
  expect(host.querySelector('.guide-page-feedback')?.getAttribute('data-status')).toBe('conflict');
  expect(io.exit).not.toHaveBeenCalled();
  await requestLibraryExit('close');
  await chooseExitAction('Leave without saving');
  expect(io.save).toHaveBeenCalledOnce();
  expect(io.exit).toHaveBeenCalledExactlyOnceWith('close');
});
it('keeps autosave paused across guide/tour switching and saves latest edits on resume', async () => {
  await act(async () => root.render(<ScenarioEditorPage />));
  await autosave(false);
  await clickGuideControl('Switch to tour', host);
  expect(
    host.querySelector('[data-ui="autosave-control"] button')?.getAttribute('aria-label')
  ).toContain('Not saving');
  const title = host.querySelector<HTMLInputElement>('input[aria-label="Scenario"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
      title,
      'Paused tour title'
    );
    title.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await settle();
  expect(io.save).not.toHaveBeenCalled();
  await clickGuideControl('Switch to guide', host);
  await autosave(true);
  await settle();
  expect(io.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Paused tour title' }), {
    expectedRevision: 1,
    historyActionId: expect.any(String),
    editingHistory: expect.objectContaining({
      version: 1,
      past: expect.any(Array),
      future: expect.any(Array),
    }),
  });
});

async function changeProjectName(name: string, selector = 'input[aria-label="Scenario"]') {
  const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  await act(async () => {
    const prototype =
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(field, name);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('opens AI during a pending autosave and sends the latest draft once using the acknowledged revision', async () => {
  let release!: () => void;
  io.save.mockImplementationOnce(
    (source) =>
      new Promise((resolve) => {
        release = () => resolve({ project: { ...source, updatedAt: 101 }, workspaceRevision: 2 });
      })
  );
  io.save.mockImplementation(async (source) => ({
    project: { ...source, updatedAt: 102 },
    workspaceRevision: 2,
  }));
  await act(async () => root.render(<ScenarioEditorPage />));
  await changeProjectName('Earlier draft');
  await settle();
  await changeProjectName('Latest draft');
  const ai = host.querySelector<HTMLButtonElement>('[title="AI assistance"]')!;
  expect(ai.disabled).toBe(false);
  await act(async () => ai.click());
  expect(host.querySelector('[data-ui="scenario-editor.ai-inspector"]')).not.toBeNull();
  const send = [...document.querySelectorAll('button')].find(
    (node) => node.textContent === 'Get suggestions'
  )!;
  await act(async () => {
    send.click();
    send.click();
  });
  expect(io.request).not.toHaveBeenCalled();
  await act(async () => release());
  expect(io.save).toHaveBeenCalledTimes(2);
  expect(io.save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Latest draft' }), {
    expectedRevision: 2,
    historyActionId: expect.any(String),
    editingHistory: expect.objectContaining({
      version: 1,
      past: expect.any(Array),
      future: expect.any(Array),
    }),
  });
  expect(io.request).toHaveBeenCalledOnce();
  expect(io.request).toHaveBeenCalledWith(
    expect.objectContaining({
      project: expect.objectContaining({ name: 'Latest draft', updatedAt: 102 }),
    })
  );
  expect(document.querySelector('[role="alert"]')).toBeNull();
});

it('flushes a field boundary immediately while keeping continuous input coalesced', async () => {
  await act(async () => root.render(<ScenarioEditorPage />));
  await changeProjectName('Completed field');
  expect(io.save).not.toHaveBeenCalled();
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Scenario"]')!;
  await act(async () => field.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  expect(io.save).toHaveBeenCalledOnce();
  expect(io.save).toHaveBeenCalledWith(expect.objectContaining({ name: 'Completed field' }), {
    expectedRevision: 1,
    historyActionId: expect.any(String),
    editingHistory: expect.objectContaining({
      version: 1,
      past: expect.any(Array),
      future: expect.any(Array),
    }),
  });
});

it('keeps typing available during autosave and uses the acknowledged revision for newer content', async () => {
  let finish: (() => void) | undefined;
  io.save.mockImplementationOnce(
    (project) =>
      new Promise((resolve) => {
        finish = () => resolve({ project: { ...project, updatedAt: 101 }, workspaceRevision: 2 });
      })
  );
  await act(async () => root.render(<ScenarioEditorPage />));
  await changeProjectName('First draft', 'article#step .guide-step-title');
  await settle();
  expect(host.querySelector('.guide-page-feedback')).toBeNull();
  expect(io.save).toHaveBeenCalledTimes(1);
  expect(host.querySelector('article .guide-step-title')).toHaveProperty('disabled', false);
  await changeProjectName('More recent draft', 'article#step .guide-step-title');
  await act(async () => finish?.());
  expect(host.querySelector('article .guide-step-title')).toHaveProperty(
    'value',
    'More recent draft'
  );
  io.save.mockImplementation(async (project) => ({
    project: { ...project, updatedAt: 102 },
    workspaceRevision: 2,
  }));
  await settle();
  expect(io.save).toHaveBeenCalledTimes(2);
  expect(io.save).toHaveBeenLastCalledWith(
    expect.objectContaining({ items: [expect.objectContaining({ title: 'More recent draft' })] }),
    {
      expectedRevision: 2,
      historyActionId: expect.any(String),
      editingHistory: expect.objectContaining({
        version: 1,
        past: expect.any(Array),
        future: expect.any(Array),
      }),
    }
  );
  await clickGuideControl('Undo', host);
  expect(host.querySelector('article .guide-step-title')).toHaveProperty('value', 'Step');
});

it('protects a closing page until its latest edit is durable and does not autosave acknowledgments', async () => {
  await act(async () => root.render(<ScenarioEditorPage />));
  expect([...host.querySelectorAll('button')].some((button) => button.textContent === 'Save')).toBe(
    false
  );
  await changeProjectName('Last edit', 'article#step .guide-step-title');
  const pendingClose = new Event('beforeunload', { cancelable: true });
  await act(async () => window.dispatchEvent(pendingClose));
  expect(pendingClose.defaultPrevented).toBe(true);
  await settle();
  const savedClose = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(savedClose);
  expect(savedClose.defaultPrevented).toBe(false);
  expect(io.save).toHaveBeenCalledTimes(1);
});

it.each(['failed', 'conflict'] as const)(
  'protects a %s draft while confirmed reload is pending',
  async (status) => {
    const error = new Error('Save rejected');
    if (status === 'conflict') error.name = 'StaleScenarioAggregateRevisionError';
    io.save.mockRejectedValue(error);
    await act(async () => root.render(<ScenarioEditorPage />));
    await clickGuideControl('Add step', host);
    await settle();
    io.load.mockImplementationOnce(() => new Promise(() => {}));
    await confirmRecoveryReload();
    expect(host.querySelectorAll('article')).toHaveLength(2);
    const closing = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);
  }
);

it.each([
  ['failed', 'rejected'],
  ['conflict', 'rejected'],
  ['failed', 'missing'],
  ['conflict', 'missing'],
  ['failed', 'refused'],
  ['conflict', 'refused'],
] as const)('retains a %s draft after a %s reload', async (status, outcome) => {
  const error = new Error('Save rejected');
  if (status === 'conflict') error.name = 'StaleScenarioAggregateRevisionError';
  io.save.mockRejectedValue(error);
  await act(async () => root.render(<ScenarioEditorPage />));
  await clickGuideControl('Add step', host);
  await settle();
  if (outcome === 'rejected') io.load.mockRejectedValueOnce(new Error('Load rejected'));
  else if (outcome === 'missing') io.load.mockResolvedValueOnce(null);
  else io.session.mockResolvedValueOnce(false);
  await confirmRecoveryReload();
  expect(host.querySelectorAll('article')).toHaveLength(2);
  expect(host.querySelector('.guide-page-feedback')?.getAttribute('data-status')).toBe(status);
  const closing = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(closing);
  expect(closing.defaultPrevented).toBe(true);
  await settle();
  expect(io.save).toHaveBeenCalledTimes(1);
  await confirmRecoveryReload();
  expect(host.querySelectorAll('article')).toHaveLength(1);
  const recoveredClose = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(recoveredClose);
  expect(recoveredClose.defaultPrevented).toBe(false);
  expect(host.querySelector('.guide-page-feedback')).toBeNull();
});

async function confirmRecoveryReload() {
  const recovery = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'Reload project'
  );
  if (!recovery) throw new Error('Missing reload recovery');
  await act(async () => recovery.click());
  const confirm = [
    ...document.querySelectorAll<HTMLButtonElement>('[role="alertdialog"] button'),
  ].find((button) => button.textContent === 'Reload project');
  if (!confirm) throw new Error('Missing reload confirmation');
  await act(async () => confirm.click());
}

it('adds frameless content in one undo while preserving preview focus and selected step', async () => {
  await act(async () => root.render(<ScenarioEditorPage />));
  await clickGuideControl('Project media', host);
  await clickGuideControl('Image library', host);
  await clickGuideControl('Library video', document.body);
  const add = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent === 'Frameless step'
  )!;
  io.select.mockClear();
  await act(async () => {
    add.focus();
    add.click();
  });
  expect(document.activeElement).toBe(add);
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(io.select).not.toHaveBeenCalled();
  expect(io.importImages).not.toHaveBeenCalled();
  expect(host.querySelectorAll('article')).toHaveLength(2);
  await settle();
  expect(io.save.mock.lastCall?.[0].items.at(-1)).toMatchObject({
    title: 'Context',
    blocks: [{ kind: 'text', paragraphs: createGuideParagraphs('Read before continuing') }],
  });
  await clickGuideControl('Close', document.body);
  await clickGuideControl('Undo', host);
  expect(host.querySelectorAll('article')).toHaveLength(1);
  await clickGuideControl('Redo', host);
  expect(host.querySelectorAll('article')).toHaveLength(2);
});
