// @vitest-environment jsdom
import { EDITOR_AUTOSAVE_POLICY } from '../../../features/autosave/policy';
import { describe, expect, it, vi } from 'vitest';
import {
  activate,
  createDocument,
  commitWorkspaceMock,
  getWorkspaceMock,
} from './autosave.test-support';

describe('image document hydration ownership', () => {
  it('keeps autosave closed when an existing project cannot be read', async () => {
    const { createEditorSessionAutosaveService } = await import('./');
    const autosave = createEditorSessionAutosaveService();
    activate(autosave);
    const hydration = autosave.beginHydration(() => true);
    const invalid = new Error('Image project metadata is invalid.');
    getWorkspaceMock.mockRejectedValueOnce(invalid);
    await expect(autosave.restoreDraft('image-1')).rejects.toBe(invalid);
    expect(getWorkspaceMock).toHaveBeenCalledWith('image-1', { throwOnUnreadable: true });
    hydration.finish(false);
    const serialize = vi.fn(() => createDocument('Previous canvas'));
    autosave.scheduleAutosave(createDocument('Previous canvas'));
    await autosave.flushAutosave(serialize, { background: true });
    expect(serialize).not.toHaveBeenCalled();
    expect(commitWorkspaceMock).not.toHaveBeenCalled();
    autosave.dispose();
  });

  it('rejects a queued explicit capture across same-root hydration even after it finishes', async () => {
    const { createEditorSessionAutosaveService } = await import('./');
    const autosave = createEditorSessionAutosaveService();
    activate(autosave);
    let release: () => void = () => undefined;
    commitWorkspaceMock.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return {
        revision: 1,
        documentAssetsByVectorDefinitionId: new Map(),
        documentAssetsByRuntimeUrl: new Map(),
      };
    });
    const active = autosave
      .saveNow(() => createDocument('acquired'))
      .then(
        () => null,
        (error: unknown) => error
      );
    const queued = autosave
      .saveNow(() => createDocument('old queued'))
      .then(
        () => null,
        (error: unknown) => error
      );
    await vi.advanceTimersByTimeAsync(0);
    const hydration = autosave.beginHydration(() => true);
    hydration.finish(true);
    release();
    expect(await active).toEqual(
      expect.objectContaining({
        message: 'Editor document changed while waiting to save.',
      })
    );
    expect(await queued).toEqual(
      expect.objectContaining({
        message: 'Editor document changed while waiting to save.',
      })
    );
    expect(commitWorkspaceMock).toHaveBeenCalledOnce();
    expect(autosave.getDurableRevision()).toBe(1);
    await autosave.saveNow(() => createDocument('new current'));
    expect(commitWorkspaceMock).toHaveBeenLastCalledWith(
      expect.objectContaining({ expectedRevision: 1 })
    );
    autosave.dispose();
  });
  it('refuses unrelated explicit Save while the opening owner can save its initial document', async () => {
    const { createEditorSessionAutosaveService } = await import('./');
    const autosave = createEditorSessionAutosaveService();
    activate(autosave);
    const hydration = autosave.beginHydration(() => true);
    const old = vi.fn(() => createDocument('old canvas'));
    await expect(autosave.saveNow(old)).rejects.toThrow('still loading');
    expect(old).not.toHaveBeenCalled();
    await hydration.saveNow(() => createDocument('new document'));
    expect(commitWorkspaceMock).toHaveBeenCalledOnce();
    hydration.finish(true);
    await autosave.saveNow(() => createDocument('rename after load'));
    expect(commitWorkspaceMock).toHaveBeenCalledTimes(2);
    autosave.dispose();
  });
  it('keeps automatic writes closed throughout hydration without changing paused mode', async () => {
    const { createEditorSessionAutosaveService } = await import('./');
    const autosave = createEditorSessionAutosaveService();
    activate(autosave);
    autosave.setEnabled(false);
    const loading = autosave.beginHydration(() => true);
    autosave.rebindAggregate({
      aggregateId: 'loading',
      durableRevision: 0,
      renderPresentation: null,
      sourceTitle: null,
      sourceUrl: null,
    });
    autosave.setEnabled(true);
    const oldCanvas = vi.fn(() => createDocument('old canvas'));
    autosave.scheduleAutosave(oldCanvas());
    await autosave.persistSnapshot(oldCanvas);
    await autosave.flushAutosave(oldCanvas);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(commitWorkspaceMock).not.toHaveBeenCalled();
    oldCanvas.mockClear();
    autosave.setEnabled(false);
    loading.finish(true);
    expect(autosave.isEnabled()).toBe(false);
    await autosave.persistSnapshot(oldCanvas);
    expect(oldCanvas).not.toHaveBeenCalled();
    autosave.dispose();
  });

  it('does not let stale hydration completion unlock its replacement', async () => {
    const { createEditorSessionAutosaveService } = await import('./');
    const autosave = createEditorSessionAutosaveService();
    activate(autosave);
    let current = true;
    const first = autosave.beginHydration(() => current);
    const second = autosave.beginHydration(() => true);
    first.finish(true);
    autosave.scheduleAutosave(createDocument('old'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(commitWorkspaceMock).not.toHaveBeenCalled();
    current = false;
    first.finish(true);
    second.finish(false);
    await autosave.flushAutosave(() => createDocument('failed load'));
    expect(commitWorkspaceMock).not.toHaveBeenCalled();
    const next = autosave.beginHydration(() => true);
    next.finish(true);
    autosave.scheduleAutosave(createDocument('new'));
    await vi.advanceTimersByTimeAsync(EDITOR_AUTOSAVE_POLICY.delay);
    expect(commitWorkspaceMock).toHaveBeenCalledOnce();
    autosave.dispose();
  });
});

