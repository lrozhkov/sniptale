// @vitest-environment jsdom
import { clickGuideControl } from './test-support/guide-controls';
import {
  loadScenarioCatalogFixture,
  prepareScenarioTranslations,
} from './test-support/translations.test-support';
vi.mock('../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadScenarioCatalogFixture>[0]) =>
    loadScenarioCatalogFixture(locale),
}));
beforeAll(prepareScenarioTranslations);

import { GUIDE_AUTOSAVE_IDLE_MS } from './runtime/autosave';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeAll, expect, it, vi } from 'vitest';
import {
  createGuideProject,
  createGuideStep,
  createGuideParagraphs,
} from '../../features/scenario/project/public';
import { createTranslator } from '../../platform/i18n';
import { GuideReader } from './reader';

const io = vi.hoisted(() => ({
  html: vi.fn(),
  markdown: vi.fn(),
  load: vi.fn(),
  previous: vi.fn(),
  asset: vi.fn(),
  create: vi.fn(),
  duplicate: vi.fn(),
  remove: vi.fn(),
  save: vi.fn(),
  importImages: vi.fn(),
  select: vi.fn(),
  mount: vi.fn(),
}));
vi.mock('./runtime/html-export', () => ({ exportGuideHtml: io.html }));
vi.mock('./runtime/markdown-export', () => ({ exportGuideMarkdown: io.markdown }));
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
}));
vi.mock('../platform/browser-driver', () => ({ replaceScenarioEditorSelectionInUrl: io.select }));
vi.mock('../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../platform/i18n')>()),
  useAppLocale: () => 'en',
}));
vi.mock('../../ui/page-bootstrap', () => ({ renderPageShell: io.mount }));
import { ScenarioEditorPage } from './ScenarioEditorPage';

