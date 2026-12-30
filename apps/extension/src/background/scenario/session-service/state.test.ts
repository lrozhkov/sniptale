import { beforeEach, expect, it, vi } from 'vitest';

const {
  deletePendingScenarioAssetMock,
  listPendingScenarioAssetsMock,
  readStoredScenarioSessionsMock,
  writeStoredScenarioSessionsMock,
} = vi.hoisted(() => ({
  deletePendingScenarioAssetMock: vi.fn(),
  listPendingScenarioAssetsMock: vi.fn(),
  readStoredScenarioSessionsMock: vi.fn(),
  writeStoredScenarioSessionsMock: vi.fn(),
}));

vi.mock('../../../composition/persistence/scenario/projects/assets', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../../composition/persistence/scenario/projects/assets')
  >()),
  deletePendingScenarioAsset: deletePendingScenarioAssetMock,
  listPendingScenarioAssets: listPendingScenarioAssetsMock,
}));

vi.mock('../../storage/scenario/session', () => ({
  readStoredScenarioSessions: readStoredScenarioSessionsMock,
  writeStoredScenarioSessions: writeStoredScenarioSessionsMock,
}));

import {
  getMutableScenarioSession,
  getMutableScenarioSurface,
  hydrateScenarioSessionState,
  persistScenarioSessionState,
  recoverPendingScenarioAssets,
} from './state';
import { createScenarioSessionServiceRuntime } from './runtime';
import { ScenarioSessionService } from './service/index';
import { createDefaultScenarioSessionState, createDefaultScenarioSurfaceState } from './helpers';
import { createStoredPendingScenarioCapture, createStoredScenarioTabState } from './test-support';

function createState() {
  return {
    pendingCaptures: new Map(),
    sessions: new Map(),
    surfaces: new Map(),
  };
}

function createPendingAsset(id: string, tabId: number) {
  const blob = new Blob(['pending'], { type: 'image/png' });
  return {
    id,
    tabId,
    galleryAssetId: null,
    blob,
    mimeType: 'image/png',
    createdAt: 1,
    size: blob.size,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  readStoredScenarioSessionsMock.mockResolvedValue(new Map());
  writeStoredScenarioSessionsMock.mockResolvedValue(undefined);
  listPendingScenarioAssetsMock.mockResolvedValue([]);
  deletePendingScenarioAssetMock.mockResolvedValue(undefined);
});

it('hydrates without listing or deleting pending assets', async () => {
  listPendingScenarioAssetsMock.mockResolvedValue([createPendingAsset('orphaned-asset', 7)]);
  const state = createState();
  await hydrateScenarioSessionState(state);
  const runtime = createScenarioSessionServiceRuntime();
  await runtime.getSession(7);
  await runtime.getSurface(8);
  await runtime.getRestoreSnapshot(9, 0);
  expect(runtime.sessions.size).toBe(0);
  expect(runtime.surfaces.size).toBe(0);
  expect(listPendingScenarioAssetsMock).not.toHaveBeenCalled();
  expect(deletePendingScenarioAssetMock).not.toHaveBeenCalled();
  expect(writeStoredScenarioSessionsMock).not.toHaveBeenCalled();
});

it('skips ownership checks for empty inventory', async () => {
  await new ScenarioSessionService().recoverPendingAssets();
  expect(readStoredScenarioSessionsMock).not.toHaveBeenCalled();
  expect(deletePendingScenarioAssetMock).not.toHaveBeenCalled();
});

it('deletes only assets without a persisted or active owner on explicit recovery', async () => {
  const pendingCapture = createStoredPendingScenarioCapture();
  const stored = createStoredScenarioTabState({
    captureMode: 'manual',
    projectId: null,
    projectName: null,
    pendingCapture,
  });
  readStoredScenarioSessionsMock.mockResolvedValue(new Map([[12, stored]]));
  listPendingScenarioAssetsMock.mockResolvedValue([
    createPendingAsset(pendingCapture.pendingAssetId, 99),
    createPendingAsset('live', 7),
    createPendingAsset('orphan', 12),
  ]);
  const runtime = createScenarioSessionServiceRuntime();
  runtime.pendingCaptures.set(7, { ...pendingCapture, pendingAssetId: 'live' });
  await recoverPendingScenarioAssets(runtime);
  expect(readStoredScenarioSessionsMock).toHaveBeenCalledWith({ requireCompleteOwnership: true });
  expect(deletePendingScenarioAssetMock).toHaveBeenCalledExactlyOnceWith('orphan');
  expect(writeStoredScenarioSessionsMock).not.toHaveBeenCalled();
});

