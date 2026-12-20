// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createMediaItem,
  createScenarioItem,
  createVideoProjectItem,
} from '../actions/test-support';
import type { MediaAssetProjectUsage } from '../../../composition/persistence/media-library/usage';
import { PreviewProjectUsage } from './sidebar-sections';

const mocks = vi.hoisted(() => ({
  usage: vi.fn(),
  summaries: vi.fn(),
  subscribe: vi.fn(),
  video: vi.fn(),
  scenario: vi.fn(),
  gallery: vi.fn(),
}));
vi.mock('../../../composition/persistence/review-workspaces/summaries', () => ({
  listVideoWorkspaceSummaries: mocks.summaries,
}));
vi.mock('../../../composition/persistence/media-library/usage', () => ({
  listPreviewMediaAssetProjectUsage: mocks.usage,
  subscribeToPreviewProjectUsageInvalidation: mocks.subscribe,
}));
vi.mock('../../../platform/navigation/extension-pages', () => ({
  openVideoEditorPage: mocks.video,
  openScenarioEditorPage: mocks.scenario,
  openGalleryPage: mocks.gallery,
}));
vi.mock('../../../platform/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/i18n')>()),
  translate: (key: string) => key,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  mocks.summaries.mockImplementation(async (ids: string[]) =>
    ids.map((aggregateId) => ({ aggregateId, lifecycle: {}, unavailableReason: null }))
  );
  mocks.subscribe.mockReturnValue(() => undefined);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function openUsage() {
  const details = container.querySelector('details');
  if (!details) return;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
}

function pendingUsage() {
  let resolve!: (usage: MediaAssetProjectUsage[]) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<MediaAssetProjectUsage[]>((accept, fail) => {
    resolve = accept;
    reject = fail;
  });
  return { promise, resolve, reject };
}

it('shows loading until resolved and exposes all linked project navigation routes', async () => {
  const open = vi.fn();
  const pending = pendingUsage();
  mocks.usage.mockReturnValue(pending.promise);
  await act(async () =>
    root.render(
      <PreviewProjectUsage
        onReview={open}
        item={createMediaItem({ id: 'display-id', entityId: 'media-id' })}
      />
    )
  );
  await openUsage();
  expect(mocks.usage).toHaveBeenCalledExactlyOnceWith('media-id');
  expect(container.textContent).toContain('gallery.preview.projectsLoading');
  expect(container.querySelectorAll('button')).toHaveLength(0);
  await act(async () =>
    pending.resolve([
      { id: 'video-1', name: 'Video project', kind: 'video', primary: true },
      { id: 'scenario-1', name: 'Scenario project', kind: 'scenario', primary: false },
      { id: 'review-1', name: 'Review workspace', kind: 'review', primary: false },
    ])
  );
  expect(container.textContent).not.toContain('gallery.preview.projectsLoading');
  expect(container.querySelector('details')?.getAttribute('aria-label')).toBe(
    'gallery.preview.usedInProjects'
  );
  const buttons = [...container.querySelectorAll('button')];
  expect(buttons.map((button) => button.textContent)).toEqual([
    'Scenario project',
    'Review workspace',
    '',
  ]);
  await act(async () => buttons.forEach((button) => button.click()));
  expect(mocks.video).toHaveBeenCalledExactlyOnceWith({ kind: 'workspace', id: 'review-1' });
  expect(open).toHaveBeenCalledExactlyOnceWith('review-1');
  expect(container.textContent).toContain('gallery.preview.legacyMontage');
  expect(mocks.scenario).toHaveBeenCalledExactlyOnceWith('scenario-1');
  expect(mocks.gallery).not.toHaveBeenCalled();
});

it('separates retained history from editable project links and original removal', async () => {
  const open = vi.fn();
  const retained = { id: 'undo', name: 'First', kind: 'review', historyOnly: true };
  mocks.usage.mockResolvedValueOnce([retained, { id: 'active', name: 'Second', kind: 'review' }]);
  mocks.summaries.mockResolvedValueOnce(
    ['undo', 'active'].map((aggregateId) => ({
      aggregateId,
      lifecycle: {},
      unavailableReason: null,
      placements: aggregateId === 'active' ? [{ mediaId: 'B', clips: 1, sounds: 1 }] : [],
    }))
  );
  await act(async () =>
    root.render(<PreviewProjectUsage item={createMediaItem({ entityId: 'B' })} onReview={open} />)
  );
  await openUsage();
  expect(container.textContent).toContain('gallery.preview.reviewRetained');
  const links = container.querySelectorAll<HTMLButtonElement>(
    '[data-ui="gallery.videoReview.related"]'
  );
  expect(links).toHaveLength(1);
  expect(links[0]?.textContent).toContain('gallery.preview.reviewSounds');
  await act(async () => links[0]!.click());
  expect(open).toHaveBeenCalledExactlyOnceWith('active');
  mocks.usage.mockResolvedValue([retained]);
  await act(async () =>
    root.render(
      <PreviewProjectUsage
        item={createMediaItem({ entityId: 'A' })}
        onReview={open}
        onRemoveFromOriginals={vi.fn()}
      />
    )
  );
  await openUsage();
  expect(container.textContent).toContain('gallery.preview.reviewRetained');
  expect(container.querySelectorAll('button')).toHaveLength(0);
});

