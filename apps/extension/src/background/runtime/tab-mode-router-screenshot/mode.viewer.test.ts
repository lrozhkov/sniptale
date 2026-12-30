import { beforeEach, expect, it, vi } from 'vitest';
import { createAckingViewerPortRegistration } from '../../capture/page-preparation/viewer-ports.test-support';

const mocks = vi.hoisted(() => ({ browserTabsGet: vi.fn(), isLibraryToolSender: vi.fn() }));

vi.mock('@sniptale/platform/browser/runtime', () => ({
  runtimeInfo: { getURL: (path: string) => `chrome-extension://test/${path}` },
}));
vi.mock('@sniptale/platform/browser/tabs', () => ({
  browserTabs: { get: mocks.browserTabsGet },
}));
vi.mock('../../../platform/navigation/extension-pages/library-frame', () => ({
  isLibraryToolSender: mocks.isLibraryToolSender,
}));
vi.mock('@sniptale/platform/observability/logger', () => ({
  createLogger: () => ({ debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() }),
}));
import { resetScreenshotSurfaceSessionsForTests } from '../../capture-surface/screenshot-session';
import { disableScreenshotMode, enableScreenshotMode } from './mode';

beforeEach(() => {
  vi.clearAllMocks();
  resetScreenshotSurfaceSessionsForTests();
  vi.stubGlobal('crypto', { randomUUID: vi.fn(() => 'viewer-session') });
  mocks.browserTabsGet.mockResolvedValue({
    id: 5,
    url: 'chrome-extension://test/apps/extension/src/web-snapshot-viewer/index.html?snapshotId=s1',
  });
});

it('opens the viewer preparation surface at its current size', async () => {
  const screenshotModeState = new Map<number, boolean>();
  const viewportOwnerState = new Map<number, 'capture-surface' | 'viewer'>();
  const viewportState = new Map<
    number,
    { presetId: string; target: 'window' | 'window'; width: number; height: number } | null
  >();
  const registration = createAckingViewerPortRegistration();
  const ports = new Map([[5, registration]]);

  await enableScreenshotMode(5, screenshotModeState, viewportState, viewportOwnerState, ports);
  expect(viewportOwnerState.has(5)).toBe(false);
  expect(registration.port.postMessage).toHaveBeenNthCalledWith(
    1,
    expect.objectContaining({
      command: {
        type: 'ENABLE_SCREENSHOT_MODE',
        surfaceCapabilityToken: expect.any(String),
        viewport: null,
      },
    })
  );

  await disableScreenshotMode(5, screenshotModeState, viewportState, viewportOwnerState, ports);
  expect(registration.port.postMessage).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({ command: { type: 'DISABLE_SCREENSHOT_MODE' } })
  );
  expect(viewportState.has(5)).toBe(false);
  expect(viewportOwnerState.has(5)).toBe(false);
  expect(screenshotModeState.has(5)).toBe(false);
});

it('prepares only the active document of a Library viewer', async () => {
  const screenshotModeState = new Map<number, boolean>();
  const viewportState = new Map();
  const viewportOwnerState = new Map();
  const viewer = createAckingViewerPortRegistration('library-document');
  viewer.port.sender = {
    frameId: 7,
    documentId: 'library-document',
    url: 'chrome-extension://test/apps/extension/src/web-snapshot-viewer/index.html?snapshotId=one',
  };
  const ports = new Map([[5, viewer]]);
  mocks.browserTabsGet.mockResolvedValue({
    id: 5,
    url: 'chrome-extension://test/apps/extension/src/gallery/index.html',
  });
  mocks.isLibraryToolSender.mockResolvedValue(true);
  await enableScreenshotMode(5, screenshotModeState, viewportState, viewportOwnerState, ports);
  expect(mocks.isLibraryToolSender).toHaveBeenCalledWith(viewer.port.sender, 'archive');
  expect(screenshotModeState.get(5)).toBe(true);
  mocks.isLibraryToolSender.mockResolvedValue(false);
  await expect(
    disableScreenshotMode(5, screenshotModeState, viewportState, viewportOwnerState, ports)
  ).rejects.toThrow('Library viewer has closed');
  expect(viewer.port.postMessage).toHaveBeenCalledOnce();
});

it('does not send a queued enable or its rollback to a replacement Library viewer', async () => {
  const old = createAckingViewerPortRegistration('old');
  const replacement = createAckingViewerPortRegistration('new');
  for (const viewer of [old, replacement]) {
    viewer.port.sender = {
      frameId: 7,
      documentId: viewer.generation,
      url: 'chrome-extension://test/apps/extension/src/web-snapshot-viewer/index.html?snapshotId=one',
    };
  }
  const ports = new Map([[5, old]]);
  mocks.browserTabsGet.mockResolvedValue({
    id: 5,
    url: 'chrome-extension://test/apps/extension/src/gallery/index.html',
  });
  mocks.isLibraryToolSender.mockImplementation(
    async (sender) => sender === ports.get(5)?.port.sender
  );
  const pending = enableScreenshotMode(5, new Map(), new Map(), new Map(), ports);
  ports.set(5, replacement);
  await expect(pending).rejects.toThrow();
  expect(old.port.postMessage).not.toHaveBeenCalled();
  expect(replacement.port.postMessage).not.toHaveBeenCalled();
});

it('does not emit a legacy default warning in the snapshot viewer', async () => {
  const screenshotModeState = new Map<number, boolean>();
  const viewportOwnerState = new Map<number, 'capture-surface' | 'viewer'>();
  const viewportState = new Map();
  const registration = createAckingViewerPortRegistration();

  await enableScreenshotMode(
    5,
    screenshotModeState,
    viewportState,
    viewportOwnerState,
    new Map([[5, registration]])
  );

  expect(registration.port.postMessage).toHaveBeenCalledWith(
    expect.objectContaining({
      command: expect.objectContaining({
        viewport: null,
      }),
    })
  );
  expect(viewportState.get(5)).toBeNull();
  expect(viewportOwnerState.has(5)).toBe(false);
});
