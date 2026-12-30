// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  copyPreviewItem,
  createRestoreOriginalAction,
  createSaveImageCopyAction,
  downloadOriginalPreviewItem,
  downloadPreviewItem,
  previewMediaFile,
  openInEditor,
} from './preview';
import { createBusyActionRunner } from './shared';
import { translate } from '../../../platform/i18n';
import { createImageProjectItem } from '../test-support/items';
import {
  createController,
  createMediaItem,
  createScenarioItem,
  createScenarioExportItem,
  createVideoProjectItem,
} from './test-support/index';

const {
  preparePublicationMock,
  readOriginalMock,
  ensureHtmlMock,
  readHtmlMock,
  renameHtmlMock,
  getMediaAssetBlobMock,
  getAggregatePreviewBlobMock,
  copyImageAggregateMock,
  restoreImageAggregateOriginalMock,
  readImageOriginalSourceMock,
  browserTabsCreateMock,
  writeBrowserClipboardItemsMock,
  buildEditorUrlMock,
  openGalleryPageMock,
  openScenarioEditorPageMock,
  readScenarioViewingSnapshotMock,
  openVideoEditorPageMock,
} = vi.hoisted(() => ({
  preparePublicationMock: vi.fn(),
  readOriginalMock: vi.fn(),
  ensureHtmlMock: vi.fn(),
  readHtmlMock: vi.fn(),
  renameHtmlMock: vi.fn(),
  getMediaAssetBlobMock: vi.fn(),
  getAggregatePreviewBlobMock: vi.fn(),
  copyImageAggregateMock: vi.fn(),
  restoreImageAggregateOriginalMock: vi.fn(),
  readImageOriginalSourceMock: vi.fn(),
  browserTabsCreateMock: vi.fn(),
  writeBrowserClipboardItemsMock: vi.fn(),
  buildEditorUrlMock: vi.fn((options: { assetId?: string | null; sessionId?: string | null }) => {
    const params = new URLSearchParams();
    if (options.assetId) {
      params.set('assetId', options.assetId);
    }
    if (options.sessionId) {
      params.set('session', options.sessionId);
    }
    return `chrome-extension://test/apps/extension/src/editor/index.html?${params.toString()}`;
  }),
  openGalleryPageMock: vi.fn(),
  openScenarioEditorPageMock: vi.fn(),
  readScenarioViewingSnapshotMock: vi.fn(),
  openVideoEditorPageMock: vi.fn(),
}));

vi.mock('../../../workflows/sync-transfer/editing-admission', () => ({
  createLibraryFileReader:
    () =>
    ({ id, kind }: { id: string; kind: string }) => {
      expect(kind).toBe('media');
      return readOriginalMock(id);
    },
  ensureScenarioHtmlArtifactAvailable: ensureHtmlMock,
  runWithNativePublicationResources: preparePublicationMock,
}));

vi.mock(
  '../../../composition/persistence/media-library/index.library.ts',
  async (importOriginal) => ({
    ...(await importOriginal()),
    getMediaAssetBlob: getMediaAssetBlobMock,
  })
);

vi.mock('../../../composition/persistence/aggregate-presentations', () => ({
  getAggregatePreviewBlob: getAggregatePreviewBlobMock,
}));

vi.mock('../../../composition/persistence/image-aggregates', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../composition/persistence/image-aggregates')>()),
  copyImageAggregate: copyImageAggregateMock,
  restoreImageAggregateOriginal: restoreImageAggregateOriginalMock,
}));

vi.mock('../../../composition/persistence/image-workspaces', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../composition/persistence/image-workspaces')>()),
  readImageOriginalSource: readImageOriginalSourceMock,
}));

vi.mock('@sniptale/platform/browser/tabs', () => ({
  browserTabs: { create: browserTabsCreateMock },
}));

vi.mock('@sniptale/platform/browser/clipboard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/browser/clipboard')>()),
  writeBrowserClipboardItems: writeBrowserClipboardItemsMock,
}));

vi.mock('@sniptale/platform/security/secure-random-id', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sniptale/platform/security/secure-random-id')>()),
  createSecureRandomUuid: () => 'session-1',
}));

