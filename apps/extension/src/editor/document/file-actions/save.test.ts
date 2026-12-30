// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createMaskedImageFixture } from '../../../composition/persistence/document-assets/test-support';
import { useEditorStore } from '../../state/useEditorStore';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  DEFAULT_BROWSER_FRAME_STATE,
  DEFAULT_EDITOR_FRAME_SETTINGS,
} from '../../../features/editor/document/constants';

const mockSendRuntimeMessage = vi.fn();
const mockLoadSettings = vi.fn();
const mockLoadEditorExportSettings = vi.fn();
const mockRenderToDataUrl = vi.fn();

const controller = {
  exportDocument: vi.fn(),
  renderToDataUrl: mockRenderToDataUrl,
};

function createEditorDocument() {
  return {
    version: 2 as const,
    sourceImageData: 'data:image/png;base64,doc',
    sourceName: null,
    sourceWidth: 320,
    sourceHeight: 180,
    canvasWidth: 320,
    canvasHeight: 180,
    sourceLeft: 0,
    sourceTop: 0,
    sourceDisplayWidth: 320,
    sourceDisplayHeight: 180,
    frame: DEFAULT_EDITOR_FRAME_SETTINGS,
    browserFrame: DEFAULT_BROWSER_FRAME_STATE,
    canvasJson: '{"version":"7.2.0","objects":[]}',
  };
}

vi.mock('../../../platform/runtime-messaging', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/runtime-messaging')>()),
  sendRuntimeMessage: mockSendRuntimeMessage,
}));

vi.mock('../../persistence/export-settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../persistence/export-settings')>()),

  loadEditorExportSettings: mockLoadEditorExportSettings,
}));

vi.mock('../../../composition/persistence/settings', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../composition/persistence/settings')>()),

  loadSettings: mockLoadSettings,
}));

let editorFileSave: typeof import('./save');

beforeAll(async () => {
  editorFileSave = await import('./save');
});

beforeEach(() => {
  vi.clearAllMocks();
  useEditorStore.getState().setPageTitle('');
  window.history.replaceState({}, '', '/editor?assetId=asset-1&session=session-1');
  mockLoadSettings.mockResolvedValue({
    defaultImagePresetId: 'preset-default',
    presets: [
      { enabled: true, id: 'preset-default', name: 'Team', order: 0, path: 'team' },
      { enabled: false, id: 'preset-disabled', name: 'Disabled', order: 1, path: 'disabled' },
    ],
  });
  mockLoadEditorExportSettings.mockResolvedValue({
    imageFormat: 'webp',
    imageQuality: 0.92,
  });
  mockRenderToDataUrl.mockReturnValue('data:image/png;base64,abc');
  mockSendRuntimeMessage.mockResolvedValue({
    success: true,
    updateCapabilityToken: 'update-token-1',
  });
  controller.exportDocument.mockReturnValue(createEditorDocument());
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function captureSaveFailure(): Promise<unknown> {
  let caughtError: unknown;
  try {
    await editorFileSave.saveEditorRenderedImage(controller);
  } catch (error) {
    caughtError = error;
  }

  return caughtError;
}

it('distinguishes generic runtime errors from storage prompt failures', () => {
  expect(editorFileSave.isEditorStoragePromptError(new Error('boom'))).toBe(false);
});

it('throws a typed storage prompt error when explicit export fails', async () => {
  mockSendRuntimeMessage.mockResolvedValueOnce({ error: 'Disk full', success: false });

  const caughtError = await captureSaveFailure();

  expect(editorFileSave.isEditorStoragePromptError(caughtError)).toBe(true);
  expect((caughtError as Error).message).toBe('Disk full');
  expect(mockSendRuntimeMessage).toHaveBeenCalledWith({
    actionType: 'download_default',
    dataUrl: 'data:image/png;base64,abc',
    filename: expect.stringMatching(/_edited\.webp$/),
    presetId: 'preset-default',
    type: MessageType.EXECUTE_SAVE,
  });
});

it('uses execute-save for explicit save-as actions and keeps the save contract stable', async () => {
  mockSendRuntimeMessage.mockResolvedValue({ success: true });

  await editorFileSave.saveEditorRenderedImage(controller, {
    actionType: 'ask_system',
    filename: 'edited.png',
  });

  expect(mockSendRuntimeMessage).toHaveBeenCalledWith({
    actionType: 'ask_system',
    dataUrl: 'data:image/png;base64,abc',
    filename: 'edited.webp',
    presetId: undefined,
    type: MessageType.EXECUTE_SAVE,
  });
  expect(mockRenderToDataUrl).toHaveBeenCalledWith({
    format: 'webp',
    outputSize: undefined,
    quality: 0.92,
  });
});

it('passes the requested export output size into the render contract', async () => {
  await editorFileSave.saveEditorRenderedImage(controller, {
    outputSize: { width: 1600, height: 900 },
  });

  expect(mockRenderToDataUrl).toHaveBeenCalledWith({
    format: 'webp',
    outputSize: { height: 900, width: 1600 },
    quality: 0.92,
  });
});

it('posts an apply message to the scenario host in embed mode', async () => {
  const postMessageSpy = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined);
  window.history.replaceState({}, '', '/editor?embed=scenario&embedSession=session-test');

  await editorFileSave.applyEditorRenderedImageToScenario(controller);

  expect(postMessageSpy).toHaveBeenCalledWith(
    {
      source: 'sniptale-editor-embed',
      type: 'scenario-apply',
      sessionId: 'session-test',
      dataUrl: 'data:image/png;base64,abc',
      document: createEditorDocument(),
    },
    window.location.origin
  );
  expect(mockSendRuntimeMessage).not.toHaveBeenCalled();
});

it('loads editor save options from enabled presets only and keeps null defaults explicit', async () => {
  mockLoadSettings.mockResolvedValueOnce({
    defaultImagePresetId: undefined,
    presets: [
      { enabled: true, id: 'preset-default', name: 'Team', order: 0, path: 'team' },
      { enabled: false, id: 'preset-disabled', name: 'Disabled', order: 1, path: 'disabled' },
    ],
  });

  await expect(editorFileSave.loadEditorSaveOptions()).resolves.toEqual({
    defaultImagePresetId: null,
    presets: [{ enabled: true, id: 'preset-default', name: 'Team', order: 0, path: 'team' }],
  });
});

it.each(['download_default', 'ask_system'] as const)(
  'keeps %s as a local export in scenario embed mode',
  async (actionType) => {
    window.history.replaceState({}, '', '/editor?embed=scenario&embedSession=session-test');
    const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined);
    await editorFileSave.saveEditorRenderedImage(controller, { actionType });
    expect(mockSendRuntimeMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: MessageType.EXECUTE_SAVE,
        actionType,
      })
    );
    expect(post).not.toHaveBeenCalled();
  }
);