it('navigates bounded reading pages without changing the canonical document', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const project = createGuideProject('Guide');
  project.items = [
    {
      kind: 'section',
      id: 'intro',
      title: 'Introduction',
      paragraphs: createGuideParagraphs('Read first'),
    },
    createGuideStep('Step', 'step'),
    createGuideStep('Second', 'second'),
  ];
  const original = structuredClone(project);
  const close = vi.fn();
  const button = (name: string) => {
    const node = [...host.querySelectorAll('button')].find(
      (node) => (node.getAttribute('aria-label') ?? node.textContent) === name
    );
    if (!node) throw new Error(`Missing ${name}`);
    return node;
  };
  try {
    await act(async () =>
      root.render(
        <GuideReader
          project={project}
          images={{}}
          initialId="step"
          onClose={close}
          t={createTranslator('en')}
        />
      )
    );
    expect(document.activeElement).toBe(button('Back to editing'));
    expect(host.querySelectorAll('.guide-read-document > *')).toHaveLength(3);
    await act(async () => button('Step by step').click());
    const reader = host.querySelector('.guide-reader');
    io.html.mockResolvedValue('saved');
    await act(async () => button('Save standalone HTML').click());
    expect(io.html).toHaveBeenLastCalledWith(
      expect.objectContaining({ reading: { mode: 'steps', navigation: 'top' } })
    );
    expect(host.querySelector('.guide-reader')).toBe(reader);
    expect(host.querySelector('.guide-html-workbench')).toBeNull();
    expect(host.querySelectorAll('.guide-read-document > *')).toHaveLength(2);
    expect(button('Next step').disabled).toBe(false);
    await act(async () => button('Next step').click());
    expect(host.querySelector('.guide-read-document section')).toBeNull();
    expect(button('Next step').disabled).toBe(true);
    await act(async () => button('Previous step').click());
    expect(host.querySelector('.guide-read-document section')?.id).toBe('intro');
    expect(button('Previous step').disabled).toBe(true);
    await act(async () =>
      button('Previous step').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
      )
    );
    expect(host.querySelector('.guide-read-document article')?.id).toBe('second');
    await act(async () => button('Document').click());
    expect(host.querySelectorAll('.guide-read-document > *')).toHaveLength(3);
    await act(async () => host.querySelector('a')!.click());
    expect(host.querySelector('a')?.getAttribute('aria-current')).toBe('step');
    await act(async () =>
      button('Back to editing').dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
      )
    );
    expect(close).toHaveBeenCalledOnce();
    expect(project).toEqual(original);
    await act(async () =>
      root.render(
        <GuideReader
          project={createGuideProject('Empty')}
          images={{}}
          initialId={null}
          onClose={close}
          t={createTranslator('en')}
        />
      )
    );
    expect(host.querySelector('[role="status"]')?.textContent).toBe('This guide has no steps yet');
    await act(async () => button('Step by step').click());
    expect(button('Previous step').disabled).toBe(true);
    expect(button('Next step').disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('enters and leaves reading without reloading or saving the project', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const project = createGuideProject('Guide', 'guide');
  project.items = [createGuideStep('First', 'first')];
  io.load.mockResolvedValue(project);
  io.previous.mockReturnValue([]);
  io.save.mockImplementation(async (value) => ({ project: value, workspaceRevision: 2 }));
  window.history.replaceState({}, '', '/?projectId=guide&stepId=first');
  const button = (label: string) => {
    const node = [...host.querySelectorAll('button')].find(
      (node) => node.getAttribute('aria-label') === label
    );
    if (!node) throw new Error(`Missing ${label}`);
    return node;
  };
  try {
    await act(async () => root.render(<ScenarioEditorPage />));
    const loads = io.load.mock.calls.length;
    const saves = io.save.mock.calls.length;
    await clickGuideControl('Export', host);
    expect(host.querySelector('.guide-reader')).not.toBeNull();
    await act(async () => button('Back to editing').click());
    expect(host.querySelector('.guide-reader')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-primary-menu]'));
    expect(host.querySelector('article[data-selected="true"]')?.id).toBe('first');
    expect(io.load.mock.calls.length).toBe(loads);
    expect(io.save.mock.calls.length).toBe(saves);
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps export activation available during a pending autosave', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const project = createGuideProject('Guide', 'guide');
  project.items = [createGuideStep('First', 'first')];
  io.load.mockResolvedValue(project);
  io.previous.mockReturnValue([]);
  let complete:
    | ((value: { project: typeof project; workspaceRevision: number }) => void)
    | undefined;
  io.save.mockReset().mockImplementation(
    () =>
      new Promise((resolve) => {
        complete = resolve;
      })
  );
  window.history.replaceState({}, '', '/?projectId=guide&stepId=first');
  try {
    await act(async () => root.render(<ScenarioEditorPage />));
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Scenario"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(
        input,
        'Edited guide'
      );
      input.dispatchEvent(new Event('input', { bubbles: true }));
      await vi.advanceTimersByTimeAsync(GUIDE_AUTOSAVE_IDLE_MS);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(GUIDE_AUTOSAVE_IDLE_MS);
    });
    expect(io.save).toHaveBeenCalledOnce();
    await clickGuideControl('Export', host);
    expect(host.querySelector('.guide-reader')).not.toBeNull();
    await act(async () =>
      complete?.({
        project: { ...project, name: 'Edited guide', updatedAt: project.updatedAt + 1 },
        workspaceRevision: 2,
      })
    );
    expect(host.querySelector('.guide-reader')).not.toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

it('prioritizes direct HTML and ZIP downloads and separates Print navigation with an arrow', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  io.markdown.mockReset().mockResolvedValue('saved');
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const project = createGuideProject('Guide');
  project.items = [createGuideStep('First', 'first')];
  try {
    await act(async () =>
      root.render(
        <GuideReader
          project={project}
          images={{}}
          initialId="first"
          onClose={() => {}}
          t={createTranslator('en')}
        />
      )
    );
    const formats = host.querySelector('fieldset.guide-export-formats')!;
    expect(formats.querySelector('legend')?.textContent).toBe('Export format');
    const buttons = [...formats.querySelectorAll('button')];
    expect(buttons.map((node) => node.getAttribute('aria-label') ?? node.textContent)).toEqual([
      'Save standalone HTML',
      'Save Markdown with images (ZIP)',
      'Print / PDF',
    ]);
    const [htmlButton, zipButton, printButton] = buttons as [
      HTMLButtonElement,
      HTMLButtonElement,
      HTMLButtonElement,
    ];
    expect(htmlButton.dataset['exportFormat']).toBe('html');
    expect(zipButton.dataset['exportFormat']).toBe('markdown');
    expect(printButton.dataset['exportNavigate']).toBe('print');
    expect(
      printButton.querySelector('svg.guide-export-action-cue')?.getAttribute('aria-hidden')
    ).toBe('true');
    const icons = buttons.map(
      (node) => node.querySelector('svg.guide-export-action-icon')?.innerHTML
    );
    expect(new Set(icons).size).toBe(3);

    // Direct ZIP download works immediately without touching reading controls.
    await act(async () => zipButton.click());
    expect(io.markdown).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.guide-html-export [role="status"]')?.textContent).toBe(
      'Markdown saved'
    );

    // Print / PDF navigates to the print surface and restores focus on return.
    await act(async () => printButton.click());
    expect(host.querySelector('.guide-print')).not.toBeNull();
    const backToExport = [...host.querySelectorAll('button')].find(
      (node) => node.getAttribute('title') === 'Back to export'
    )!;
    await act(async () => backToExport.click());
    expect(host.querySelector('.guide-reader')).not.toBeNull();
    expect(document.activeElement).toBe(host.querySelector('button[data-export-navigate="print"]'));
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
