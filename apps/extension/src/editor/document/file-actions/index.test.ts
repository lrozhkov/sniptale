// @vitest-environment jsdom

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageType } from '@sniptale/runtime-contracts/messaging/message-types';
import {
  DEFAULT_BROWSER_FRAME_STATE,
  DEFAULT_EDITOR_FRAME_SETTINGS,
} from '../../../features/editor/document/constants';

const mockSendRuntimeMessage = vi.fn();
const mockLoadSettings = vi.fn();
const mockLoadEditorExportSettings = vi.fn();
const mockRenderToDataUrl = vi.fn();
const waitForEditorDocumentCanvasMock = vi.fn();
const logEditorDocumentOpenTraceMock = vi.fn();

const controller = {
  canvas: null,
  exportDocument: vi.fn(),
  insertImage: vi.fn(),
  loadDocument: vi.fn(),
  openImage: vi.fn(),
  renderToDataUrl: mockRenderToDataUrl,
};

function createEditorDocument() {
  return {
    version: 1 as const,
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

vi.mock('./canvas-ready', () => ({
  waitForEditorDocumentCanvas: waitForEditorDocumentCanvasMock,
}));

vi.mock('./open-trace', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./open-trace')>()),
  logEditorDocumentOpenTrace: logEditorDocumentOpenTraceMock,
}));

let editorFileActions: typeof import('./');

beforeAll(async () => {
  editorFileActions = await import('./');
});

