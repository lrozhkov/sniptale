import { beforeEach, expect, it, vi } from 'vitest';

const {
  authorizeIPCMessageMock,
  authorizeProjectExportRuntimeMessageMock,
  handleGetProjectExportCapabilitiesMock,
  handleStartProjectExportMock,
  isOffscreenOnlyVideoRuntimeMessageMock,
  routeVideoRuntimeMessageMock,
} = vi.hoisted(() => ({
  authorizeIPCMessageMock: vi.fn(),
  authorizeProjectExportRuntimeMessageMock: vi.fn(),
  handleGetProjectExportCapabilitiesMock: vi.fn(),
  handleStartProjectExportMock: vi.fn(),
  isOffscreenOnlyVideoRuntimeMessageMock: vi.fn(),
  routeVideoRuntimeMessageMock: vi.fn(),
}));

vi.mock('../authorization/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../authorization/index')>()),
  authorizeIPCMessage: authorizeIPCMessageMock,
  authorizeProjectExportRuntimeMessage: authorizeProjectExportRuntimeMessageMock,
}));

vi.mock('../../../media/video/runtime/router', () => ({
  routeVideoRuntimeMessage: routeVideoRuntimeMessageMock,
}));
vi.mock('../../../media/video/runtime/handlers/export/project-export', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../media/video/runtime/handlers/export/project-export')
  >()),
  handleGetProjectExportCapabilities: handleGetProjectExportCapabilitiesMock,
  handleStartProjectExport: handleStartProjectExportMock,
}));
vi.mock('../../../media/video/runtime/sender-policy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../media/video/runtime/sender-policy')>()),
  isOffscreenOnlyVideoRuntimeMessage: isOffscreenOnlyVideoRuntimeMessageMock,
}));
import {
  VideoExportFormat,
  VideoExportQualityPreset,
  type VideoProjectExportSettings,
} from '../../../../features/video/project/types';
import { VideoMessageType } from '@sniptale/runtime-contracts/video/messages';
import type { VideoRuntimeMessage } from '../../../../contracts/video/types/messages';
import { createBackgroundRuntimeState } from '../../../application/runtime-state';
import { createActionContext } from './context';
import {
  handleProjectExportCapabilitiesAction,
  handleProjectExportRuntimeAction,
  handleVideoRuntimeAction,
} from './handlers';
import { getActionRouteHandler } from './registry';
import type { UnknownAction, VideoRuntimeAction } from './types';

function createExportSettings(): VideoProjectExportSettings {
  return {
    downloadAfterExport: true,
    format: VideoExportFormat.MP4,
    resolution: 'SOURCE' as const,
    mp4VideoCodec: 'AVC' as const,
    fps: 30,
    height: 720,
    quality: VideoExportQualityPreset.MEDIUM,
    width: 1280,
  };
}

function createInputReference() {
  return {
    contentSha256: `sha256:${'a'.repeat(64)}`,
    jobId: 'job-1',
    projectId: 'project-1',
    retainedByteLength: 3 * 1024 * 1024,
  };
}

function createStartExportMessage(): VideoRuntimeMessage {
  return {
    capabilityToken: 'start-token',
    jobId: 'job-1',
    input: createInputReference(),
    settings: createExportSettings(),
    type: VideoMessageType.START_PROJECT_EXPORT,
  };
}

function createVideoRuntimeAction(sendResponse = vi.fn()): VideoRuntimeAction {
  return {
    actionKind: 'video-runtime',
    context: createActionContext({
      logger: { warn: vi.fn() },
      runtimeState: createBackgroundRuntimeState(),
      sendResponse,
      sender: {
        documentId: 'video-doc-1',
        url: 'chrome-extension://test/apps/extension/src/video-editor/index.html',
      },
    }),
    message: createStartExportMessage(),
    routeName: `video-runtime:${VideoMessageType.START_PROJECT_EXPORT}`,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  authorizeIPCMessageMock.mockReturnValue({ authorized: true });
  isOffscreenOnlyVideoRuntimeMessageMock.mockReturnValue(false);
  routeVideoRuntimeMessageMock.mockReturnValue({ handled: true, keepChannelOpen: true });
});

it('does not dispatch Montage even if a stale policy still returns an owner', async () => {
  const sendResponse = vi.fn();
  authorizeProjectExportRuntimeMessageMock.mockResolvedValueOnce({
    authorized: true,
    preauthorization: {
      documentId: 'video-doc-1',
      kind: 'project-export',
      senderUrl: 'chrome-extension://test/apps/extension/src/video-editor/index.html',
    },
  });
  const result = handleProjectExportRuntimeAction(createVideoRuntimeAction(sendResponse));
  expect(result).toEqual({ handled: true, keepChannelOpen: true });
  await vi.waitFor(() =>
    expect(sendResponse).toHaveBeenCalledWith({
      error: 'Unauthorized project export capability',
      success: false,
    })
  );
  expect(handleStartProjectExportMock).not.toHaveBeenCalled();
});

it('responds when project export authorization rejects before owner side effects', async () => {
  const sendResponse = vi.fn();
  authorizeProjectExportRuntimeMessageMock.mockRejectedValueOnce(
    new Error('capability storage unavailable')
  );

  expect(handleProjectExportRuntimeAction(createVideoRuntimeAction(sendResponse))).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await vi.waitFor(() => {
    expect(sendResponse).toHaveBeenCalledWith({
      error: 'capability storage unavailable',
      success: false,
    });
  });
  expect(handleStartProjectExportMock).not.toHaveBeenCalled();
});

