import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  WEB_SNAPSHOT_VIEWER_EXPORT_REQUEST,
  WEB_SNAPSHOT_VIEWER_EXPORT_RESPONSE,
  WEB_SNAPSHOT_VIEWER_PREPARATION_REQUEST,
  WEB_SNAPSHOT_VIEWER_PREPARATION_RESPONSE,
  WEB_SNAPSHOT_VIEWER_PORT,
} from '../../../workflows/page-preparation';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import { PREPARATION_SURFACE_RESIZE } from '../../../workflows/page-preparation';
import { connectViewerPreparationPort } from '.';

let portMessageListener: ((message: unknown) => void) | null = null;
let portDisconnectListener: (() => void) | null = null;
const postMessage = vi.fn();
const disconnect = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  portMessageListener = null;
  portDisconnectListener = null;
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    value: {
      runtime: {
        connect: vi.fn(() => ({
          disconnect,
          name: WEB_SNAPSHOT_VIEWER_PORT,
          onDisconnect: {
            addListener: (listener: () => void) => {
              portDisconnectListener = listener;
            },
            removeListener: vi.fn(),
          },
          onMessage: {
            addListener: (listener: (message: unknown) => void) => {
              portMessageListener = listener;
            },
            removeListener: vi.fn(),
          },
          postMessage,
        })),
      },
    },
  });
});

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'chrome');
});

it('routes viewer export port requests and posts correlated responses', () => {
  const onCommand = vi.fn();
  const onPopupExportRequest = vi.fn((_request, sendResponse) => {
    sendResponse({ success: true });
  });

  connectViewerPreparationPort(onCommand, onPopupExportRequest);
  portMessageListener?.({
    type: WEB_SNAPSHOT_VIEWER_EXPORT_REQUEST,
    requestId: 'port-req-1',
    viewerPortGeneration: 'viewer-generation-1',
    request: { exportRunId: 'export-run-1', type: MessageType.EXPORT_POPUP_CANCEL },
  });

  expect(onPopupExportRequest).toHaveBeenCalledWith(
    { exportRunId: 'export-run-1', type: MessageType.EXPORT_POPUP_CANCEL },
    expect.any(Function)
  );
  expect(postMessage).toHaveBeenCalledWith({
    type: WEB_SNAPSHOT_VIEWER_EXPORT_RESPONSE,
    requestId: 'port-req-1',
    viewerPortGeneration: 'viewer-generation-1',
    response: { success: true },
  });
  expect(onCommand).not.toHaveBeenCalled();
});

it('routes viewer preparation requests and posts command success', async () => {
  const onCommand = vi.fn();

  connectViewerPreparationPort(onCommand);
  portMessageListener?.({
    type: WEB_SNAPSHOT_VIEWER_PREPARATION_REQUEST,
    command: { type: MessageType.ENABLE_SCREENSHOT_MODE, viewport: null },
    requestId: 'prep-req-1',
    viewerPortGeneration: 'viewer-generation-1',
  });

  await vi.waitFor(() =>
    expect(onCommand).toHaveBeenCalledWith({
      type: MessageType.ENABLE_SCREENSHOT_MODE,
      viewport: null,
    })
  );
  await vi.waitFor(() =>
    expect(postMessage).toHaveBeenCalledWith({
      type: WEB_SNAPSHOT_VIEWER_PREPARATION_RESPONSE,
      requestId: 'prep-req-1',
      success: true,
      viewerPortGeneration: 'viewer-generation-1',
    })
  );
});

it.each(['unmount', 'disconnect'])('drops pending viewer responses after %s', async (event) => {
  let complete!: () => void;
  const pending = new Promise<void>((resolve) => {
    complete = resolve;
  });
  let respond!: () => void;
  const close = connectViewerPreparationPort(
    () => pending,
    (_request, sendResponse) => {
      respond = () => sendResponse({ success: true });
    }
  );
  portMessageListener?.({
    type: WEB_SNAPSHOT_VIEWER_PREPARATION_REQUEST,
    command: { type: MessageType.DISABLE_SCREENSHOT_MODE },
    requestId: 'preparation',
    viewerPortGeneration: 'old',
  });
  portMessageListener?.({
    type: WEB_SNAPSHOT_VIEWER_EXPORT_REQUEST,
    requestId: 'export',
    viewerPortGeneration: 'old',
    request: { exportRunId: 'export-run-1', type: MessageType.EXPORT_POPUP_CANCEL },
  });
  if (event === 'disconnect') portDisconnectListener?.();
  close();
  complete();
  respond();
  await pending;
  expect(postMessage).not.toHaveBeenCalled();
  expect(disconnect).toHaveBeenCalledTimes(event === 'disconnect' ? 0 : 1);
});

it('reports viewer preparation request handler failures', () => {
  const onCommand = vi.fn(() => {
    throw new Error('command failed');
  });

  connectViewerPreparationPort(onCommand);
  portMessageListener?.({
    type: WEB_SNAPSHOT_VIEWER_PREPARATION_REQUEST,
    command: { type: MessageType.DISABLE_SCREENSHOT_MODE },
    requestId: 'prep-req-2',
    viewerPortGeneration: 'viewer-generation-1',
  });

  expect(postMessage).toHaveBeenCalledWith({
    type: WEB_SNAPSHOT_VIEWER_PREPARATION_RESPONSE,
    error: 'command failed',
    requestId: 'prep-req-2',
    success: false,
    viewerPortGeneration: 'viewer-generation-1',
  });
});

it('refuses page presets before the viewer can confirm the responsive layout', async () => {
  const onCommand = vi.fn();
  const close = connectViewerPreparationPort(onCommand);
  const viewport = { target: 'page', presetId: 'hd', width: 1280, height: 720 };
  for (const type of [PREPARATION_SURFACE_RESIZE, MessageType.ENABLE_SCREENSHOT_MODE]) {
    const command = { type, viewport };
    portMessageListener?.(command);
    portMessageListener?.({
      type: WEB_SNAPSHOT_VIEWER_PREPARATION_REQUEST,
      command,
      requestId: 'page-preset',
      viewerPortGeneration: 'viewer-generation-1',
    });
  }
  await Promise.resolve();
  expect(onCommand).not.toHaveBeenCalled();
  expect(postMessage).not.toHaveBeenCalled();
  portMessageListener?.({ type: PREPARATION_SURFACE_RESIZE, viewport: null });
  expect(onCommand).toHaveBeenCalledExactlyOnceWith({
    type: PREPARATION_SURFACE_RESIZE,
    viewport: null,
  });
  close();
});

it('ignores malformed viewer preparation port payloads', () => {
  const onCommand = vi.fn();
  const onPopupExportRequest = vi.fn();

  connectViewerPreparationPort(onCommand, onPopupExportRequest);
  portMessageListener?.({
    type: PREPARATION_SURFACE_RESIZE,
    viewport: { height: 720, width: '1280' },
  });
  portMessageListener?.({
    request: { type: 'RETIRED_EXPORT_MESSAGE' },
    requestId: 'port-req-1',
    type: WEB_SNAPSHOT_VIEWER_EXPORT_REQUEST,
    viewerPortGeneration: 'viewer-generation-1',
  });

  expect(onCommand).not.toHaveBeenCalled();
  expect(onPopupExportRequest).not.toHaveBeenCalled();
});
