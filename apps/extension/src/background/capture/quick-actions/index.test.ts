import { beforeEach, expect, it, vi } from 'vitest';

const {
  processQuickActionMock,
  notifyDuplicateCaptureMock,
  notifyQuickActionErrorMock,
  assertQuickActionSupportedMock,
  loggerLogMock,
  loggerErrorMock,
  loggerWarnMock,
} = vi.hoisted(() => ({
  processQuickActionMock: vi.fn(),
  notifyDuplicateCaptureMock: vi.fn(),
  notifyQuickActionErrorMock: vi.fn(),
  assertQuickActionSupportedMock: vi.fn(),
  loggerLogMock: vi.fn(),
  loggerErrorMock: vi.fn(),
  loggerWarnMock: vi.fn(),
}));

vi.mock('@sniptale/platform/observability/logger', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/observability/logger')>()),
  createLogger: () => ({
    log: loggerLogMock,
    error: loggerErrorMock,
    warn: loggerWarnMock,
  }),
}));

vi.mock('./flow/process', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./flow/process')>()),
  processQuickAction: processQuickActionMock,
}));

vi.mock('./capability', () => ({
  assertQuickActionSupported: assertQuickActionSupportedMock,
}));
vi.mock('@sniptale/platform/browser/runtime', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/runtime')>()),
  runtimeInfo: { getURL: (path: string) => `chrome-extension://test/${path}` },
}));

vi.mock('./notifications', () => ({
  notifyDuplicateCapture: notifyDuplicateCaptureMock,
  notifyQuickActionError: notifyQuickActionErrorMock,
}));

import { handleQuickAction } from './index';
import { createViewerPortRegistration } from '../page-preparation/viewer-ports.test-support';
import { TabRuntimeCapability } from '@sniptale/runtime-contracts/tab-capabilities/types';
import { DEFAULT_SETTINGS } from '../../../composition/persistence/settings';
import type { QuickActionRuntimeContext } from './flow/shared';

function createArgs() {
  return {
    actionId: 'action-1',
    tabId: 12,
    tab: { id: 12, url: 'https://example.test' } as chrome.tabs.Tab,
    viewportState: new Map<
      number,
      { presetId: string; target: 'window' | 'window'; width: number; height: number } | null
    >(),
    screenshotModeState: new Map<number, boolean>(),
    captureGuardState: { isCapturing: false },
    pageAccessPort: {
      ensureActivePageAccessRuntime: vi.fn(),
      ensureNativeVisibleCaptureAuthority: vi.fn(),
    },
  };
}

function createDesktopRuntimeContext(): QuickActionRuntimeContext {
  const action = {
    bundledId: null,
    delay: null,
    exitAfterCapture: false,
    hotkey: null,
    icon: 'Monitor',
    id: 'desktop-action',
    imageFormat: 'png' as const,
    imageQuality: null,
    name: 'Desktop capture',
    origin: 'user' as const,
    screenshotMode: 'desktop' as const,
    status: true,
    viewportPresetId: null,
  };
  return {
    action,
    afterCapture: 'download_default',
    captureMode: 'desktop',
    delaySeconds: 0,
    imageFormat: 'png',
    imageQuality: 90,
    settings: DEFAULT_SETTINGS,
    viewportPresetId: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  processQuickActionMock.mockResolvedValue({ result: 'accepted' });
  assertQuickActionSupportedMock.mockImplementation(() => undefined);
  notifyDuplicateCaptureMock.mockImplementation(() => undefined);
  notifyQuickActionErrorMock.mockImplementation(() => undefined);
});

it('short-circuits duplicate captures', async () => {
  const args = createArgs();
  args.captureGuardState.isCapturing = true;

  await handleQuickAction(args);

  expect(processQuickActionMock).not.toHaveBeenCalled();
  expect(assertQuickActionSupportedMock).not.toHaveBeenCalled();
  expect(notifyDuplicateCaptureMock).toHaveBeenCalledWith(12);
  expect(args.captureGuardState.isCapturing).toBe(true);
});

