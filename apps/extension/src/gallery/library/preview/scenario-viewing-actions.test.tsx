// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, beforeAll } from 'vitest';
import {
  loadGalleryCatalogFixture,
  prepareGalleryTranslations,
} from '../../test-support/translations.test-support';

vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadGalleryCatalogFixture>[0]) =>
    loadGalleryCatalogFixture(locale),
}));

beforeAll(() => prepareGalleryTranslations('en'));
const io = vi.hoisted(() => ({ snapshot: vi.fn(), open: vi.fn() }));
vi.mock('../../../composition/persistence/scenario/projects/viewing', () => ({
  readScenarioViewingSnapshot: io.snapshot,
}));
vi.mock('../../../platform/navigation/extension-pages/scenario-editor', () => ({
  buildScenarioEditorUrl: ({ projectId, view }: { projectId: string; view?: string }) =>
    `https://extension.test/?projectId=${projectId}${view ? `&view=${view}` : ''}`,
}));
vi.mock('../../../platform/navigation/extension-pages/index', async (original) => ({
  ...(await original<typeof import('../../../platform/navigation/extension-pages/index')>()),
  openScenarioEditorPage: io.open,
}));
import { ScenarioViewingActions } from './scenario-viewing-actions';
it('opens the current source project from an export row and hides unavailable projects', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  io.snapshot.mockResolvedValue({ project: { tour: {} }, revision: 1 });
  await act(async () =>
    root.render(
      <ScenarioViewingActions
        projectId="p"
        exportEntry={{
          id: 'export',
          projectId: 'p',
          filename: 'old.html',
          format: 'html',
          size: 4,
          createdAt: 1,
        }}
      />
    )
  );
  const open = host.querySelector<HTMLButtonElement>('button:not([disabled])');
  expect(open?.textContent).toMatch(/Открыть текущий проект|Open current project/);
  await act(async () => open?.click());
  expect(io.open).toHaveBeenCalledWith('p');
  io.snapshot.mockResolvedValue({ project: {} });
  await act(async () => root.render(<ScenarioViewingActions projectId="guide-only" />));
  expect(host.querySelectorAll('a')).toHaveLength(1);
  io.snapshot.mockResolvedValue(null);
  await act(async () => root.render(<ScenarioViewingActions projectId="deleted" />));
  expect(host.querySelectorAll('a')).toHaveLength(0);
  act(() => root.unmount());
});

it('drops stale availability when the inspected project or committed revision changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  let finishFirst!: (value: unknown) => void;
  io.snapshot.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishFirst = resolve;
      })
  );
  await act(async () => root.render(<ScenarioViewingActions projectId="first" revision={1} />));
  io.snapshot.mockResolvedValueOnce({ project: { tour: {} }, revision: 1 });
  await act(async () => root.render(<ScenarioViewingActions projectId="second" revision={1} />));
  expect(host.querySelectorAll('a')).toHaveLength(2);
  await act(async () => finishFirst({ project: {}, revision: 1 }));
  expect(host.querySelectorAll('a')).toHaveLength(2);
  io.snapshot.mockResolvedValueOnce({ project: {}, revision: 2 });
  await act(async () => root.render(<ScenarioViewingActions projectId="second" revision={2} />));
  expect(host.querySelectorAll('a')).toHaveLength(1);
  io.snapshot.mockResolvedValueOnce({ project: {}, revision: 4 });
  await act(async () => root.render(<ScenarioViewingActions projectId="second" revision={3} />));
  expect(host.querySelectorAll('a')).toHaveLength(1);
  await act(async () =>
    root.render(
      <ScenarioViewingActions projectId="second" revision={2} availability="unavailable" />
    )
  );
  expect(host.querySelectorAll('a')).toHaveLength(0);
  act(() => root.unmount());
});

it('keeps export and source navigation icons distinct across available and unavailable inspector states', async () => {
  const host = document.createElement('div');
  const root = createRoot(host);
  io.snapshot.mockResolvedValue({ project: {} });
  const entry = {
    id: 'export',
    projectId: 'p',
    filename: 'guide.html',
    format: 'html' as const,
    size: 4,
    createdAt: 1,
  };
  await act(async () =>
    root.render(<ScenarioViewingActions projectId="p" layout="inspector" exportEntry={entry} />)
  );
  expect(host.querySelector('button:disabled .lucide-file-text')).not.toBeNull();
  expect(host.querySelector('button .lucide-arrow-up-right')).not.toBeNull();
  await act(async () =>
    root.render(
      <ScenarioViewingActions
        projectId="p"
        layout="inspector"
        availability="unavailable"
        exportEntry={{ ...entry, html: { mode: 'guide', assetId: 'html' } }}
      />
    )
  );
  expect(host.querySelectorAll('a')).toHaveLength(1);
  expect(host.querySelector('a .lucide-file-text')).not.toBeNull();
  expect(host.querySelector('.lucide-arrow-up-right')).toBeNull();
  await act(async () =>
    root.render(
      <ScenarioViewingActions
        projectId="p"
        availability="unavailable"
        exportEntry={{ ...entry, html: { mode: 'guide', assetId: 'html' } }}
      />
    )
  );
  expect(host.querySelector('svg')).toBeNull();
  act(() => root.unmount());
});

