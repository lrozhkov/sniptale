// @vitest-environment jsdom

import { afterEach, expect, it, vi } from 'vitest';
import type { WebSnapshotManifest } from '@sniptale/runtime-contracts/web-snapshot';
import { createPagePackageManifestFixture } from '../../../features/web-snapshot/manifest.test-support';
import { PREPARATION_SURFACE_RESIZE } from '../../../workflows/page-preparation';
import { waitForViewerSurfaceCommit } from './controller';

function createManifest(): WebSnapshotManifest {
  return createPagePackageManifestFixture({
    source: { faviconUrl: null, title: 'Wide page', url: 'https://example.test' },
    viewport: { deviceScaleFactor: 2, height: 1440, width: 2560 },
  });
}

function setLayoutSize(element: HTMLElement, width: number, height: number): void {
  Object.defineProperties(element, {
    clientHeight: { configurable: true, value: height },
    clientWidth: { configurable: true, value: width },
  });
}

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('confirms the captured layout viewport even when display zoom transforms its rendered rect', async () => {
  const container = document.createElement('div');
  const iframe = document.createElement('iframe');
  container.style.height = '1440px';
  container.style.width = '2560px';
  container.style.transform = 'scale(0.4)';
  container.appendChild(iframe);
  document.body.appendChild(container);
  setLayoutSize(container, 2560, 1440);
  setLayoutSize(iframe, 2560, 1440);
  vi.spyOn(container, 'getBoundingClientRect').mockReturnValue({
    bottom: 576,
    height: 576,
    left: 0,
    right: 1024,
    toJSON: () => ({}),
    top: 0,
    width: 1024,
    x: 0,
    y: 0,
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect() {}
      observe() {}
    }
  );
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });

  await expect(
    waitForViewerSurfaceCommit({
      command: { type: PREPARATION_SURFACE_RESIZE, viewport: null },
      iframe,
      manifest: createManifest(),
    })
  ).resolves.toBeUndefined();
});

it('confirms the live responsive viewer after reset without accepting it as a requested preset', async () => {
  const container = document.createElement('div');
  container.dataset['viewerLayout'] = 'responsive';
  const iframe = document.createElement('iframe');
  container.style.height = '507px';
  container.style.width = '1280px';
  container.appendChild(iframe);
  document.body.appendChild(container);
  setLayoutSize(container, 1280, 507);
  setLayoutSize(iframe, 1280, 507);
  let resized = () => {};
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(check: () => void) {
        resized = check;
      }
      disconnect() {}
      observe() {}
    }
  );
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  const manifest = createManifest();
  setLayoutSize(iframe, 1280, 500);
  const completed = vi.fn();
  const next = waitForViewerSurfaceCommit({
    command: { type: PREPARATION_SURFACE_RESIZE, viewport: null },
    iframe,
    manifest,
  }).then(completed);
  await Promise.resolve();
  expect(completed).not.toHaveBeenCalled();
  setLayoutSize(iframe, 1280, 507);
  resized();
  await next;
  expect(completed).toHaveBeenCalledOnce();
  await expect(
    waitForViewerSurfaceCommit({
      command: {
        type: PREPARATION_SURFACE_RESIZE,
        viewport: { target: 'window', presetId: 'screen', width: 1280, height: 507 },
      },
      iframe,
      manifest,
    })
  ).rejects.toThrow('Browser-window presets are unavailable');
});