vi.mock('../../../platform/navigation/extension-pages/editor', () => ({
  buildEditorUrl: buildEditorUrlMock,
}));

vi.mock('../../../platform/navigation/extension-pages/index', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../platform/navigation/extension-pages/index')>()),
  openGalleryPage: openGalleryPageMock,
  openScenarioEditorPage: openScenarioEditorPageMock,
  openVideoEditorPage: openVideoEditorPageMock,
  openWebSnapshotViewerPage: vi.fn(),
}));

vi.mock('../../../composition/persistence/scenario/projects/viewing', async (original) => ({
  ...(await original<
    typeof import('../../../composition/persistence/scenario/projects/viewing')
  >()),
  readScenarioViewingSnapshot: readScenarioViewingSnapshotMock,
}));

vi.mock('../../../composition/persistence/scenario/export-artifacts', () => ({
  readScenarioHtmlArtifact: readHtmlMock,
}));
vi.mock('../../../composition/persistence/scenario/store/project-records/exports', () => ({
  renameScenarioHtmlExportRecord: renameHtmlMock,
}));
import {
  createPreviewNavigationCoordinator,
  savePreviewDraftBeforeDownload,
} from './preview-navigation';

let clickedFilename = '';
let anchorClickSpy = vi.fn();
let originalCreateElement: typeof document.createElement;