it('shows linked project names without navigation in Trash', async () => {
  mocks.usage.mockResolvedValue([
    { id: 'video-1', name: 'Video project', kind: 'video', primary: true },
  ]);
  await act(async () => root.render(<PreviewProjectUsage item={createMediaItem()} trashMode />));
  await openUsage();
  expect(container.textContent).toContain('Video project');
  expect(container.querySelector('button')).toBeNull();
  expect(mocks.video).not.toHaveBeenCalled();
});

it('shows empty usage and uses the item id when entity identity is absent', async () => {
  mocks.usage.mockResolvedValue([]);
  const item = createMediaItem({ id: 'media-fallback' });
  delete item.entityId;
  await act(async () => root.render(<PreviewProjectUsage item={item} />));
  await openUsage();
  expect(mocks.usage).toHaveBeenCalledExactlyOnceWith('media-fallback');
  expect(container.textContent).toContain('gallery.preview.projectsEmpty');
  expect(container.querySelectorAll('button')).toHaveLength(0);
});

it('shows lookup failure without offering stale project navigation', async () => {
  mocks.usage.mockRejectedValue(new Error('Database unavailable'));
  await act(async () => root.render(<PreviewProjectUsage item={createMediaItem()} />));
  await openUsage();
  expect(container.textContent).toContain('gallery.preview.projectsUnavailable');
  expect(container.textContent).not.toContain('gallery.preview.projectsLoading');
  expect(container.textContent).not.toContain('gallery.preview.projectsEmpty');
  expect(container.querySelectorAll('button')).toHaveLength(0);
});

it.each([createScenarioItem(), createVideoProjectItem()])(
  'omits usage lookup for non-media item $kind',
  async (item) => {
    await act(async () => root.render(<PreviewProjectUsage item={item} />));
    await openUsage();
    expect(container.textContent).toBe('');
    expect(mocks.usage).not.toHaveBeenCalled();
  }
);

it.each(['resolve', 'reject'] as const)(
  'ignores a stale lookup %s after switching media',
  async (outcome) => {
    const pending = pendingUsage();
    mocks.usage.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([]);
    await act(async () =>
      root.render(<PreviewProjectUsage item={createMediaItem({ entityId: 'old' })} />)
    );
    await openUsage();
    await act(async () =>
      root.render(<PreviewProjectUsage item={createMediaItem({ entityId: 'current' })} />)
    );
    await openUsage();
    await act(async () => {
      if (outcome === 'resolve')
        pending.resolve([{ id: 'stale', name: 'Stale project', kind: 'video', primary: false }]);
      else pending.reject(new Error('Stale failure'));
    });
    expect(container.textContent).toContain('gallery.preview.projectsEmpty');
    expect(container.textContent).not.toContain('Stale project');
    expect(container.textContent).not.toContain('gallery.preview.projectsUnavailable');
  }
);

it('reloads on project invalidation and ignores the old result', async () => {
  const pending = pendingUsage();
  mocks.usage.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([]);
  await act(async () => root.render(<PreviewProjectUsage item={createMediaItem()} />));
  await openUsage();
  const invalidate = mocks.subscribe.mock.calls[0]?.[0];
  expect(invalidate).toBeTypeOf('function');
  await act(async () => invalidate());
  await act(async () =>
    pending.resolve([{ id: 'stale', name: 'Stale project', kind: 'video', primary: false }])
  );
  expect(mocks.usage).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain('gallery.preview.projectsEmpty');
  expect(container.textContent).not.toContain('Stale project');
});

it('retries an unavailable usage lookup after a library change', async () => {
  mocks.usage
    .mockRejectedValueOnce(new Error('unavailable'))
    .mockResolvedValueOnce([{ id: 'video', name: 'Video', kind: 'video', primary: false }]);
  await act(async () => root.render(<PreviewProjectUsage item={createMediaItem()} />));
  await openUsage();
  expect(container.textContent).toContain('gallery.preview.projectsUnavailable');
  const invalidate = mocks.subscribe.mock.calls[0]?.[0];
  await act(async () => invalidate());
  expect(container.textContent).toContain('Video');
  expect(container.textContent).not.toContain('gallery.preview.projectsUnavailable');
});

it('ends loading for a stuck lookup instead of spinning indefinitely', async () => {
  vi.useFakeTimers();
  try {
    mocks.usage.mockReturnValue(new Promise(() => undefined));
    await act(async () => root.render(<PreviewProjectUsage item={createMediaItem()} />));
    await openUsage();
    await act(async () => vi.advanceTimersByTimeAsync(8_000));
    expect(container.textContent).not.toContain('gallery.preview.projectsLoading');
    expect(container.textContent).toContain('gallery.preview.projectsUnavailable');
  } finally {
    vi.useRealTimers();
  }
});

