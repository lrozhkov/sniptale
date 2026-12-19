// @vitest-environment jsdom
import { formatDate } from './date';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { createScenarioItem, createVideoProjectItem } from '../test-support/items';
import { readGalleryScenarioCurrentDocument } from '../items/scenario-document';
import {
  GalleryProjectDetails,
  GalleryProjectOpenAction,
  getGalleryProjectSummary,
} from './project-presentation';
import { translate } from '../../../platform/i18n';

const readCurrent = vi.hoisted(() => vi.fn());
vi.mock('../../../composition/persistence/scenario/projects', async (original) => ({
  ...(await original<typeof import('../../../composition/persistence/scenario/projects')>()),
  readCommittedScenarioCurrentDocument: readCurrent,
}));

it('ignores a previous Scenario revision while admitting the visible Open control', async () => {
  readCurrent.mockReset();
  const item = createScenarioItem();
  const old = Promise.withResolvers<{ workspaceRevision: number; project: object }>();
  const current = Promise.withResolvers<{ workspaceRevision: number; project: object }>();
  readCurrent.mockReturnValueOnce(old.promise).mockReturnValueOnce(current.promise);
  const container = document.createElement('div');
  const root = createRoot(container);
  const onOpen = vi.fn();
  const render = (workspaceRevision: number) => (
    <GalleryProjectOpenAction
      item={{
        ...item,
        project: { ...item.project, availability: 'pending' as const, workspaceRevision },
      }}
      onOpen={onOpen}
    />
  );
  act(() => root.render(render(1)));
  expect(
    readGalleryScenarioCurrentDocument(item.entityId, 1, {
      updatedAt: item.updatedAt,
      lifecycleUpdatedAt: item.lifecycle?.updatedAt ?? null,
    })
  ).toBeDefined();
  expect(readCurrent).toHaveBeenCalledOnce();
  expect(container.querySelector('button')?.disabled).toBe(true);
  act(() => root.render(render(2)));
  expect(readCurrent).toHaveBeenCalledTimes(2);
  await act(async () => old.resolve({ workspaceRevision: 1, project: {} }));
  expect(container.querySelector('button')?.disabled).toBe(true);
  await act(async () => current.resolve({ workspaceRevision: 2, project: {} }));
  expect(container.querySelector('button')?.disabled).toBe(false);
  act(() => container.querySelector('button')?.click());
  expect(onOpen).toHaveBeenCalledOnce();
  act(() => root.unmount());
});

it('re-admits a pending Scenario after restore or cross-tab update at the same revision', async () => {
  readCurrent.mockReset();
  const item = createScenarioItem();
  readCurrent
    .mockResolvedValueOnce({ workspaceRevision: 5, project: {} })
    .mockResolvedValueOnce(undefined);
  const container = document.createElement('div');
  const root = createRoot(container);
  const makeItem = (updatedAt: number, trashedAt?: number) => ({
    ...item,
    updatedAt,
    lifecycle: {
      savedAt: 1,
      storageClass: 'library' as const,
      updatedAt,
      ...(trashedAt === undefined ? {} : { trashedAt }),
    },
    project: {
      ...item.project,
      availability: 'pending' as const,
      workspaceRevision: 5,
      updatedAt,
    },
  });

  await act(async () =>
    root.render(<GalleryProjectOpenAction item={makeItem(10)} onOpen={vi.fn()} />)
  );
  expect(container.querySelector('button')?.disabled).toBe(false);

  await act(async () =>
    root.render(<GalleryProjectOpenAction item={makeItem(20, 20)} onOpen={vi.fn()} />)
  );
  expect(container.querySelector('button')).toBeNull();

  await act(async () =>
    root.render(<GalleryProjectOpenAction item={makeItem(30)} onOpen={vi.fn()} />)
  );
  expect(readCurrent).toHaveBeenCalledTimes(2);
  expect(container.querySelector('button')?.disabled).toBe(true);
  act(() => root.unmount());
});