beforeEach(() => {
  vi.clearAllMocks();
  readImageOriginalSourceMock.mockReset().mockResolvedValue({
    asset: { workspaceRevision: 4 },
    sourceGeneration: 'preview-lifetime',
  });
  anchorClickSpy = vi.fn();
  readOriginalMock.mockReset().mockImplementation((id: string) => getMediaAssetBlobMock(id));
  readHtmlMock.mockReset();
  ensureHtmlMock.mockReset();
  ensureHtmlMock.mockResolvedValue(undefined);
  preparePublicationMock.mockImplementation(
    async (_roots: unknown, operation: () => Promise<unknown>) => operation()
  );
  renameHtmlMock.mockReset();
  clickedFilename = '';
  originalCreateElement = document.createElement.bind(document);
  vi.stubGlobal(
    'ClipboardItem',
    class MockClipboardItem {
      constructor(public readonly data: Record<string, Blob>) {}
    }
  );
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test');
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
  vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
    if (tagName !== 'a') {
      return originalCreateElement(tagName);
    }
    const anchor = originalCreateElement('a');
    anchor.click = () => {
      clickedFilename = anchor.download;
      (anchorClickSpy as () => void)();
    };
    return anchor;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function flushMicrotasks() {
  await Promise.resolve();
  await Promise.resolve();
}

function createRunBusy(setBanner = vi.fn(), setIsBusy = vi.fn()) {
  return createBusyActionRunner({
    actions: {
      surface: {
        beginBlockingOperation: () => {
          setIsBusy(true);
          return () => setIsBusy(false);
        },
        setBanner,
        setConfirmDialog: vi.fn(),
        setPendingExport: vi.fn(),
      },
    },
  });
}

async function verifyPreviewDownloadAndCopyFlows() {
  const { controller } = createController({
    previewItem: createMediaItem({ id: 'asset-1', filename: 'preview.png' }),
  });
  const setIsBusy = vi.fn();
  const runBusy = createRunBusy(vi.fn(), setIsBusy);
  getAggregatePreviewBlobMock.mockResolvedValue(new Blob(['preview'], { type: 'image/png' }));

  await downloadPreviewItem(controller, runBusy);
  await flushMicrotasks();
  expect(await copyPreviewItem(controller, runBusy)).toBe(true);
  await flushMicrotasks();

  expect(anchorClickSpy).toHaveBeenCalledTimes(1);
  expect(writeBrowserClipboardItemsMock).toHaveBeenCalledTimes(1);
  expect(setIsBusy).toHaveBeenNthCalledWith(1, true);
  expect(setIsBusy).toHaveBeenLastCalledWith(false);
}

it('downloads and copies scenario images from the stored asset', async () => {
  const blob = new Blob(['image'], { type: 'image/png' });
  const { controller } = createController({
    previewItem: createMediaItem({
      id: 'scenario-image-1',
      kind: 'image',
      source: { kind: 'stored-asset', assetId: 'scenario-image-1' },
    }),
  });
  getMediaAssetBlobMock.mockResolvedValue(blob);

  await downloadPreviewItem(controller, createRunBusy());
  await copyPreviewItem(controller, createRunBusy());

  expect(getMediaAssetBlobMock).toHaveBeenCalledWith('scenario-image-1');
  expect(getAggregatePreviewBlobMock).not.toHaveBeenCalled();
  expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
  expect(writeBrowserClipboardItemsMock).toHaveBeenCalledTimes(1);
});

async function verifyPreviewErrorBannerFlow() {
  const { controller } = createController({
    previewItem: createMediaItem({ id: 'asset-2', filename: 'broken.png' }),
  });
  const setBanner = vi.fn();
  getAggregatePreviewBlobMock
    .mockResolvedValueOnce(null)
    .mockRejectedValueOnce(new Error('copy failed'));

  await downloadPreviewItem(controller, createRunBusy(setBanner));
  await flushMicrotasks();
  expect(await copyPreviewItem(controller, createRunBusy(setBanner))).toBe(false);
  await flushMicrotasks();

  expect(setBanner).toHaveBeenNthCalledWith(1, expect.stringContaining('broken.png'));
  expect(setBanner).toHaveBeenNthCalledWith(2, translate('gallery.app.actionFailed'));
}

it('treats a cancelled system file picker as a completed no-op', async () => {
  const setBanner = vi.fn();
  const setIsBusy = vi.fn();
  const runBusy = createRunBusy(setBanner, setIsBusy);

  await runBusy(async () => {
    throw new DOMException('The user aborted a request.', 'AbortError');
  });

  expect(setBanner).not.toHaveBeenCalled();
  expect(setIsBusy).toHaveBeenNthCalledWith(1, true);
  expect(setIsBusy).toHaveBeenLastCalledWith(false);
});

async function verifyOriginalAndCopyActions() {
  const { controller, getState } = createController({
    previewItem: createMediaItem({
      id: 'image-1',
      filename: 'edited.png',
      imageContentState: 'edited',
      originalFilename: 'original.png',
      workspaceRevision: 4,
    }),
  });
  const runBusy = createRunBusy();
  getMediaAssetBlobMock.mockResolvedValue(new Blob(['original'], { type: 'image/png' }));
  restoreImageAggregateOriginalMock.mockResolvedValue({ revision: 5, updatedAt: 10 });
  copyImageAggregateMock.mockResolvedValue('session-1');

  await downloadOriginalPreviewItem(controller, runBusy);
  await createRestoreOriginalAction(controller, runBusy)();
  await getState().storage.confirmDialog?.onConfirm();
  await createSaveImageCopyAction(controller, runBusy)();

  expect(anchorClickSpy).toHaveBeenCalledTimes(1);
  expect(restoreImageAggregateOriginalMock).toHaveBeenCalledWith('image-1', 4, 'preview-lifetime');
  expect(copyImageAggregateMock).toHaveBeenCalledWith({
    aggregateId: 'image-1',
    expectedWorkspaceRevision: 5,
    targetAggregateId: 'session-1',
  });
  expect(getState().preview.session.item).toEqual(
    expect.objectContaining({
      imageContentState: 'original',
      presentationRevision: 5,
      workspaceRevision: 5,
    })
  );
}

async function verifyOriginalActionsIgnorePristineImages() {
  const { controller, getState } = createController({
    previewItem: createMediaItem({ imageContentState: 'original', workspaceRevision: 0 }),
  });

  await downloadOriginalPreviewItem(controller, createRunBusy());
  createRestoreOriginalAction(controller, createRunBusy())();

  expect(getMediaAssetBlobMock).not.toHaveBeenCalled();
  expect(getState().storage.confirmDialog).toBeNull();
  expect(restoreImageAggregateOriginalMock).not.toHaveBeenCalled();
}

it.each([null, 'preview-lifetime'])(
  'retains the observed lifetime across Restore Original confirmation: %s',
  async (observedGeneration) => {
    const { controller, getState } = createController({
      previewItem: createMediaItem({
        id: 'image-1',
        imageContentState: 'edited',
        workspaceRevision: 4,
      }),
    });
    const banner = vi.fn();
    let currentGeneration = observedGeneration;
    readImageOriginalSourceMock.mockResolvedValue({
      asset: { workspaceRevision: 4 },
      sourceGeneration: observedGeneration,
    });
    restoreImageAggregateOriginalMock.mockImplementation(async (_id, _revision, generation) => {
      // An omitted native generation observes the current lifetime when the command starts.
      const expected = generation === undefined ? currentGeneration : generation;
      if (expected !== currentGeneration) throw new Error('Image lifetime changed');
      return { revision: 5, updatedAt: 10 };
    });
    await createRestoreOriginalAction(controller, createRunBusy(banner))();
    const confirm = getState().storage.confirmDialog;
    expect(confirm).not.toBeNull();
    const before = structuredClone(getState().preview.session.item);
    currentGeneration = 'replacement-lifetime';
    await confirm?.onConfirm();
    expect(getState().preview.session.item).toEqual(before);
    expect(restoreImageAggregateOriginalMock).toHaveBeenCalledExactlyOnceWith(
      'image-1',
      4,
      observedGeneration
    );
    expect(readImageOriginalSourceMock).toHaveBeenCalledExactlyOnceWith('image-1', {
      includeBlob: false,
    });
    expect(banner).toHaveBeenCalledOnce();
  }
);

it.each(['missing', 'revision', 'read-failed'] as const)(
  'keeps Restore Original closed after %s source observation',
  async (condition) => {
    const { controller, getState } = createController({
      previewItem: createMediaItem({
        id: 'image-1',
        imageContentState: 'edited',
        workspaceRevision: 4,
      }),
    });
    const banner = vi.fn();
    if (condition === 'read-failed')
      readImageOriginalSourceMock.mockRejectedValueOnce(new Error('Source observation failed'));
    else
      readImageOriginalSourceMock.mockResolvedValueOnce({
        asset: condition === 'missing' ? undefined : { workspaceRevision: 5 },
        sourceGeneration: 'preview-lifetime',
      });
    await createRestoreOriginalAction(controller, createRunBusy(banner))();
    expect(getState().storage.confirmDialog).toBeNull();
    expect(restoreImageAggregateOriginalMock).not.toHaveBeenCalled();
    expect(getState().preview.session.item).toMatchObject({
      imageContentState: 'edited',
      workspaceRevision: 4,
    });
    expect(banner).toHaveBeenCalledOnce();
  }
);

async function verifyOpenInEditorFlow() {
  openInEditor(createMediaItem({ id: 'asset-1', kind: 'image' }));
  openInEditor(createMediaItem({ id: 'asset-2', kind: 'recording' }));
  openInEditor(
    createMediaItem({
      id: 'asset-grouped',
      kind: 'recording',
      recordingGroupView: {
        groupId: 'capture-1',
        memberCount: 2,
        order: 0,
        projectId: 'group-project-1',
        role: 'display',
        sourceLabel: null,
      },
    })
  );
  const scenario = createScenarioItem({ entityId: 'project-1', id: 'scenario:project-1' });
  await openInEditor({
    ...scenario,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 3, trashedAt: 3 },
  });
  expect(readScenarioViewingSnapshotMock).not.toHaveBeenCalled();
  readScenarioViewingSnapshotMock.mockResolvedValueOnce({ revision: 1, project: {} });
  await openInEditor(scenario);
  expect(readScenarioViewingSnapshotMock).toHaveBeenCalledExactlyOnceWith('project-1');
  openInEditor(createVideoProjectItem({ entityId: 'video-project-1' }));
  openInEditor(
    createVideoProjectItem({ entityId: 'invalid-project', unavailableReason: 'invalid' })
  );

  expect(browserTabsCreateMock).toHaveBeenCalledTimes(1);
  expect(browserTabsCreateMock).toHaveBeenCalledWith(
    expect.objectContaining({ url: expect.stringContaining('assetId=asset-1') })
  );
  expect(openScenarioEditorPageMock).toHaveBeenCalledWith('project-1');
  expect(openVideoEditorPageMock).not.toHaveBeenCalled();
}

async function verifyBusyActionRunnerFlow() {
  const setBanner = vi.fn();
  const setIsBusy = vi.fn();

  await createRunBusy(
    setBanner,
    setIsBusy
  )(async () => {
    throw new Error('boom');
  });

  expect(setIsBusy).toHaveBeenNthCalledWith(1, true);
  expect(setBanner).toHaveBeenCalledWith(translate('gallery.app.actionFailed'));
  expect(setIsBusy).toHaveBeenLastCalledWith(false);
}

describe('gallery preview shared actions', () => {
  it(
    'downloads and copies the preview asset through shared seams',
    verifyPreviewDownloadAndCopyFlows
  );
  it(
    'surfaces preview download and copy failures through the banner owner seam',
    verifyPreviewErrorBannerFlow
  );
  it(
    'opens supported editor routes and admits the active Scenario before navigation',
    verifyOpenInEditorFlow
  );
  it(
    'downloads the immutable original, restores it in place, and saves copies with a new id',
    verifyOriginalAndCopyActions
  );
  it(
    'ignores original-only actions while the current image is pristine',
    verifyOriginalActionsIgnorePristineImages
  );
  it(
    'surfaces busy-action failures without leaving the busy flag enabled',
    verifyBusyActionRunnerFlow
  );
});

it('opens a recording in a new video project even when it belongs to a saved group', () => {
  openInEditor(
    createMediaItem({
      kind: 'recording',
      id: 'recording:rec-new',
      mimeType: 'video/webm',
      source: { kind: 'recording', recordingId: 'rec-new' },
      recordingGroupView: {
        groupId: 'group',
        memberCount: 2,
        order: 0,
        projectId: 'old-project',
        role: 'display',
        sourceLabel: null,
      },
    })
  );
  expect(openVideoEditorPageMock).toHaveBeenCalledExactlyOnceWith({
    kind: 'media',
    id: 'recording:rec-new',
  });
});

it.each(['unsupported', 'invalid'] as const)(
  'does not navigate an %s scenario to the editor',
  (availability) => {
    const item = createScenarioItem();
    item.project.availability = availability;
    openInEditor(item);
    expect(openScenarioEditorPageMock).not.toHaveBeenCalled();
  }
);

it.each(['guide', 'tour'] as const)(
  'downloads exact saved %s bytes using the committed latest name',
  async (mode) => {
    const item = createScenarioExportItem();
    const blob = new Blob(['immutable saved file'], { type: 'text/html' });
    const { controller } = createController({ previewItem: item, filenameDraft: 'new name' });
    readHtmlMock.mockResolvedValueOnce({
      entry: { ...item.exportEntry, filename: 'new name.html', html: { mode, assetId: 'body' } },
      blob,
    });
    const coordinator = createPreviewNavigationCoordinator();
    let finish!: () => void;
    renameHtmlMock.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      })
    );
    const pending = downloadPreviewItem(controller, createRunBusy(), () =>
      savePreviewDraftBeforeDownload(controller, coordinator, () => controller.state)
    );
    expect(readHtmlMock).not.toHaveBeenCalled();
    finish();
    expect(await pending).toBe(true);
    expect(renameHtmlMock).toHaveBeenCalledExactlyOnceWith(item.entityId, 'new name.html');
    expect(readHtmlMock).toHaveBeenCalledExactlyOnceWith(item.entityId);
    expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    expect(clickedFilename).toBe('new name.html');
    expect(getMediaAssetBlobMock).not.toHaveBeenCalled();
  }
);
it('does not download a stale draft after its save completes', async () => {
  const { controller } = createController({
    previewItem: createScenarioExportItem(),
    filenameDraft: 'first',
  });
  const coordinator = createPreviewNavigationCoordinator();
  let finish!: () => void;
  renameHtmlMock.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  const pending = downloadPreviewItem(controller, createRunBusy(), () =>
    savePreviewDraftBeforeDownload(controller, coordinator, () => controller.state)
  );
  controller.actions.preview.setFilenameDraft('newer');
  finish();
  expect(await pending).toBe(false);
  expect(readHtmlMock).not.toHaveBeenCalled();
  expect(anchorClickSpy).not.toHaveBeenCalled();
});
it('reports unavailable saved HTML without regenerating or downloading the current project', async () => {
  const item = createScenarioExportItem();
  const { controller } = createController({ previewItem: item });
  readHtmlMock.mockResolvedValueOnce(null);
  const banner = vi.fn();
  expect(await downloadPreviewItem(controller, createRunBusy(banner), async () => false)).toBe(
    false
  );
  expect(banner).toHaveBeenCalledWith(expect.stringContaining(item.filename));
  expect(anchorClickSpy).not.toHaveBeenCalled();
  expect(getMediaAssetBlobMock).not.toHaveBeenCalled();
});

