import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  blobToDataUrlMock,
  getScenarioAssetBlobMock,
  getScenarioProjectMock,
  readEntry,
  readAsset,
} = vi.hoisted(() => ({
  blobToDataUrlMock: vi.fn(),
  getScenarioAssetBlobMock: vi.fn(),
  getScenarioProjectMock: vi.fn(),
  readEntry: vi.fn(),
  readAsset: vi.fn(),
}));

vi.mock('../../../../../platform/media-utils/data-url', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../../../platform/media-utils/data-url')>()),
  blobToDataUrl: blobToDataUrlMock,
}));

vi.mock('../../projects', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../projects')>()),
  getScenarioProject: getScenarioProjectMock,
  readCommittedScenarioCurrentDocument: readEntry,
}));

vi.mock('../project-records/assets', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../project-records/assets')>()),
  getScenarioAssetBlob: getScenarioAssetBlobMock,
  readCommittedScenarioAssetBlob: readAsset,
}));

import {
  createScenarioStoreProjectFixture,
  createCapturedGuideStepFixture,
} from '../test.helpers.ts';
import {
  listRecentScenarioSteps,
  readCommittedScenarioRecentSteps,
  readCommittedScenarioPreviewSteps,
} from './project-step-queries';

beforeEach(() => {
  vi.clearAllMocks();
  blobToDataUrlMock.mockResolvedValue('data:image/png;base64,preview');
  getScenarioProjectMock.mockResolvedValue(undefined);
  readEntry.mockResolvedValue(undefined);
  getScenarioAssetBlobMock.mockResolvedValue(undefined);
});

describe('project step queries', () => {
  it('reads recent steps from committed data without replaying publications', async () => {
    await expect(readCommittedScenarioRecentSteps('missing')).resolves.toEqual([]);
    expect(readAsset).not.toHaveBeenCalled();
    const step = createCapturedGuideStepFixture('asset-1', 'Saved');
    const project = { ...createScenarioStoreProjectFixture(), items: [step] };
    readEntry.mockResolvedValue({ project, workspaceRevision: 7 });
    readAsset.mockResolvedValue(new Blob(['image'], { type: 'image/png' }));
    expect(await readCommittedScenarioRecentSteps(project.id)).toEqual([
      expect.objectContaining({
        id: step.id,
        title: 'Saved',
        previewDataUrl: 'data:image/png;base64,preview',
      }),
    ]);
    expect(readAsset).toHaveBeenCalledExactlyOnceWith('asset-1');
    readEntry.mockRejectedValueOnce(new Error('unavailable'));
    await expect(readCommittedScenarioRecentSteps(project.id)).rejects.toThrow('unavailable');
    expect(getScenarioProjectMock).not.toHaveBeenCalled();
    expect(getScenarioAssetBlobMock).not.toHaveBeenCalled();
  });

  it('uses captured image assets for recent steps and preserves document order in library previews', async () => {
    const first = createCapturedGuideStepFixture('asset-1', 'First');
    const second = createCapturedGuideStepFixture('asset-2', 'Second');
    const project = { ...createScenarioStoreProjectFixture(), items: [first, second] };
    getScenarioProjectMock.mockResolvedValue(project);
    readEntry.mockResolvedValue({ project, workspaceRevision: 7 });
    getScenarioAssetBlobMock.mockResolvedValue(new Blob(['asset'], { type: 'image/png' }));
    expect(await listRecentScenarioSteps(project.id, 1)).toEqual([
      expect.objectContaining({
        id: second.id,
        title: 'Second',
        position: 1,
        numberLabel: '2',
        previewDataUrl: 'data:image/png;base64,preview',
      }),
    ]);
    expect(getScenarioAssetBlobMock).toHaveBeenCalledWith('asset-2');
    expect(
      (await readCommittedScenarioPreviewSteps(project.id, 7))?.map((step) => step.id)
    ).toEqual([first.id, second.id]);
    expect(getScenarioProjectMock).toHaveBeenCalledTimes(1);
    expect(getScenarioAssetBlobMock).toHaveBeenCalledTimes(1);
  });

  it('returns empty results without reading assets for missing projects', async () => {
    await expect(listRecentScenarioSteps('missing')).resolves.toEqual([]);
    await expect(readCommittedScenarioPreviewSteps('missing', undefined)).resolves.toBeNull();
    expect(getScenarioAssetBlobMock).not.toHaveBeenCalled();
  });

  it('propagates unavailable project failures instead of presenting an empty guide', async () => {
    readEntry.mockRejectedValueOnce(new Error('unavailable'));
    await expect(readCommittedScenarioPreviewSteps('old', 1)).rejects.toThrow('unavailable');
    expect(getScenarioAssetBlobMock).not.toHaveBeenCalled();
  });
  it('distinguishes an empty saved guide from a revision mismatch', async () => {
    const project = { ...createScenarioStoreProjectFixture(), items: [] };
    readEntry.mockResolvedValue({ project, workspaceRevision: 2 });

    await expect(readCommittedScenarioPreviewSteps(project.id, 1)).resolves.toBeNull();
    await expect(readCommittedScenarioPreviewSteps(project.id, 2)).resolves.toEqual([]);
    expect(getScenarioProjectMock).not.toHaveBeenCalled();
  });
});