it('ignores an in-flight pre-restore read at the same revision after restore', async () => {
  readCurrent.mockReset();
  const item = createScenarioItem();
  const stale = Promise.withResolvers<{ workspaceRevision: number; project: object } | undefined>();
  const fresh = Promise.withResolvers<{ workspaceRevision: number; project: object } | undefined>();
  readCurrent.mockReturnValueOnce(stale.promise).mockReturnValueOnce(fresh.promise);
  const container = document.createElement('div');
  const root = createRoot(container);
  const makeItem = (updatedAt: number) => ({
    ...item,
    updatedAt,
    lifecycle: {
      savedAt: 1,
      storageClass: 'library' as const,
      updatedAt,
    },
    project: {
      ...item.project,
      availability: 'pending' as const,
      workspaceRevision: 5,
      updatedAt,
    },
  });

  act(() => root.render(<GalleryProjectOpenAction item={makeItem(10)} onOpen={vi.fn()} />));
  expect(readCurrent).toHaveBeenCalledTimes(1);
  // Concurrent cover/card read of the same snapshot still coalesces into the single in-flight read.
  expect(
    readGalleryScenarioCurrentDocument(item.entityId, 5, {
      updatedAt: 10,
      lifecycleUpdatedAt: 10,
    })
  ).toBeDefined();
  expect(readCurrent).toHaveBeenCalledTimes(1);
  expect(container.querySelector('button')?.disabled).toBe(true);

  // Restore arrives at the same workspaceRevision while the pre-restore read is still in flight.
  act(() => root.render(<GalleryProjectOpenAction item={makeItem(30)} onOpen={vi.fn()} />));
  expect(readCurrent).toHaveBeenCalledTimes(2);

  await act(async () => stale.resolve(undefined));
  expect(container.querySelector('button')?.disabled).toBe(true);

  await act(async () => fresh.resolve({ workspaceRevision: 5, project: {} }));
  expect(container.querySelector('button')?.disabled).toBe(false);
  act(() => root.unmount());
});

it.each(['invalid', 'unsupported-engine1'] as const)(
  'explains the retired editor for %s legacy montages',
  (unavailableReason) => {
    const item = { ...createVideoProjectItem(), unavailableReason };
    const container = document.createElement('div');
    const root = createRoot(container);
    const onOpen = vi.fn();
    act(() => root.render(<GalleryProjectOpenAction item={item} onOpen={onOpen} />));
    expect(getGalleryProjectSummary(item)).toBe(translate('gallery.preview.legacyMontage'));
    expect(container.querySelector('button')).toBeNull();
    act(() => container.querySelector('button')?.click());
    expect(onOpen).not.toHaveBeenCalled();
    act(() => root.unmount());
  }
);

it('disables unavailable scenarios without inventing content counts', () => {
  const item = createScenarioItem();
  item.project.availability = 'unsupported';
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => root.render(<GalleryProjectOpenAction item={item} onOpen={vi.fn()} />));
  expect(container.querySelector('button')?.disabled).toBe(true);
  expect(getGalleryProjectSummary(item)).toBe(translate('gallery.preview.projectUnavailable'));
  act(() => root.unmount());
});

it.each([createVideoProjectItem(), createScenarioItem()])(
  'hides editor actions for a trashed $type',
  (item) => {
    item.lifecycle = { savedAt: 1, storageClass: 'library', updatedAt: 2, trashedAt: 2 };
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() => root.render(<GalleryProjectOpenAction item={item} onOpen={vi.fn()} />));
    expect(container.querySelector('button')).toBeNull();
    expect(getGalleryProjectSummary(item)).toBe(
      translate(
        item.type === 'video-project'
          ? 'gallery.preview.legacyMontage'
          : 'gallery.preview.restoreProjectFirst'
      )
    );
    act(() => root.unmount());
  }
);

it.each(['compact-grid', 'large-grid'] as const)(
  'prioritizes scenario name and date without editable hints in %s',
  (viewMode) => {
    const item = createScenarioItem();
    item.filename = 'A long scenario name without inventing file metadata';
    const container = document.createElement('div');
    const root = createRoot(container);
    act(() =>
      root.render(
        <GalleryProjectDetails
          item={item}
          viewMode={viewMode}
          onPreviewOpen={vi.fn()}
          onOpen={vi.fn()}
        />
      )
    );
    expect(container.textContent).toContain(item.filename);
    expect(container.textContent).toContain(formatDate(item.createdAt));
    expect(container.textContent).not.toContain(translate('gallery.preview.editableProject'));
    expect(container.querySelector('button[aria-label]')?.getAttribute('aria-label')).toBe(
      translate('gallery.preview.openInEditor')
    );
    act(() => root.unmount());
  }
);