it.each([false, true])(
  'opens the saved quick-edit identity and rejects unavailable or trashed cards (ramp %s)',
  async (ramp) => {
    const { createQuickEditProjectGalleryItem } = await import('../items/adapters');
    const item = createQuickEditProjectGalleryItem({
      aggregateId: ramp ? 'recording:quick-project:motion' : 'source',
      ...(ramp && { hasRampFormat: true as const, generation: 'motion-generation' }),
      name: 'Saved edit',
      revision: 1,
      createdAt: 1,
      updatedAt: 1,
      lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
      source: null,
      unavailableReason: null,
    });
    openInEditor(item);
    expect(openVideoEditorPageMock).toHaveBeenCalledExactlyOnceWith({
      kind: 'workspace',
      id: ramp ? 'recording:quick-project:motion' : 'source',
    });
    openInEditor({ ...item, unavailableReason: 'missing-source' as const });
    openInEditor({ ...item, lifecycle: { ...item.lifecycle!, trashedAt: 2 } });
    expect(openVideoEditorPageMock).toHaveBeenCalledTimes(1);
    expect(openGalleryPageMock).not.toHaveBeenCalled();
  }
);

it('opens a saved image project by project ID and refuses unavailable or trashed cards', () => {
  const item = createImageProjectItem();
  openInEditor(item);
  expect(buildEditorUrlMock).toHaveBeenCalledExactlyOnceWith({ assetId: item.entityId });
  expect(browserTabsCreateMock).toHaveBeenCalledOnce();

  openInEditor({ ...item, sourceAvailable: false });
  openInEditor({ ...item, lifecycle: { ...item.project.lifecycle, trashedAt: 2 } });
  expect(browserTabsCreateMock).toHaveBeenCalledOnce();
});