it('adopts prepared resource ownership only on commit and preserves disabled autosave mode', async () => {
  const { createEditorSessionAutosaveService } = await import('./');
  const autosave = createEditorSessionAutosaveService();
  activate(autosave);
  const releaseSource = vi.fn();
  const releaseTarget = vi.fn();
  getWorkspaceMock.mockResolvedValueOnce({
    aggregateId: 'source',
    revision: 2,
    document: createDocument('source'),
    createdAt: 1,
    updatedAt: 2,
    sourceUrl: '',
    sourceTitle: 'Source',
    releaseDocumentAssets: releaseSource,
  });
  await autosave.restoreDraft('source');
  autosave.setEnabled(false);
  const hydration = autosave.beginHydration(() => true);
  expect(releaseSource).not.toHaveBeenCalled();
  const original = 'data:image/png;base64,b3JpZ2luYWw=';
  const map = new Map([
    [
      original,
      {
        assetId: 'retained-original',
        createdAt: 1,
        location: { kind: 'opfs' as const, objectKey: 'objects/retained-original' },
        mimeType: 'image/png',
        sha256: null,
        size: 8,
      },
    ],
  ]);
  autosave.adoptPreparedDocument({
    aggregateId: 'target',
    revision: 7,
    sourceGeneration: 'restored-target',
    sourceUrl: '',
    sourceTitle: 'Target',
    documentAssetsByRuntimeUrl: map,
    releaseDocumentAssets: releaseTarget,
  });
  expect(releaseSource).toHaveBeenCalledOnce();
  expect(releaseTarget).not.toHaveBeenCalled();
  expect(autosave.isEnabled()).toBe(false);
  expect(autosave.getDurableRevision()).toBe(7);
  hydration.finish(true);
  const retained = {
    ...createDocument('target edit'),
    version: 3 as const,
    canvasJson: JSON.stringify({
      objects: [
        {
          sniptaleRasterOriginalData: original,
          sniptaleRasterState: {
            version: 1,
            width: 8,
            height: 6,
            crop: { x: 2, y: 1, width: 4, height: 3 },
          },
        },
      ],
    }),
  };
  await autosave.saveNow(() => retained);
  expect(commitWorkspaceMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      aggregateId: 'target',
      expectedRevision: 7,
      reusableAssetsByRuntimeUrl: map,
      document: retained,
    })
  );
  autosave.dispose();
  expect(releaseTarget).toHaveBeenCalledOnce();
});

it('does not adopt an old acknowledgement after the same root opens another lifetime', async () => {
  const { createEditorSessionAutosaveService } = await import('./');
  const autosave = createEditorSessionAutosaveService();
  activate(autosave);
  autosave.updateContext({ sourceGeneration: 'old-lifetime' });
  let release: () => void = () => undefined;
  commitWorkspaceMock.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return {
      revision: 1,
      sourceGeneration: 'old-lifetime',
      documentAssetsByRuntimeUrl: new Map(),
      documentAssetsByVectorDefinitionId: new Map(),
    };
  });
  const oldSave = autosave.saveNow(() => createDocument('old')).catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(0);
  const hydration = autosave.beginHydration(() => true);
  autosave.updateContext({ durableRevision: 7, sourceGeneration: 'restored-lifetime' });
  hydration.finish(true);
  release();
  await oldSave;
  expect(autosave.getDurableRevision()).toBe(7);
  await autosave.saveNow(() => createDocument('restored edit'));
  expect(commitWorkspaceMock).toHaveBeenLastCalledWith(
    expect.objectContaining({
      expectedRevision: 7,
      expectedGeneration: 'restored-lifetime',
    })
  );
  autosave.dispose();
});