it('keeps a Library quick action bound to the admitted viewer during preparation', async () => {
  const args = createArgs();
  args.tab.url = 'chrome-extension://test/apps/extension/src/gallery/index.html';
  const url =
    'chrome-extension://test/apps/extension/src/web-snapshot-viewer/index.html?snapshotId=one';
  const registration = createViewerPortRegistration({
    sender: { documentId: 'snapshot', frameId: 6, url },
  });
  const ports = new Map([[12, registration]]);
  await handleQuickAction({ ...args, webSnapshotViewerPorts: ports });
  ports.set(12, createViewerPortRegistration({}));
  expect(processQuickActionMock).toHaveBeenCalledWith(
    expect.objectContaining({
      pageCapability: TabRuntimeCapability.OwnedSnapshotViewer,
      webSnapshotViewerPorts: new Map([[12, registration]]),
    })
  );
});

it('rejects unsupported tabs before entering the capture flow', async () => {
  const args = createArgs();
  assertQuickActionSupportedMock.mockImplementation(() => {
    throw new Error('Blocked on this tab');
  });

  await expect(handleQuickAction(args)).resolves.toEqual({
    result: 'failed',
    error: 'Blocked on this tab',
  });

  expect(processQuickActionMock).not.toHaveBeenCalled();
  expect(args.captureGuardState.isCapturing).toBe(false);
});

it('normalizes non-error unsupported-tab failures', async () => {
  const args = createArgs();
  assertQuickActionSupportedMock.mockImplementation(() => {
    throw 'unsupported';
  });

  await expect(handleQuickAction(args)).resolves.toEqual({
    result: 'failed',
    error: 'unsupported',
  });
});

it('delegates to processQuickAction and resets the capture guard on success', async () => {
  const args = createArgs();

  await handleQuickAction(args);

  expect(processQuickActionMock).toHaveBeenCalledWith({
    actionId: 'action-1',
    tabId: 12,
    viewportState: args.viewportState,
    screenshotModeState: args.screenshotModeState,
    pageCapability: TabRuntimeCapability.Regular,
    pageAccessPort: args.pageAccessPort,
  });
  expect(args.captureGuardState.isCapturing).toBe(false);
});

it('returns blocked flow results while resetting the capture guard', async () => {
  const args = createArgs();
  processQuickActionMock.mockResolvedValue({ result: 'blocked' });

  await expect(handleQuickAction(args)).resolves.toEqual({ result: 'blocked' });

  expect(processQuickActionMock).toHaveBeenCalledWith(
    expect.objectContaining({ pageAccessPort: args.pageAccessPort })
  );
  expect(args.captureGuardState.isCapturing).toBe(false);
});

it('logs and notifies when processQuickAction throws', async () => {
  const args = createArgs();
  processQuickActionMock.mockRejectedValue(new Error('quick action failed'));

  await handleQuickAction(args);

  expect(loggerErrorMock).toHaveBeenCalledWith('Quick action failed', expect.any(Error));
  expect(notifyQuickActionErrorMock).toHaveBeenCalledWith(12, expect.any(Error));
  expect(args.captureGuardState.isCapturing).toBe(false);
});

it('returns desktop failures to the popup without trying a content-script toast', async () => {
  const args = createArgs();
  processQuickActionMock.mockRejectedValue(new Error('desktop capture failed'));

  await expect(
    handleQuickAction({
      ...args,
      runtimeContext: createDesktopRuntimeContext(),
    })
  ).resolves.toEqual({ error: 'desktop capture failed', result: 'failed' });

  expect(notifyQuickActionErrorMock).not.toHaveBeenCalled();
});

it('normalizes non-error quick-action flow failures', async () => {
  const args = createArgs();
  processQuickActionMock.mockRejectedValue('quick action failed');

  await expect(handleQuickAction(args)).resolves.toEqual({
    result: 'failed',
    error: 'quick action failed',
  });
  expect(args.captureGuardState.isCapturing).toBe(false);
});
