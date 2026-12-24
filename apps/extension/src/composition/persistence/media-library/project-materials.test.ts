import { beforeEach, expect, it, vi } from 'vitest';
import {
  ASSET_REFS_STORE,
  MEDIA_LIBRARY_STORE,
  PROJECT_ASSETS_STORE,
  SCENARIO_ASSETS_STORE,
} from '../infrastructure/indexed-db/core';
import { listProjectMaterials } from './project-materials';
const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  image: vi.fn(),
  guide: vi.fn(),
  video: vi.fn(),
  review: vi.fn(),
  refs: vi.fn(),
  current: vi.fn(),
}));
vi.mock('../infrastructure/indexed-db/core', async (original) => ({
  ...(await original<typeof import('../infrastructure/indexed-db/core')>()),
  initDB: async () => ({ get: mocks.get }),
}));
vi.mock('../image-workspaces/read', () => ({ readStoredImageWorkspace: mocks.image }));
vi.mock('../scenario/projects/project', () => ({
  readCommittedScenarioCurrentDocument: mocks.guide,
}));
vi.mock('../projects/index', () => ({ getVideoProject: mocks.video }));
vi.mock('../review-workspaces/store', () => ({ readVideoWorkspace: mocks.review }));
vi.mock('../review-workspaces/parser', () => ({
  getAdmittedVideoWorkspaceDocument: mocks.current,
}));
vi.mock('../review-workspaces/asset-refs', () => ({ collectReviewAssetReferences: mocks.refs }));
const media = {
  id: 'project-asset:original',
  kind: 'image',
  source: { kind: 'project-asset', projectAssetId: 'original' },
  filename: 'image.png',
  originalFilename: 'image.png',
  createdAt: 1,
  updatedAt: 1,
  size: 4,
  mimeType: 'image/png',
  width: 100,
  height: 100,
  duration: null,
  sourceUrl: null,
  sourceTitle: null,
  sourceFavicon: null,
  tags: [],
};
const read = (kind: 'image' | 'scenario' | 'review' | 'video') =>
  listProjectMaterials({ kind, id: 'p' }, new AbortController().signal);
beforeEach(() => {
  vi.clearAllMocks();
  mocks.get.mockImplementation((store: string, id: string) => {
    if (store === MEDIA_LIBRARY_STORE && id === media.id) return media;
    if (store === PROJECT_ASSETS_STORE)
      return {
        id,
        assetId: 'physical',
        originMediaId: media.id,
        createdAt: 1,
        size: 4,
        mimeType: 'image/png',
      };
    if (store === SCENARIO_ASSETS_STORE)
      return {
        id,
        assetId: 'physical',
        projectId: 'p',
        galleryAssetId: media.id,
        borrowedMediaId: media.id,
        createdAt: 1,
        size: 4,
        mimeType: 'image/png',
        width: 100,
        height: 100,
      };
    if (store === ASSET_REFS_STORE)
      return {
        assetId: id,
        createdAt: 1,
        location: { kind: 'opfs', objectKey: 'objects/' + id },
        mimeType: 'image/png',
        sha256: null,
        size: 4,
      };
    return undefined;
  });
});
it('lists the image source once and distinguishes embedded background from internal vector data', async () => {
  mocks.image.mockResolvedValue({
    sourceMediaId: media.id,
    document: {
      assets: [
        { role: 'source-image', assetId: 'main' },
        { role: 'frame-background', assetId: 'bg' },
        { role: 'vector:v', assetId: 'vector' },
      ],
    },
  });
  expect(await read('image')).toMatchObject([
    { mediaId: media.id, role: 'source' },
    { role: 'background', state: 'embedded', size: 4 },
  ]);
  expect(mocks.get).toHaveBeenCalledTimes(2);
});
it('links only current guide resources and deduplicates borrowed sources', async () => {
  mocks.guide.mockResolvedValue({
    project: {
      items: [
        {
          kind: 'step',
          blocks: [
            { kind: 'image', assetId: 'a' },
            { kind: 'image', assetId: 'b' },
          ],
        },
      ],
    },
  });
  expect(await read('scenario')).toMatchObject([{ mediaId: media.id, filename: media.filename }]);
});
it('uses current review layers and resolves a private attachment independently of the source', async () => {
  mocks.review.mockResolvedValue({
    workspace: { formatVersion: 4, sourceMediaId: 'source', advanced: { ui: {} }, history: [{}] },
  });
  mocks.current.mockReturnValue({ advancedContent: {} });
  mocks.refs.mockReturnValue(new Set(['project-asset:private']));
  expect(await read('review')).toMatchObject([
    { state: 'missing', role: 'source' },
    { mediaId: media.id },
  ]);
  expect(mocks.refs).toHaveBeenCalledWith(expect.objectContaining({ history: [] }));
});
it('does not open a project-only original and does not repeat clips', async () => {
  mocks.video.mockResolvedValue({
    status: 'ready',
    project: {
      source: { kind: 'manual' },
      assets: [1, 2].map(() => ({ source: { kind: 'library-asset', mediaId: media.id } })),
    },
  });
  mocks.get.mockResolvedValueOnce({ ...media, savedIndependently: false });
  const result = await read('video');
  expect(result).toMatchObject([{ state: 'embedded', filename: media.filename }]);
  expect(result[0]).not.toHaveProperty('mediaId');
  expect(mocks.get).toHaveBeenCalledTimes(1);
});
it('distinguishes an unreadable project from one with no assets', async () => {
  mocks.guide.mockResolvedValueOnce(undefined);
  await expect(read('scenario')).rejects.toThrow();
  mocks.guide.mockResolvedValueOnce({ project: { items: [] } });
  expect(await read('scenario')).toEqual([]);
});

it('resolves recording and borrowed sources once across distinct placement types', async () => {
  const sources = [
    { kind: 'recording', recordingId: 'clip' },
    { kind: 'project-asset', originRecordingId: 'clip' },
    { kind: 'project-asset', originMediaId: media.id },
    { kind: 'scenario-asset', scenarioAssetId: 'child' },
    { kind: 'project-asset', projectAssetId: 'other' },
  ];
  mocks.video.mockResolvedValue({
    status: 'ready',
    project: { source: sources[0], assets: sources.map((source) => ({ source })) },
  });
  expect(await read('video')).toMatchObject([
    { key: 'media:recording:clip', state: 'missing' },
    { mediaId: media.id, filename: media.filename },
  ]);
});

it('does not send the user to a trashed original', async () => {
  mocks.image.mockResolvedValue({ sourceMediaId: media.id, document: { assets: [] } });
  mocks.get.mockResolvedValueOnce({
    ...media,
    lifecycle: { storageClass: 'library', savedAt: 1, updatedAt: 2, trashedAt: 2 },
  });
  const [row] = await read('image');
  expect(row?.state).toBe('trash');
  expect(row).not.toHaveProperty('mediaId');
});

it('stops before reading metadata if the inspector closed during the document read', async () => {
  const controller = new AbortController();
  mocks.guide.mockImplementationOnce(() => {
    controller.abort();
    return { project: { items: [] } };
  });
  await expect(
    listProjectMaterials({ kind: 'scenario', id: 'p' }, controller.signal)
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(mocks.get).not.toHaveBeenCalled();
});
