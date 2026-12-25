// @vitest-environment jsdom
import {
  loadViewerCatalogFixture,
  prepareViewerTranslations,
} from '../../catalog-fixture.test-support';
vi.mock('../../../platform/i18n/catalog-transport', () => ({
  loadCatalogMessages: (locale: Parameters<typeof loadViewerCatalogFixture>[0]) =>
    loadViewerCatalogFixture(locale),
}));

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, beforeEach } from 'vitest';
import { ViewerPackageFileList } from './package-file-list';

it('keeps file identity before its trailing preview, open and download actions', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  act(() => {
    root.render(
      <ViewerPackageFileList
        files={[
          {
            kind: 'exported-image',
            mimeType: 'image/png',
            name: 'capture.png',
            path: 'exports/images/capture.png',
            size: 4096,
          },
        ]}
        locale="en"
        onDownloadPackageFile={vi.fn(async () => undefined)}
        onOpenPackageFile={vi.fn(async () => undefined)}
        onPreviewPackageFile={vi.fn()}
      />
    );
  });

  const row = container.querySelector('article > div');
  expect(row?.children[0]?.matches('svg')).toBe(true);
  expect(row?.children[1]?.textContent).toContain('capture.png');
  expect(row?.children[2]?.matches('button[aria-label^="Preview"]')).toBe(true);
  expect(row?.children[3]?.matches('button[aria-label^="Open in new tab"]')).toBe(true);
  expect(row?.children[4]?.matches('button[aria-label^="Download original"]')).toBe(true);

  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it('reports a failed separate open beside the file and keeps download usable', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  const onDownloadPackageFile = vi.fn(async () => undefined);
  await act(async () => {
    root.render(
      <ViewerPackageFileList
        files={[
          {
            kind: 'attachment',
            mimeType: 'application/pdf',
            name: 'report.pdf',
            path: 'attachments/report.pdf',
            size: 4096,
          },
        ]}
        locale="en"
        onDownloadPackageFile={onDownloadPackageFile}
        onOpenPackageFile={vi.fn(async () => {
          throw new Error('tab failed');
        })}
        onPreviewPackageFile={vi.fn()}
      />
    );
  });
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('button[aria-label="Open in new tab: report.pdf"]')
      ?.click()
  );
  expect(container.querySelector('[role="status"]')?.textContent).toContain(
    'Could not open the file'
  );
  await act(async () =>
    container
      .querySelector<HTMLButtonElement>('button[aria-label="Download original: report.pdf"]')
      ?.click()
  );
  expect(onDownloadPackageFile).toHaveBeenCalledOnce();
  expect(container.querySelector('[role="status"]')).toBeNull();
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it.each(['Open in new tab', 'Download original'])(
  'shows progress only for %s and preserves pending state while filtering',
  async (label) => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    const operation = Promise.withResolvers<void>();
    const run = vi.fn(() => operation.promise);
    const render = (names: string[]) =>
      root.render(
        <ViewerPackageFileList
          files={names.map((name) => ({
            name,
            path: 'attachments/' + name,
            kind: 'attachment',
            size: 2048,
            mimeType: 'application/pdf',
          }))}
          locale="en"
          onOpenPackageFile={run}
          onDownloadPackageFile={run}
          onPreviewPackageFile={vi.fn()}
        />
      );
    try {
      await act(async () => render(['one.pdf', 'two.pdf']));
      const button = container.querySelector<HTMLButtonElement>(
        `button[aria-label="${label}: one.pdf"]`
      );
      await act(async () => button?.click());
      expect(run).toHaveBeenCalledTimes(1);
      expect(container.querySelectorAll('.animate-spin')).toHaveLength(1);
      expect(button?.querySelector('.animate-spin')).toBeTruthy();
      expect(container.querySelectorAll('button:disabled')).toHaveLength(4);
      await act(async () => render(['two.pdf']));
      expect(container.querySelector('[role="status"]')?.textContent).toContain(
        label + ' · one.pdf'
      );
      expect(container.querySelectorAll('button:disabled')).toHaveLength(2);
      await act(async () => {
        operation.resolve();
        await operation.promise;
      });
      expect(container.querySelector('button:disabled,.animate-spin,[role="status"]')).toBeNull();
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  }
);
beforeEach(async () => {
  await prepareViewerTranslations();
});