it('rechecks the shown export source revision on Open and preserves the saved file on refusal', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry = {
    id: 'export',
    projectId: 'stale',
    filename: 'old.html',
    format: 'html' as const,
    size: 4,
    createdAt: 1,
    html: { mode: 'guide' as const, assetId: 'saved' },
  };
  io.open.mockClear();
  io.snapshot
    .mockResolvedValueOnce({ revision: 5, project: {} })
    .mockResolvedValueOnce({ revision: 6, project: {} });
  await act(async () =>
    root.render(
      <ScenarioViewingActions
        projectId="stale"
        revision={5}
        sourceLifecycleUpdatedAt={1}
        exportEntry={entry}
      />
    )
  );
  expect(host.querySelectorAll('a')).toHaveLength(1);
  const open = host.querySelector('button');
  expect(open).not.toBeNull();
  open?.focus();
  await act(async () => open?.click());
  expect(document.activeElement).toBe(host.querySelector('a'));
  expect(io.open).not.toHaveBeenCalled();
  expect(host.querySelector('button')).toBeNull();
  expect(host.querySelector('[role="status"]')?.textContent).toContain(
    'source project is unavailable'
  );
  expect(host.querySelectorAll('a')).toHaveLength(1);
  io.snapshot.mockResolvedValueOnce({ revision: 5, project: {} });
  await act(async () =>
    root.render(
      <ScenarioViewingActions
        projectId="stale"
        revision={5}
        sourceLifecycleUpdatedAt={2}
        exportEntry={entry}
      />
    )
  );
  expect(host.querySelector('button')?.disabled).toBe(false);
  expect(host.querySelector('[role="status"]')).toBeNull();
  act(() => root.unmount());
  host.remove();
});

it('keeps the same ready export source retryable when creating its tab fails', async () => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const entry = {
    id: 'export-retry',
    projectId: 'retry',
    filename: 'old.html',
    format: 'html' as const,
    size: 4,
    createdAt: 1,
    html: { mode: 'guide' as const, assetId: 'saved' },
  };
  const opening = Promise.withResolvers<void>();
  io.open.mockClear().mockReturnValueOnce(opening.promise);
  io.snapshot.mockResolvedValue({ revision: 5, project: {} });
  await act(async () =>
    root.render(<ScenarioViewingActions projectId="retry" revision={5} exportEntry={entry} />)
  );
  const open = host.querySelector('button');
  expect(open?.disabled).toBe(false);
  open?.focus();
  await act(async () => open?.click());
  expect(document.activeElement).toBe(open);
  expect(open?.getAttribute('aria-disabled')).toBe('true');
  await act(async () => opening.reject(new Error('Tab creation failed')));
  expect(document.activeElement).toBe(open);
  expect(open?.getAttribute('aria-disabled')).toBeNull();
  expect(host.querySelector('[role="status"]')).not.toBeNull();
  expect(host.textContent).not.toContain('source project is unavailable');
  await act(async () => host.querySelector('button')?.click());
  expect(io.open).toHaveBeenCalledTimes(2);
  expect(host.querySelector('[role="status"]')).toBeNull();
  act(() => root.unmount());
  host.remove();
});

it.each([
  { sourceOwnsFocus: true, savedFile: true },
  { sourceOwnsFocus: false, savedFile: true },
  { sourceOwnsFocus: true, savedFile: false },
])(
  'handles live Trash with source focus=$sourceOwnsFocus and saved HTML=$savedFile',
  async ({ sourceOwnsFocus, savedFile }) => {
    const host = document.createElement('div');
    const outside = document.createElement('button');
    document.body.append(outside, host);
    const root = createRoot(host);
    const entry = {
      id: 'export-peer',
      projectId: 'peer',
      filename: 'old.html',
      format: 'html' as const,
      size: 4,
      createdAt: 1,
      ...(savedFile ? { html: { mode: 'guide' as const, assetId: 'saved' } } : {}),
    };
    io.snapshot.mockResolvedValue({ revision: 5, project: {} });
    const view = (inTrash: boolean) => (
      <ScenarioViewingActions
        projectId="peer"
        revision={5}
        sourceInTrash={inTrash}
        sourceLifecycleUpdatedAt={inTrash ? 2 : 1}
        exportEntry={entry}
      />
    );
    await act(async () => root.render(view(false)));
    const open = host.querySelector<HTMLButtonElement>('button:not([disabled])');
    expect(open).not.toBeNull();
    (sourceOwnsFocus ? open : outside)?.focus();
    await act(async () => root.render(view(true)));
    expect(host.querySelector('button:not([disabled])')).toBeNull();
    const fallback = host.querySelector(savedFile ? 'a' : 'nav');
    expect(document.activeElement).toBe(sourceOwnsFocus ? fallback : outside);
    act(() => root.unmount());
    outside.remove();
    host.remove();
  }
);