it('rechecks owners after inventory and keeps reads independent of pending deletion', async () => {
  const service = new ScenarioSessionService();
  const pendingCapture = createStoredPendingScenarioCapture();
  const inventory = Promise.withResolvers<ReturnType<typeof createPendingAsset>[]>();
  const started = Promise.withResolvers<void>();
  const deletion = Promise.withResolvers<void>();
  listPendingScenarioAssetsMock.mockReturnValueOnce(inventory.promise);
  deletePendingScenarioAssetMock.mockImplementationOnce(() => {
    started.resolve();
    return deletion.promise;
  });
  const recovery = service.recoverPendingAssets();
  expect(listPendingScenarioAssetsMock).toHaveBeenCalledOnce();
  const stored = createStoredScenarioTabState({
    captureMode: 'manual',
    projectId: null,
    projectName: null,
    pendingCapture,
  });
  readStoredScenarioSessionsMock.mockResolvedValue(new Map([[12, stored]]));
  inventory.resolve([
    createPendingAsset(pendingCapture.pendingAssetId, 12),
    createPendingAsset('orphan', 7),
  ]);
  await started.promise;
  try {
    expect(await service.getSession(12)).toEqual(stored.session);
    expect(await service.getSurface(12)).toEqual(stored.surface);
    expect((await service.getRestoreSnapshot(7, 0)).session.enabled).toBe(false);
    expect(deletePendingScenarioAssetMock).toHaveBeenCalledExactlyOnceWith('orphan');
    expect(writeStoredScenarioSessionsMock).not.toHaveBeenCalled();
  } finally {
    deletion.resolve();
    await recovery;
  }
});

it('waits for a staged capture to finish before checking its ownership', async () => {
  const runtime = createScenarioSessionServiceRuntime();
  const capture = createStoredPendingScenarioCapture();
  const started = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const publishing = runtime.runPersistedWrite(async () => {
    started.resolve();
    await resume.promise;
    runtime.pendingCaptures.set(7, capture);
  });
  await started.promise;
  listPendingScenarioAssetsMock.mockResolvedValue([createPendingAsset(capture.pendingAssetId, 7)]);
  const recovery = recoverPendingScenarioAssets(runtime);
  await Promise.resolve();
  expect(readStoredScenarioSessionsMock).not.toHaveBeenCalled();
  resume.resolve();
  await Promise.all([publishing, recovery]);
  expect(deletePendingScenarioAssetMock).not.toHaveBeenCalled();
});

it('defers cleanup when listing or ownership fails and allows a later retry', async () => {
  const service = new ScenarioSessionService();
  listPendingScenarioAssetsMock
    .mockRejectedValueOnce(new Error('inventory failed'))
    .mockResolvedValue([createPendingAsset('orphan', 7)]);
  readStoredScenarioSessionsMock.mockRejectedValueOnce(new Error('incomplete'));
  await expect(service.recoverPendingAssets()).rejects.toThrow('inventory failed');
  await expect(service.recoverPendingAssets()).rejects.toThrow('incomplete');
  expect(deletePendingScenarioAssetMock).not.toHaveBeenCalled();
  await service.recoverPendingAssets();
  expect(deletePendingScenarioAssetMock).toHaveBeenCalledExactlyOnceWith('orphan');
});

it('retries failed cleanup without deleting an adopted asset', async () => {
  const capture = createStoredPendingScenarioCapture();
  const adopted = createPendingAsset(capture.pendingAssetId, 7);
  const retry = createPendingAsset('retry', 8);
  listPendingScenarioAssetsMock
    .mockResolvedValueOnce([adopted, retry, createPendingAsset('removed', 9)])
    .mockResolvedValueOnce([adopted, retry]);
  deletePendingScenarioAssetMock
    .mockRejectedValueOnce(new Error('delete failed'))
    .mockRejectedValueOnce(new Error('delete failed'));
  const service = new ScenarioSessionService();
  await service.recoverPendingAssets();
  expect(deletePendingScenarioAssetMock).toHaveBeenCalledTimes(3);
  expect(deletePendingScenarioAssetMock).toHaveBeenCalledWith('removed');
  readStoredScenarioSessionsMock.mockResolvedValue(
    new Map([
      [
        7,
        createStoredScenarioTabState({
          captureMode: 'manual',
          projectId: null,
          projectName: null,
          pendingCapture: capture,
        }),
      ],
    ])
  );
  await service.recoverPendingAssets();
  expect(deletePendingScenarioAssetMock).toHaveBeenCalledTimes(4);
  expect(deletePendingScenarioAssetMock).toHaveBeenLastCalledWith('retry');
});

it('serializes persisted state and owns mutable session and surface creation', async () => {
  const state = createState();
  const existingSession = createDefaultScenarioSessionState();
  const existingSurface = createDefaultScenarioSurfaceState();
  state.sessions.set(1, existingSession);
  state.surfaces.set(1, existingSurface);

  expect(getMutableScenarioSession(state.sessions, 1)).toBe(existingSession);
  expect(getMutableScenarioSurface(state.surfaces, 1)).toBe(existingSurface);
  expect(getMutableScenarioSession(state.sessions, 2)).toBe(state.sessions.get(2));
  expect(getMutableScenarioSurface(state.surfaces, 2)).toBe(state.surfaces.get(2));

  await persistScenarioSessionState(state);

  expect(writeStoredScenarioSessionsMock).toHaveBeenCalledOnce();
});