function vectorAsset(assetId: string) {
  return {
    assetId,
    createdAt: 1,
    location: { kind: 'opfs' as const, objectKey: `objects/${assetId}` },
    mimeType: 'application/json',
    sha256: null,
    size: 12,
  };
}

it('retains a later admitted vector definition across an older save ACK', async () => {
  const { createEditorSessionAutosaveService } = await import('./');
  const autosave = createEditorSessionAutosaveService();
  activate(autosave);
  const first = new Map([['definition-first', vectorAsset('first')]]);
  const later = new Map([
    ['definition-later', vectorAsset('later')],
    ['definition-first', vectorAsset('recreated-backing')],
  ]);
  autosave.adoptVectorAssets(first);
  let acknowledge: () => void = () => undefined;
  commitWorkspaceMock.mockImplementationOnce(async (input) => {
    await new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    return {
      revision: 1,
      documentAssetsByRuntimeUrl: new Map(),
      documentAssetsByVectorDefinitionId: input.reusableAssetsByVectorDefinitionId,
    };
  });
  const saving = autosave.saveNow(() => createDocument('first capture'));
  await vi.advanceTimersByTimeAsync(0);
  autosave.adoptVectorAssets(later);
  acknowledge();
  await saving;
  await autosave.saveNow(() => createDocument('later capture'));
  expect(commitWorkspaceMock.mock.calls[0]?.[0].reusableAssetsByVectorDefinitionId).toEqual(first);
  expect(commitWorkspaceMock.mock.calls[1]?.[0].reusableAssetsByVectorDefinitionId).toEqual(
    new Map([...first, ...later])
  );
  autosave.dispose();
});

it('reuses reopened vector refs on the first save and on retry after refusal', async () => {
  const { createEditorSessionAutosaveService } = await import('./');
  const autosave = createEditorSessionAutosaveService();
  activate(autosave);
  const refs = new Map([['definition-restored', vectorAsset('restored')]]);
  const hydration = autosave.beginHydration(() => true);
  autosave.adoptPreparedDocument({
    aggregateId: 'restored',
    revision: 4,
    sourceUrl: null,
    sourceTitle: null,
    documentAssetsByVectorDefinitionId: refs,
  });
  hydration.finish(true);
  commitWorkspaceMock.mockRejectedValueOnce(new Error('publication refused'));
  await expect(autosave.saveNow(() => createDocument('first attempt'))).rejects.toThrow(
    'publication refused'
  );
  await autosave.saveNow(() => createDocument('retry'));
  expect(commitWorkspaceMock.mock.calls[0]?.[0].reusableAssetsByVectorDefinitionId).toEqual(refs);
  expect(commitWorkspaceMock.mock.calls[1]?.[0].reusableAssetsByVectorDefinitionId).toEqual(refs);
  autosave.dispose();
});

it('rejects delayed vector ACKs after discard and recreation of the same context identity', async () => {
  const { createEditorSessionAutosaveService } = await import('./');
  const autosave = createEditorSessionAutosaveService();
  activate(autosave);
  const previous = new Map([['old-definition', vectorAsset('old')]]);
  autosave.adoptVectorAssets(previous);
  let acknowledge: () => void = () => undefined;
  commitWorkspaceMock.mockImplementationOnce(async () => {
    await new Promise<void>((resolve) => {
      acknowledge = resolve;
    });
    return {
      revision: 1,
      documentAssetsByRuntimeUrl: new Map(),
      documentAssetsByVectorDefinitionId: previous,
    };
  });
  const saving = autosave
    .saveNow(() => createDocument('old capture'))
    .catch((error: unknown) => error);
  await vi.advanceTimersByTimeAsync(0);
  await autosave.discardDraft();
  activate(autosave);
  const replacement = new Map([['new-definition', vectorAsset('replacement')]]);
  autosave.adoptVectorAssets(replacement);
  acknowledge();
  expect(await saving).toEqual(
    expect.objectContaining({ message: 'Editor document changed while waiting to save.' })
  );
  await autosave.saveNow(() => createDocument('recreated context'));
  expect(commitWorkspaceMock.mock.calls[1]?.[0].reusableAssetsByVectorDefinitionId).toEqual(
    replacement
  );
  activate(autosave);
  await autosave.saveNow(() => createDocument('fresh context'));
  expect(commitWorkspaceMock.mock.calls[2]?.[0].reusableAssetsByVectorDefinitionId).toEqual(
    new Map()
  );
  autosave.dispose();
});