it('does not write unchanged quick-edit project metadata', async () => {
  const { createQuickEditProjectGalleryItem } = await import('../items/adapters');
  const { persistPreviewMetadata } = await import('./preview');
  const workflow = await import('../../../workflows/media-hub/trash');
  const rename = vi.spyOn(workflow, 'renameQuickEditProject');
  const item = createQuickEditProjectGalleryItem({
    aggregateId: 'source',
    name: 'Saved edit',
    createdAt: 1,
    updatedAt: 1,
    revision: 4,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 1 },
    source: null,
    unavailableReason: null,
  });
  const { controller } = createController({ previewItem: item, filenameDraft: 'Saved edit' });
  expect(
    await persistPreviewMetadata(controller, {
      item,
      draft: controller.state.preview.draft,
      baseline: item,
    })
  ).toBe(false);
  expect(rename).not.toHaveBeenCalled();
});

it('does not read or download saved HTML before its exact selected preparation ACK', async () => {
  const item = createScenarioExportItem();
  const { controller } = createController({ previewItem: item });
  let finish!: () => void;
  ensureHtmlMock.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    })
  );
  readHtmlMock.mockResolvedValueOnce({
    entry: item.exportEntry,
    blob: new Blob(['historical'], { type: 'text/html' }),
  });
  const pending = downloadPreviewItem(controller, createRunBusy(), async () => false);
  await vi.waitFor(() =>
    expect(ensureHtmlMock).toHaveBeenCalledWith({
      projectId: item.exportEntry.projectId,
      exportId: item.entityId,
    })
  );
  expect(readHtmlMock).not.toHaveBeenCalled();
  expect(anchorClickSpy).not.toHaveBeenCalled();
  finish();
  expect(await pending).toBe(true);
  expect(readHtmlMock).toHaveBeenCalledExactlyOnceWith(item.entityId);
});
it.each([new DOMException('Cancelled', 'AbortError'), new Error('Selected HTML unavailable')])(
  'does not read absent saved HTML after preparation refusal or cancellation',
  async (failure) => {
    const item = createScenarioExportItem();
    const { controller } = createController({ previewItem: item });
    ensureHtmlMock.mockRejectedValueOnce(failure);
    expect(await downloadPreviewItem(controller, createRunBusy(), async () => false)).toBe(false);
    expect(readHtmlMock).not.toHaveBeenCalled();
    expect(anchorClickSpy).not.toHaveBeenCalled();
  }
);