it.each(['/editor', '/editor?embed=scenario'])(
  'rejects explicit apply without a scenario session at %s',
  async (url) => {
    window.history.replaceState({}, '', url);
    const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined);
    await expect(editorFileSave.applyEditorRenderedImageToScenario(controller)).rejects.toThrow();
    expect(post).not.toHaveBeenCalled();
    expect(mockRenderToDataUrl).not.toHaveBeenCalled();
    expect(mockSendRuntimeMessage).not.toHaveBeenCalled();
  }
);

it('uses the current image caption while retaining explicit Save As names', async () => {
  useEditorStore.getState().setPageTitle('Renamed image');
  mockLoadSettings.mockResolvedValue({ filenameRules: { template: '{title}' } });
  await editorFileSave.saveEditorRenderedImage(controller);
  expect(mockSendRuntimeMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({ filename: 'Renamed image.webp' })
  );
  await editorFileSave.saveEditorRenderedImage(controller, { filename: 'Explicit.webp' });
  expect(mockSendRuntimeMessage).toHaveBeenLastCalledWith(
    expect.objectContaining({ filename: 'Explicit.webp' })
  );
});

it.each(['download_default', 'ask_system'] as const)(
  'proposes safe caption names with the actual image extension for %s',
  async (actionType) => {
    for (const [title, format, expected] of [
      ['  Схема.png  ', 'jpeg', 'Схема.jpg'],
      ['Illustration.jpg', 'png', 'Illustration.png'],
      ['Nested/path.webp', 'webp', 'Nested_path.webp'],
    ]) {
      useEditorStore.getState().setPageTitle(title!);
      mockLoadEditorExportSettings.mockResolvedValue({ imageFormat: format, imageQuality: 0.92 });
      await editorFileSave.saveEditorRenderedImage(controller, { actionType });
      expect(mockSendRuntimeMessage).toHaveBeenLastCalledWith(
        expect.objectContaining({
          actionType,
          filename: expected,
        })
      );
    }
  }
);

it('refuses to combine a visible frame with a changed mask document or a later embed session', async () => {
  const post = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined);
  window.history.replaceState({}, '', '/editor?embed=scenario&embedSession=session-test');
  const image = createMaskedImageFixture('data:image/png;base64,doc');
  image.sniptaleLayerMask.enabled = true;
  const snapshot = () => ({
    ...createEditorDocument(),
    version: 6 as const,
    canvasJson: JSON.stringify({ objects: [image] }),
  });
  controller.exportDocument.mockImplementation(snapshot);
  const renderForExport = vi.fn(async () => {
    image.sniptaleLayerMask.enabled = false;
    return 'data:image/png;base64,masked';
  });
  const target = { ...controller, renderForExport };
  await expect(editorFileSave.applyEditorRenderedImageToScenario(target)).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  renderForExport.mockImplementationOnce(async () => {
    window.history.replaceState({}, '', '/editor?embed=scenario&embedSession=another');
    return 'data:image/png;base64,masked';
  });
  await expect(editorFileSave.applyEditorRenderedImageToScenario(target)).rejects.toThrow();
  expect(post).not.toHaveBeenCalled();
  image.sniptaleLayerMask.enabled = true;
  renderForExport.mockResolvedValueOnce('data:image/png;base64,visible');
  await editorFileSave.applyEditorRenderedImageToScenario(target);
  expect(post).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      document: snapshot(),
      dataUrl: 'data:image/png;base64,visible',
      sessionId: 'another',
    }),
    window.location.origin
  );
  expect(mockRenderToDataUrl).not.toHaveBeenCalled();
});