beforeEach(() => {
  vi.clearAllMocks();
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
  controller.insertImage.mockResolvedValue(true);
  waitForEditorDocumentCanvasMock.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function expectExecuteSaveMessage(overrides: Record<string, unknown>) {
  expect(mockSendRuntimeMessage).toHaveBeenCalledWith({
    dataUrl: 'data:image/png;base64,abc',
    type: MessageType.EXECUTE_SAVE,
    ...overrides,
  });
}

describe('openEditorImageFromFile', () => {
  it('opens the selected image after the canvas becomes ready', async () => {
    const setImageData = vi.fn();
    const file = new File(['image-data'], 'capture.png', { type: 'image/png' });

    await editorFileActions.openEditorImageFromFile(controller, file, setImageData);

    expect(waitForEditorDocumentCanvasMock).toHaveBeenCalledWith(controller);
    expect(controller.openImage).toHaveBeenCalledWith(
      expect.stringContaining('data:image/png'),
      'capture.png'
    );
    expect(setImageData).toHaveBeenCalledWith(expect.stringContaining('data:image/png'));
    expect(logEditorDocumentOpenTraceMock).toHaveBeenCalledWith(
      'file:selected',
      expect.objectContaining({ name: 'capture.png' })
    );
    expect(logEditorDocumentOpenTraceMock).toHaveBeenCalledWith(
      'file:read',
      expect.objectContaining({ name: 'capture.png' })
    );
  });

  it('ignores empty file selection', async () => {
    const setImageData = vi.fn();

    await editorFileActions.openEditorImageFromFile(controller, undefined, setImageData);

    expect(waitForEditorDocumentCanvasMock).not.toHaveBeenCalled();
    expect(controller.openImage).not.toHaveBeenCalled();
    expect(setImageData).not.toHaveBeenCalled();
  });

  it('does not insert bytes read for an obsolete document', async () => {
    const file = new File(['image-data'], 'insert.png', { type: 'image/png' });
    await editorFileActions.insertEditorImageFromFile(controller, file, () => false);
    expect(controller.insertImage).not.toHaveBeenCalled();
  });

  it('uses the Library display name without treating it as a computer filename extension', async () => {
    const blob = new File(['pixels'], 'Dashboard', { type: 'image/png' });
    await expect(editorFileActions.insertEditorImageFromFile(controller, blob)).rejects.toThrow();
    expect(controller.insertImage).not.toHaveBeenCalled();
    await expect(
      editorFileActions.insertEditorImageFromRasterBlob(controller, blob, 'Dashboard')
    ).resolves.toBe(true);
    expect(controller.insertImage).toHaveBeenCalledWith(
      expect.stringContaining('data:image/png'),
      'Dashboard',
      undefined
    );
  });
});

describe('insertEditorImageFromFile', () => {
  it('inserts an image layer from a selected file', async () => {
    const file = new File(['image-data'], 'insert.png', { type: 'image/png' });

    await editorFileActions.insertEditorImageFromFile(controller, file);

    expect(controller.insertImage).toHaveBeenCalledWith(
      expect.stringContaining('data:image/png'),
      'insert.png',
      undefined
    );
  });

  it('ignores empty file selection', async () => {
    await editorFileActions.insertEditorImageFromFile(controller, undefined);

    expect(controller.insertImage).not.toHaveBeenCalled();
  });
});

describe('exportEditorSession', () => {
  it('refuses exact UTF-8 Blob bytes above the import profile before allocating a URL', async () => {
    const session = { ...createEditorDocument(), sourceName: 'я'.repeat(21 * 1024 * 1024) };
    controller.exportDocument.mockReturnValue(session);
    const serialized = JSON.stringify(session, null, 2);
    expect(serialized.length).toBeLessThan(40 * 1024 * 1024);
    expect(new Blob([serialized]).size).toBeGreaterThan(40 * 1024 * 1024);
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:refused');
    const createElement = vi.spyOn(document, 'createElement');

    await expect(editorFileActions.exportEditorSession(controller)).rejects.toThrow();

    expect(createObjectUrl).not.toHaveBeenCalled();
    expect(createElement).not.toHaveBeenCalled();
    expect(controller.exportDocument()).toBe(session);
    expect(controller.loadDocument).not.toHaveBeenCalled();
    expect(controller.openImage).not.toHaveBeenCalled();
  });

  it('admits an exact 40 MiB JSON Blob at the inclusive import byte boundary', async () => {
    const session = createEditorDocument();
    const padding = 40 * 1024 * 1024 - new Blob([JSON.stringify(session, null, 2)]).size;
    session.sourceImageData += 'A'.repeat(padding);
    controller.exportDocument.mockReturnValue(session);
    const createObjectUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:boundary');
    const link = document.createElement('a');
    vi.spyOn(link, 'click').mockImplementation(() => {});
    vi.spyOn(document, 'createElement').mockReturnValue(link);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.useFakeTimers();

    await editorFileActions.exportEditorSession(controller);

    expect(createObjectUrl.mock.calls[0]?.[0]).toMatchObject({
      size: 40 * 1024 * 1024,
      type: 'application/json',
    });
    expect(link.click).toHaveBeenCalledOnce();
    vi.runAllTimers();
  });

  it('downloads the exported session document as JSON and revokes the URL asynchronously', async () => {
    const originalCreateElement = document.createElement.bind(document);
    const clickMock = vi.fn();
    const createObjectUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:session');
    const revokeObjectUrlSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    controller.exportDocument.mockReturnValue({
      sourceImageData: 'data:image/png;base64,abc',
      version: 1,
    });
    vi.spyOn(document, 'createElement').mockImplementation((tagName) => {
      const element = originalCreateElement(tagName);
      if (tagName === 'a') {
        Object.defineProperty(element, 'click', {
          configurable: true,
          value: clickMock,
        });
      }
      return element;
    });
    vi.useFakeTimers();

    await editorFileActions.exportEditorSession(controller);

    expect(createObjectUrlSpy).toHaveBeenCalledOnce();
    expect(clickMock).toHaveBeenCalledOnce();
    expect(controller.exportDocument).toHaveBeenCalledOnce();
    expect(revokeObjectUrlSpy).not.toHaveBeenCalled();

    vi.runAllTimers();

    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:session');
  });
});

describe('loadEditorSaveOptions', () => {
  it('keeps only enabled presets and resolves the default preset id', async () => {
    const options = await editorFileActions.loadEditorSaveOptions();

    expect(options).toEqual({
      defaultImagePresetId: 'preset-default',
      presets: [{ enabled: true, id: 'preset-default', name: 'Team', order: 0, path: 'team' }],
    });
  });
});

describe('saveEditorRenderedImage save flows', () => {
  it('falls back to execute-save flow for explicit save-as actions', async () => {
    window.history.replaceState({}, '', '/editor?assetId=asset-1');
    mockSendRuntimeMessage.mockResolvedValue({ success: true });

    await editorFileActions.saveEditorRenderedImage(controller, {
      actionType: 'ask_system',
      filename: 'edited.png',
    });

    expectExecuteSaveMessage({
      actionType: 'ask_system',
      filename: 'edited.webp',
    });
    expect(mockRenderToDataUrl).toHaveBeenCalledWith({
      format: 'webp',
      outputSize: undefined,
      quality: 0.92,
    });
  }, 20000);

  it('uses the default preset for regular download saves without an asset id', async () => {
    window.history.replaceState({}, '', '/editor');
    mockSendRuntimeMessage.mockResolvedValue({ success: true });

    await editorFileActions.saveEditorRenderedImage(controller);

    expectExecuteSaveMessage({
      actionType: 'download_default',
      filename: expect.any(String),
      presetId: 'preset-default',
    });
  });
});

it('posts an apply message to the scenario host in embed mode', async () => {
  const postMessageSpy = vi.spyOn(window.parent, 'postMessage').mockImplementation(() => undefined);
  window.history.replaceState({}, '', '/editor?embed=scenario&embedSession=session-test');

  await editorFileActions.applyEditorRenderedImageToScenario(controller);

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

it('reimports the generated session filename without changing the document contract', async () => {
  const session = { ...createEditorDocument(), version: 2 as const };
  controller.exportDocument.mockReturnValue(session);
  mockLoadSettings.mockResolvedValueOnce({ filenameRules: { template: 'Session_{type}' } });
  const link = document.createElement('a');
  vi.spyOn(link, 'click').mockImplementation(() => {});
  vi.spyOn(document, 'createElement').mockReturnValue(link);
  const createObjectUrl = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValue('blob:session-roundtrip');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  await editorFileActions.exportEditorSession(controller);
  expect(link.download).toBe('Session_editor-session.json');
  const exportedBlob = createObjectUrl.mock.calls[0]?.[0];
  if (!(exportedBlob instanceof Blob)) throw new Error('The session export Blob is missing.');
  expect(exportedBlob.size).toBe(new Blob([JSON.stringify(session, null, 2)]).size);
  const setImageData = vi.fn();
  await editorFileActions.importEditorSessionFromFile(
    controller,
    new File([exportedBlob], link.download, { type: 'application/json' }),
    setImageData
  );
  expect(controller.loadDocument).toHaveBeenCalledWith(
    expect.objectContaining({ sourceImageData: session.sourceImageData })
  );
  expect(setImageData).toHaveBeenCalledWith(session.sourceImageData);
});

it('ignores cancelled session selection', async () => {
  await editorFileActions.importEditorSessionFromFile(controller, undefined, vi.fn());
  expect(controller.loadDocument).not.toHaveBeenCalled();
});

it.each(['read', 'canvas', 'load'] as const)(
  'does not apply stale session results after %s',
  async (phase) => {
    const { beginEditorDocumentOpenOperation } = await import('./operation');
    const reader = await import('./file-reader');
    const session = { ...createEditorDocument(), version: 2 as const };
    const cancel = () => {
      beginEditorDocumentOpenOperation(controller);
    };
    if (phase === 'read')
      vi.spyOn(reader, 'readFileAsText').mockImplementationOnce(async () => {
        cancel();
        return JSON.stringify(session);
      });
    if (phase === 'canvas')
      waitForEditorDocumentCanvasMock.mockImplementationOnce(async () => cancel());
    if (phase === 'load') controller.loadDocument.mockImplementationOnce(async () => cancel());
    const setImageData = vi.fn();
    await editorFileActions.importEditorSessionFromFile(
      controller,
      new File([JSON.stringify(session)], 'Session.json', { type: 'application/json' }),
      setImageData
    );
    expect(setImageData).not.toHaveBeenCalled();
  }
);

it.each(['image', 'session'] as const)(
  'saves accepted work before %s replacement and persists the loaded document',
  async (kind) => {
    const finish = vi.fn();
    const autosaveService = {
      flushAutosave: vi.fn(async () => undefined),
      beginHydration: vi.fn((isCurrent: () => boolean) => {
        expect(isCurrent()).toBe(true);
        return { saveNow: vi.fn(async () => undefined), finish };
      }),
      persistSnapshot: vi.fn(async () => undefined),
    };
    const localController = { ...controller, autosaveService };
    const publish = vi.fn();
    if (kind === 'image') {
      await editorFileActions.openEditorImageFromFile(
        localController,
        new File(['pixels'], 'new.png', { type: 'image/png' }),
        publish
      );
      expect(controller.openImage).toHaveBeenCalledOnce();
    } else {
      const session = { ...createEditorDocument(), version: 2 as const };
      await editorFileActions.importEditorSessionFromFile(
        localController,
        new File([JSON.stringify(session)], 'new.json'),
        publish
      );
      expect(controller.loadDocument).toHaveBeenCalledWith(session);
    }
    expect(autosaveService.flushAutosave).toHaveBeenCalledOnce();
    expect(autosaveService.beginHydration).toHaveBeenCalledOnce();
    expect(finish).toHaveBeenCalledWith(true);
    expect(autosaveService.persistSnapshot).toHaveBeenCalledOnce();
    expect(publish).toHaveBeenCalledOnce();
  }
);

it.each(['image', 'session'] as const)(
  'preserves accepted work when %s replacement fails after hydration begins',
  async (kind) => {
    const failure = new Error('Decode failed');
    const finish = vi.fn();
    const autosaveService = {
      flushAutosave: vi.fn(async () => undefined),
      beginHydration: vi.fn(() => ({ saveNow: vi.fn(async () => undefined), finish })),
      persistSnapshot: vi.fn(async () => undefined),
    };
    const localController = {
      ...controller,
      autosaveService,
      openImage: vi.fn(async () => {
        throw failure;
      }),
      loadDocument: vi.fn(async () => {
        throw failure;
      }),
    };
    const publish = vi.fn();
    const replacing =
      kind === 'image'
        ? editorFileActions.openEditorImageFromFile(
            localController,
            new File(['pixels'], 'new.png', { type: 'image/png' }),
            publish
          )
        : editorFileActions.importEditorSessionFromFile(
            localController,
            new File([JSON.stringify({ ...createEditorDocument(), version: 2 })], 'new.json'),
            publish
          );
    await expect(replacing).rejects.toBe(failure);
    expect(finish).toHaveBeenCalledWith(false);
    expect(publish).not.toHaveBeenCalled();
    expect(autosaveService.persistSnapshot).not.toHaveBeenCalled();
  }
);