it('renames and downloads a chosen saved HTML without preparing the entire Scenario backup closure', async () => {
  const item = createScenarioExportItem();
  const { controller } = createController({
    previewItem: item,
    filenameDraft: 'Renamed saved HTML',
  });
  readHtmlMock.mockResolvedValueOnce({
    entry: { ...item.exportEntry, filename: 'Renamed saved HTML.html' },
    blob: new Blob(['historical'], { type: 'text/html' }),
  });
  expect(await downloadPreviewItem(controller, createRunBusy())).toBe(true);
  expect(renameHtmlMock).toHaveBeenCalledExactlyOnceWith(item.entityId, 'Renamed saved HTML.html');
  expect(ensureHtmlMock).toHaveBeenCalledExactlyOnceWith({
    projectId: item.exportEntry.projectId,
    exportId: item.entityId,
  });
  expect(preparePublicationMock).not.toHaveBeenCalled();
});

it('requests a released preview file only on explicit download and preserves its current filename', async () => {
  const item = createMediaItem({
    entityId: 'native-recording',
    id: 'preview-row',
    kind: 'recording',
    source: { kind: 'recording', recordingId: 'source' },
    filename: 'renamed.webm',
    originalFilename: 'original.webm',
  });
  const { controller } = createController({ previewItem: item });
  getMediaAssetBlobMock.mockRejectedValueOnce(new DOMException('Missing', 'NotFoundError'));
  await expect(previewMediaFile(item)).rejects.toMatchObject({ name: 'NotFoundError' });
  expect(readOriginalMock).not.toHaveBeenCalled();
  const file = new Blob(['recording'], { type: 'video/webm' });
  readOriginalMock.mockResolvedValueOnce(file);
  await expect(downloadPreviewItem(controller, createRunBusy())).resolves.toBe(true);
  expect(readOriginalMock).toHaveBeenCalledExactlyOnceWith('native-recording');
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(file);
  expect(clickedFilename).toBe('renamed.webm');
  expect(getMediaAssetBlobMock).toHaveBeenCalledOnce();
});

