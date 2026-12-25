// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMediaItem } from '../actions/test-support';
import { translate } from '../../../platform/i18n';
import { GalleryGridCardDate, GalleryCardExpiration } from './grid-card-date';

vi.mock('../ui', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ui')>()),
  MediaThumb: () => <div data-ui="test.thumb" />,
  formatDate: (timestamp: number) => `date:${timestamp}`,
}));

import { GalleryGridCanvas } from './grid-cards';
import { createGridMetricsFixture } from '../test-support/items';

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  vi.unstubAllGlobals();
});

it('labels a non-expiring draft creation date and leaves a saved card without an expiry icon', () => {
  const draft = createMediaItem({
    createdAt: 12,
    lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 12 },
  });
  act(() =>
    root?.render(
      <>
        <GalleryGridCardDate items={[draft]} />
        <GalleryCardExpiration items={[draft]} />
      </>
    )
  );
  const date = container?.querySelector('span[title]');
  expect(date?.textContent).toBe('date:12');
  expect(date?.getAttribute('title')).toContain('date:12');
  expect(
    container?.querySelector('[data-ui="gallery.card.expiration"]')?.getAttribute('title')
  ).toBe(translate('gallery.app.draftNoExpiration'));
  expect(container?.querySelector('svg')?.classList.toString()).toContain('lucide-hourglass');

  const saved = createMediaItem({
    createdAt: 13,
    lifecycle: { savedAt: 13, storageClass: 'library', updatedAt: 13 },
  });
  act(() => root?.render(<GalleryGridCardDate items={[saved]} />));
  expect(container?.textContent).toContain('date:13');
  expect(container?.querySelector('svg')).toBeNull();
});

it.each(['compact-grid', 'large-grid'] as const)(
  'keeps the creation date on deleted material cards in %s',
  (viewMode) => {
    const item = createMediaItem({
      createdAt: 1,
      lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 2, trashedAt: 3 },
    });

    act(() => {
      root?.render(
        <GalleryGridCanvas
          filteredItems={[item]}
          gridMetrics={createGridMetricsFixture({
            items: [item],
            columnCount: 1,
            gridWidth: 400,
            viewMode,
          })}
          gridWidth={400}
          onPreviewOpen={vi.fn()}
          onToggleSelection={vi.fn()}
          selectedIds={new Set()}
          trashMode
          viewMode={viewMode}
          visibleItems={[item]}
        />
      );
    });

    const metadata = container?.querySelector<HTMLElement>(
      `[data-ui="gallery.${viewMode === 'compact-grid' ? 'compact' : 'large'}.metadata"]`
    );
    expect(metadata?.textContent).toContain('date:1');
    expect(metadata?.textContent).not.toContain('date:3');
    expect(metadata?.querySelector('svg.lucide-hourglass')).toBeNull();
    expect(metadata?.className).toContain(
      viewMode === 'compact-grid'
        ? 'text-[var(--sniptale-color-text-muted)]'
        : 'text-[var(--sniptale-color-text-secondary)]'
    );
  }
);

it.each(['compact-grid', 'large-grid'] as const)(
  'keeps the creation date on deleted recording groups in %s',
  (viewMode) => {
    const item = createMediaItem({
      createdAt: 1,
      kind: 'recording',
      lifecycle: { savedAt: 1, storageClass: 'library', updatedAt: 2, trashedAt: 3 },
      recordingGroupView: {
        groupId: 'deleted-recording',
        memberCount: 2,
        order: 0,
        projectId: null,
        role: 'display',
        sourceLabel: 'Screen',
      },
    });

    act(() => {
      root?.render(
        <GalleryGridCanvas
          filteredItems={[item]}
          gridMetrics={createGridMetricsFixture({
            items: [item],
            columnCount: 1,
            gridWidth: 400,
            viewMode,
          })}
          gridWidth={400}
          onPreviewOpen={vi.fn()}
          onToggleSelection={vi.fn()}
          selectedIds={new Set()}
          trashMode
          viewMode={viewMode}
          visibleItems={[item]}
        />
      );
    });

    const metadata = container?.querySelector<HTMLElement>(
      `[data-ui="gallery.${viewMode === 'compact-grid' ? 'compact' : 'large'}.group-metadata"]`
    );
    expect(metadata?.textContent).toContain('date:1');
    expect(metadata?.textContent).not.toContain('date:3');
    expect(metadata?.querySelector('svg.lucide-hourglass')).toBeNull();
    expect(metadata?.className).toContain(
      viewMode === 'compact-grid'
        ? 'text-[var(--sniptale-color-text-muted)]'
        : 'text-[var(--sniptale-color-text-secondary)]'
    );
  }
);

it('keeps creation as the main date when a temporary item has an expiry', () => {
  const item = {
    ...createMediaItem({
      createdAt: 12,
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 12 },
    }),
    expiresAt: 99,
  };
  act(() => root?.render(<GalleryGridCardDate items={[item]} />));
  expect(container?.textContent).toBe('date:12');
});

it('keeps the earliest known group expiry in the badge and below the list creation date', () => {
  const items = [99, 88].map((expiresAt) => ({
    ...createMediaItem({
      createdAt: 12,
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 12 },
    }),
    expiresAt,
  }));
  act(() =>
    root?.render(
      <>
        <GalleryGridCardDate items={items} presentation="list" />
        <GalleryCardExpiration items={items} />
      </>
    )
  );
  expect(container?.textContent).toContain('date:12');
  expect(container?.textContent).toContain(`${translate('gallery.app.draftExpires')} date:88`);
  expect(
    container?.querySelector('[data-ui="gallery.card.expiration"]')?.getAttribute('title')
  ).toBe(`${translate('gallery.app.draftExpires')} date:88`);
  expect(container?.textContent).not.toContain('date:99');
});

it('does not invent a zero timestamp for an unknown expiry', () => {
  const item = {
    ...createMediaItem({
      createdAt: 12,
      lifecycle: { savedAt: null, storageClass: 'temporary', updatedAt: 12 },
    }),
    expiresAt: null,
  };
  act(() => root?.render(<GalleryGridCardDate items={[item]} presentation="list" />));
  expect(container?.textContent).toContain('date:12');
  expect(container?.textContent).toContain(translate('gallery.app.draftNoExpiration'));
  expect(container?.textContent).not.toContain('date:0');
});