it('responds when project export authorization denies before owner side effects', async () => {
  const sendResponse = vi.fn();
  authorizeProjectExportRuntimeMessageMock.mockResolvedValueOnce({
    authorized: false,
    reason: 'Unauthorized project export capability',
  });

  expect(handleProjectExportRuntimeAction(createVideoRuntimeAction(sendResponse))).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await vi.waitFor(() => {
    expect(sendResponse).toHaveBeenCalledWith({
      error: 'Unauthorized project export capability',
      success: false,
    });
  });
  expect(handleStartProjectExportMock).not.toHaveBeenCalled();
});

it('does not issue Montage capabilities to the replacement editor', async () => {
  const sendResponse = vi.fn();
  const action = createVideoRuntimeAction(sendResponse);
  action.message = {
    jobId: 'job-1',
    settings: createExportSettings(),
    type: VideoMessageType.GET_PROJECT_EXPORT_CAPABILITIES,
  };
  authorizeProjectExportRuntimeMessageMock.mockResolvedValueOnce({
    authorized: false,
    reason: 'Unauthorized project export capability',
  });
  expect(handleProjectExportCapabilitiesAction(action)).toEqual({
    handled: true,
    keepChannelOpen: true,
  });
  await vi.waitFor(() =>
    expect(sendResponse).toHaveBeenCalledWith({
      error: 'Unauthorized project export capability',
      success: false,
    })
  );
  expect(handleGetProjectExportCapabilitiesMock).not.toHaveBeenCalled();
});

it('leaves mismatched export messages unhandled before authorization or dispatch', () => {
  const sendResponse = vi.fn();
  const action = createVideoRuntimeAction(sendResponse);
  expect(handleProjectExportCapabilitiesAction(action)).toEqual({ handled: false });
  action.message = {
    jobId: 'job-1',
    settings: createExportSettings(),
    type: VideoMessageType.GET_PROJECT_EXPORT_CAPABILITIES,
  };
  expect(handleProjectExportRuntimeAction(action)).toEqual({ handled: false });
  expect(authorizeProjectExportRuntimeMessageMock).not.toHaveBeenCalled();
  expect(handleStartProjectExportMock).not.toHaveBeenCalled();
  expect(handleGetProjectExportCapabilitiesMock).not.toHaveBeenCalled();
  expect(sendResponse).not.toHaveBeenCalled();
});

it('fails closed when descriptor-bound project export handlers receive another action kind', () => {
  const source = createVideoRuntimeAction();
  const wrongAction: UnknownAction = {
    actionKind: 'unknown',
    context: source.context,
    message: { type: 'UNKNOWN' },
    routeName: 'unknown',
  };

  for (const routeName of [
    `video-runtime:${VideoMessageType.START_PROJECT_EXPORT}`,
    `video-runtime:${VideoMessageType.GET_PROJECT_EXPORT_CAPABILITIES}`,
  ] as const) {
    expect(getActionRouteHandler(routeName)?.(wrongAction)).toEqual({ handled: false });
  }
});

it('rejects offscreen-only video runtime actions before routing owner side effects', () => {
  const sendResponse = vi.fn();
  const action = createVideoRuntimeAction(sendResponse);
  action.message = {
    offscreenStartupId: 'startup-1',
    type: VideoMessageType.OFFSCREEN_READY,
  };
  isOffscreenOnlyVideoRuntimeMessageMock.mockReturnValueOnce(true);
  authorizeIPCMessageMock.mockReturnValueOnce({
    authorized: false,
    reason: 'Unauthorized offscreen runtime sender',
  });

  expect(handleVideoRuntimeAction(action)).toEqual({ handled: true, keepChannelOpen: false });
  expect(action.context.logger.warn).toHaveBeenCalledWith(
    'Rejected offscreen-only runtime message from untrusted sender',
    {
      senderUrl: 'chrome-extension://test/apps/extension/src/video-editor/index.html',
      type: VideoMessageType.OFFSCREEN_READY,
    }
  );
  expect(sendResponse).toHaveBeenCalledWith({
    error: 'Unauthorized offscreen runtime sender',
    success: false,
  });
  expect(routeVideoRuntimeMessageMock).not.toHaveBeenCalled();
});

it('routes authorized offscreen-only actions and propagates unhandled owner results', () => {
  const action = createVideoRuntimeAction();
  action.message = {
    offscreenStartupId: 'startup-1',
    type: VideoMessageType.OFFSCREEN_READY,
  };
  isOffscreenOnlyVideoRuntimeMessageMock.mockReturnValueOnce(true);
  routeVideoRuntimeMessageMock.mockReturnValueOnce({ handled: false, keepChannelOpen: false });

  expect(handleVideoRuntimeAction(action)).toEqual({ handled: false });
  expect(authorizeIPCMessageMock).toHaveBeenCalledWith({
    kind: 'offscreen-runtime',
    message: action.message,
    sender: action.context.sender,
  });
  expect(routeVideoRuntimeMessageMock).toHaveBeenCalledWith(
    action.message,
    action.context.sendResponse,
    undefined,
    action.context.sender
  );
});