it('keeps an edited presentation separate from its released original and honours explicit retry', async () => {
  const item = createMediaItem({
    entityId: 'edited',
    imageContentState: 'edited',
    filename: 'rendered.png',
    originalFilename: 'capture.png',
  });
  const { controller } = createController({ previewItem: item });
  const edited = new Blob(['edited'], { type: 'image/png' });
  const original = new Blob(['original'], { type: 'image/png' });
  getAggregatePreviewBlobMock.mockResolvedValueOnce(edited).mockResolvedValueOnce(undefined);
  await expect(downloadPreviewItem(controller, createRunBusy())).resolves.toBe(true);
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(edited);
  expect(clickedFilename).toBe('rendered.png');
  await expect(downloadPreviewItem(controller, createRunBusy())).resolves.toBe(false);
  expect(readOriginalMock).not.toHaveBeenCalled();
  readOriginalMock
    .mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
    .mockResolvedValueOnce(original);
  await expect(downloadOriginalPreviewItem(controller, createRunBusy())).resolves.toBe(false);
  expect(anchorClickSpy).toHaveBeenCalledOnce();
  await expect(downloadOriginalPreviewItem(controller, createRunBusy())).resolves.toBe(true);
  expect(readOriginalMock.mock.calls).toEqual([['edited'], ['edited']]);
  expect(URL.createObjectURL).toHaveBeenLastCalledWith(original);
  expect(clickedFilename).toBe('capture.png');
  expect(anchorClickSpy).toHaveBeenCalledTimes(2);
});

