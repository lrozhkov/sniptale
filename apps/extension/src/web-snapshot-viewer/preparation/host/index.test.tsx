// @vitest-environment jsdom

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { WebSnapshotManifest } from '@sniptale/runtime-contracts/web-snapshot';
import { createPagePackageManifestFixture } from '../../../features/web-snapshot/manifest.test-support';
import { CONTENT_ROOT_ID } from '@sniptale/ui/branding';
import * as hostRoot from './root';
import { SnapshotPreparationHost } from '.';

const mocks = vi.hoisted(() => ({
  initializeTheme: vi.fn(),
  disposeTheme: vi.fn(),
  ViewerPreparationRuntime: vi.fn(
    (props: { iframe: HTMLIFrameElement | null; manifest: WebSnapshotManifest }) => (
      <div
        data-testid="viewer-preparation-runtime"
        data-has-iframe={props.iframe ? 'true' : 'false'}
      />
    )
  ),
}));

vi.mock('../../../ui/theme', () => ({ initializeAppTheme: mocks.initializeTheme }));
vi.mock('../../../content/public/preparation-surface', () => ({
  createPreparationSurfaceStyles: () => '',
}));

vi.mock('../runtime', () => ({
  ViewerPreparationRuntime: mocks.ViewerPreparationRuntime,
}));

let container: HTMLDivElement | null = null;
let iframe: HTMLIFrameElement | null = null;
let root: Root | null = null;

function createManifest(): WebSnapshotManifest {
  return createPagePackageManifestFixture({
    source: {
      faviconUrl: null,
      title: 'Saved Snapshot',
      url: 'https://saved.example/path',
    },
  });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.clearAllMocks();
  container = document.createElement('div');
  vi.spyOn(hostRoot, 'createViewerPreparationRoot');
  vi.spyOn(hostRoot, 'disposeViewerPreparationRoot');
  iframe = document.createElement('iframe');
  document.body.append(container, iframe);
  root = createRoot(container);
  mocks.initializeTheme.mockReturnValue(mocks.disposeTheme);
});

afterEach(() => {
  act(() => root?.unmount());
  iframe?.remove();
  vi.restoreAllMocks();
  container?.remove();
  root = null;
  iframe = null;
  container = null;
  vi.unstubAllGlobals();
});

it('mounts the viewer preparation runtime inside the content-owned portal root', () => {
  const manifest = createManifest();
  act(() => {
    root?.render(<SnapshotPreparationHost iframe={iframe} manifest={manifest} />);
  });

  expect(hostRoot.createViewerPreparationRoot).toHaveBeenCalledTimes(1);
  const portalContainer = document.getElementById(CONTENT_ROOT_ID)?.shadowRoot;
  expect(mocks.ViewerPreparationRuntime).toHaveBeenCalledWith(
    expect.objectContaining({ iframe, manifest }),
    undefined
  );
  expect(portalContainer?.querySelector('[data-testid="viewer-preparation-runtime"]')).toBeTruthy();
});

it('disposes the viewer-owned content root on unmount', () => {
  act(() => {
    root?.render(<SnapshotPreparationHost iframe={iframe} manifest={createManifest()} />);
  });
  const createdRoot = vi.mocked(hostRoot.createViewerPreparationRoot).mock.results[0]?.value;

  act(() => root?.unmount());

  expect(hostRoot.disposeViewerPreparationRoot).toHaveBeenCalledWith(createdRoot);
  expect(document.getElementById(CONTENT_ROOT_ID)).toBeNull();
  expect(mocks.disposeTheme).toHaveBeenCalledOnce();
});

it('owns the theme subscription only while its own snapshot host is mounted', () => {
  const owner = hostRoot.createViewerPreparationRoot();
  try {
    expect(owner.ownsHost).toBe(true);
    expect(mocks.initializeTheme).toHaveBeenCalledExactlyOnceWith('system', owner.host, {
      applyColorSchemeInline: false,
    });
    const borrowed = hostRoot.createViewerPreparationRoot();
    expect(borrowed.host).toBe(owner.host);
    expect(borrowed.appContainer).toBe(owner.appContainer);
    expect(borrowed.ownsHost).toBe(false);
    expect(mocks.initializeTheme).toHaveBeenCalledOnce();
    hostRoot.disposeViewerPreparationRoot(borrowed);
    expect(owner.host.isConnected).toBe(true);
    expect(mocks.disposeTheme).not.toHaveBeenCalled();
  } finally {
    hostRoot.disposeViewerPreparationRoot(owner);
  }
  expect(owner.host.isConnected).toBe(false);
  expect(mocks.disposeTheme).toHaveBeenCalledOnce();
});