it('coalesces a burst of invalidations while a request is pending', async () => {
  const pending = pendingUsage();
  mocks.usage.mockReturnValueOnce(pending.promise).mockResolvedValueOnce([]);
  await act(async () => root.render(<PreviewProjectUsage item={createMediaItem()} />));
  await openUsage();
  const invalidate = mocks.subscribe.mock.calls[0]?.[0];
  await act(async () => {
    for (let i = 0; i < 100; i++) invalidate();
  });
  expect(mocks.usage).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve([]));
  expect(mocks.usage).toHaveBeenCalledTimes(2);
  expect(container.textContent).toContain('gallery.preview.projectsEmpty');
});

it('refreshes the primary quick-edit name after metadata invalidation while retaining its identity', async () => {
  const open = vi.fn();
  mocks.usage
    .mockResolvedValueOnce([{ id: 'source', name: 'Original edit', kind: 'review', primary: true }])
    .mockResolvedValueOnce([{ id: 'source', name: 'Renamed edit', kind: 'review', primary: true }]);
  await act(async () =>
    root.render(
      <PreviewProjectUsage
        onReview={open}
        item={createMediaItem({ id: 'source', entityId: 'source' })}
      />
    )
  );
  await openUsage();
  expect(container.textContent).toContain('Original edit');
  await act(async () => mocks.subscribe.mock.calls[0]?.[0]());
  expect(container.textContent).not.toContain('Original edit');
  expect(container.textContent).toContain('Renamed edit');
  await act(async () => container.querySelector('button')?.click());
  expect(open).toHaveBeenCalledExactlyOnceWith('source');
});

it('defers project lookup until its disclosure opens', async () => {
  mocks.usage.mockResolvedValue([]);
  await act(async () =>
    root.render(<PreviewProjectUsage item={createMediaItem({ entityId: 'lazy-source' })} />)
  );
  expect(mocks.usage).not.toHaveBeenCalled();
  const details = container.querySelector('details')!;
  await act(async () => {
    details.open = true;
    details.dispatchEvent(new Event('toggle'));
  });
  expect(mocks.usage).toHaveBeenCalledExactlyOnceWith('lazy-source');
});

it('ignores a pending result after closing and loads fresh links on reopening', async () => {
  const pending = pendingUsage();
  mocks.usage
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce([{ id: 'fresh', name: 'Fresh project', kind: 'video', primary: false }]);
  await act(async () => root.render(<PreviewProjectUsage item={createMediaItem()} />));
  await openUsage();
  const details = container.querySelector('details')!;
  await act(async () => {
    details.open = false;
    details.dispatchEvent(new Event('toggle'));
  });
  await act(async () =>
    pending.resolve([{ id: 'stale', name: 'Stale project', kind: 'video', primary: false }])
  );
  expect(container.textContent).not.toContain('Stale project');
  await openUsage();
  expect(container.textContent).toContain('Fresh project');
  expect(mocks.usage).toHaveBeenCalledTimes(2);
});

it('offers removing an original only while the displayed source is independently saved and used', async () => {
  const item = createMediaItem();
  const remove = vi.fn(async () => undefined);
  mocks.usage.mockResolvedValue([{ id: 'edit', name: 'Saved edit', kind: 'image', primary: true }]);
  await act(async () =>
    root.render(<PreviewProjectUsage item={item} onRemoveFromOriginals={remove} />)
  );
  await openUsage();
  const removeButton = () =>
    container.querySelector<HTMLButtonElement>(
      '[aria-label="gallery.preview.removeFromOriginals"]'
    );
  expect(removeButton()).not.toBeNull();
  await act(async () => removeButton()?.click());
  expect(remove).toHaveBeenCalledOnce();

  await act(async () =>
    root.render(
      <PreviewProjectUsage
        item={{ ...item, savedIndependently: false }}
        onRemoveFromOriginals={remove}
      />
    )
  );
  expect(removeButton()).toBeNull();
  expect(container.textContent).toContain('Saved edit');
});

it('retains the usage name but hides both actions until an auxiliary Review is restored', async () => {
  const aggregateId = 'uses-this-material';
  mocks.usage.mockResolvedValue([
    { id: aggregateId, kind: 'review', name: 'Linked', primary: false },
  ]);
  mocks.summaries
    .mockResolvedValueOnce([{ aggregateId, lifecycle: { trashedAt: 2 }, unavailableReason: null }])
    .mockResolvedValueOnce([{ aggregateId, lifecycle: {}, unavailableReason: 'missing-source' }]);
  await act(async () =>
    root.render(
      <PreviewProjectUsage item={createMediaItem({ entityId: 'active' })} onReview={vi.fn()} />
    )
  );
  await openUsage();
  expect(container.textContent).toContain('Linked');
  expect(container.querySelectorAll('button')).toHaveLength(0);
  expect(mocks.summaries).toHaveBeenCalledWith([aggregateId]);
  const invalidate = mocks.subscribe.mock.calls[0]![0];
  await act(async () => invalidate());
  expect(container.querySelectorAll('button')).toHaveLength(0);
  await act(async () => invalidate());
  expect(container.querySelectorAll('button')).toHaveLength(2);
});