it('uses a ready unchanged image presentation before requesting a missing original', async () => {
  const item = createMediaItem({ id: 'inline', imageContentState: 'original' });
  const { controller } = createController({ previewItem: item });
  const local = new Blob(['ready'], { type: 'image/png' });
  const restored = new Blob(['restored'], { type: 'image/png' });
  getAggregatePreviewBlobMock.mockResolvedValueOnce(local).mockResolvedValueOnce(undefined);
  readOriginalMock.mockResolvedValueOnce(restored);
  await expect(downloadPreviewItem(controller, createRunBusy())).resolves.toBe(true);
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(local);
  expect(readOriginalMock).not.toHaveBeenCalled();
  await expect(downloadPreviewItem(controller, createRunBusy())).resolves.toBe(true);
  expect(URL.createObjectURL).toHaveBeenLastCalledWith(restored);
  expect(readOriginalMock).toHaveBeenCalledExactlyOnceWith('inline');
});

it('keeps connected preview download on its revision-bound server path', async () => {
  const previewItem = {
    ...createMediaItem({ id: 'selected', imageContentState: 'edited' }),
    libraryRevision: 'version',
  };
  const { controller } = createController({ previewItem });
  const read = vi.fn().mockResolvedValue({ id: 'ticket' });
  vi.stubGlobal('sniptaleConnectedGallery', { read });
  try {
    await expect(downloadPreviewItem(controller, createRunBusy())).resolves.toBe(true);
    await expect(downloadOriginalPreviewItem(controller, createRunBusy())).resolves.toBe(true);
    expect(read.mock.calls.map(([request]) => request)).toEqual([
      {
        kind: 'library-download',
        target: { id: 'selected', revision: 'version' },
        original: false,
        ticket: expect.any(String),
      },
      {
        kind: 'library-download',
        target: { id: 'selected', revision: 'version' },
        original: true,
        ticket: expect.any(String),
      },
    ]);
    expect(read.mock.calls[0]![0].ticket).not.toBe(read.mock.calls[1]![0].ticket);
    expect(readOriginalMock).not.toHaveBeenCalled();
    expect(getMediaAssetBlobMock).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('downloads and copies the exact inline original when no aggregate preview exists', async () => {
  const previewItem = createMediaItem({
    id: 'inline-original',
    filename: 'original.png',
    imageContentState: 'original',
  });
  const original = new Blob(['original'], { type: 'image/png' });
  getAggregatePreviewBlobMock.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined);
  getMediaAssetBlobMock.mockResolvedValueOnce(original).mockResolvedValueOnce(original);
  const { controller } = createController({ previewItem });

  await expect(downloadPreviewItem(controller, createRunBusy())).resolves.toBe(true);
  await expect(copyPreviewItem(controller, createRunBusy())).resolves.toBe(true);
  expect(getMediaAssetBlobMock.mock.calls).toEqual([
    ['inline-original'],
    ['inline-original', undefined],
  ]);
  expect(URL.createObjectURL).toHaveBeenCalledExactlyOnceWith(original);
  expect(clickedFilename).toBe('original.png');
  expect(writeBrowserClipboardItemsMock).toHaveBeenCalledWith([
    expect.objectContaining({ data: { 'image/png': original } }),
  ]);
});
