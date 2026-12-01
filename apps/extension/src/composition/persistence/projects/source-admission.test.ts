import { expect, it, vi } from 'vitest';
import { createCameraFollowSettings } from '../../../features/video/project/camera/cursor-policy';
import {
  assertMediaSourceReplaceable,
  assertPreparedLibrarySource,
  assertPreparedProjectAssetSources,
} from './source-admission';
import {
  createMediaLibraryEntry,
  createProjectAssetEntry,
  createProjectExportEntry,
  createVideoProjectEntryWithMediaClip,
} from './index.test-support';
const ref = {
  assetId: 'body',
  createdAt: 1,
  location: { kind: 'opfs' as const, objectKey: 'objects/body' },
  mimeType: 'image/png',
  sha256: null,
  size: 3,
};
const entry = createProjectAssetEntry({
  id: 'shared',
  assetId: ref.assetId,
  size: ref.size,
  mimeType: ref.mimeType,
});
const fixture = () => ({
  assets: { get: vi.fn(async (): Promise<unknown> => entry) },
  media: {
    get: vi.fn(async (): Promise<unknown> =>
      createMediaLibraryEntry({
        id: 'project-asset:shared',
        source: { kind: 'project-asset', projectAssetId: entry.id },
      })
    ),
  },
  refs: { get: vi.fn(async (): Promise<unknown> => ref) },
});
it.each([
  'missing-media',
  'different-media',
  'different-kind',
  'different-source',
  'missing-row',
  'different-row-id',
  'different-bytes',
  'different-size',
  'different-mime',
  'missing-ref',
  'different-ref',
] as const)('rejects changed prepared sharing before writes: %s', async (state) => {
  const stores = fixture();
  if (state === 'missing-media') stores.media.get.mockResolvedValue(undefined);
  if (state === 'different-media')
    stores.media.get.mockResolvedValue(createMediaLibraryEntry({ id: 'different' }));
  if (state === 'different-kind')
    stores.media.get.mockResolvedValue(
      createMediaLibraryEntry({ id: 'project-asset:shared', source: { kind: 'screenshot' } })
    );
  if (state === 'different-source')
    stores.media.get.mockResolvedValue(
      createMediaLibraryEntry({
        id: 'project-asset:shared',
        source: { kind: 'project-asset', projectAssetId: 'different' },
      })
    );
  if (state === 'missing-row') stores.assets.get.mockResolvedValue(undefined);
  if (state === 'different-row-id')
    stores.assets.get.mockResolvedValue({ ...entry, id: 'different' });
  if (state === 'different-bytes')
    stores.assets.get.mockResolvedValue({ ...entry, assetId: 'replaced' });
  if (state === 'different-size') stores.assets.get.mockResolvedValue({ ...entry, size: 4 });
  if (state === 'different-mime')
    stores.assets.get.mockResolvedValue({ ...entry, mimeType: 'image/jpeg' });
  if (state === 'missing-ref') stores.refs.get.mockResolvedValue(undefined);
  if (state === 'different-ref')
    stores.refs.get.mockResolvedValue({
      ...ref,
      assetId: 'foreign',
      location: { kind: 'opfs', objectKey: 'objects/foreign' },
    });
  await expect(
    assertPreparedProjectAssetSources([{ entry, ref, reusePublished: true }], stores)
  ).rejects.toThrow('changed after preparation');
});
it('admits unchanged shared identity and bytes', async () => {
  await expect(
    assertPreparedProjectAssetSources([{ entry, ref, reusePublished: true }], fixture())
  ).resolves.toBeUndefined();
});
it.each(['missing', 'invalid', 'different'] as const)(
  'refuses a private origin changed after preparation: %s',
  async (state) => {
    const stores = fixture();
    stores.media.get.mockResolvedValue(
      state === 'missing'
        ? undefined
        : state === 'invalid'
          ? { id: 'origin' }
          : createMediaLibraryEntry({ id: 'different' })
    );
    await expect(
      assertPreparedProjectAssetSources(
        [{ entry: { ...entry, originMediaId: 'origin' }, ref, publishToLibrary: false }],
        stores
      )
    ).rejects.toThrow('Private project source changed');
  }
);
it('admits private origins restored atomically with their own root', async () => {
  const stores = fixture();
  stores.media.get.mockResolvedValue(undefined);
  await expect(
    assertPreparedProjectAssetSources(
      [{ entry: { ...entry, originMediaId: 'own-root' }, ref, publishToLibrary: false }],
      stores,
      'own-root'
    )
  ).resolves.toBeUndefined();
  expect(stores.media.get).not.toHaveBeenCalled();
});

it('refuses publishing a private acquisition as an independent card', async () => {
  await expect(
    assertPreparedProjectAssetSources(
      [{ entry: { ...entry, originMediaId: 'project-asset:shared' }, ref }],
      fixture()
    )
  ).rejects.toThrow('cannot publish');
});

it('admits private acquisition with a still-existing original identity', async () => {
  await expect(
    assertPreparedProjectAssetSources(
      [
        {
          entry: { ...entry, originMediaId: 'project-asset:shared' },
          ref,
          publishToLibrary: false,
        },
      ],
      fixture()
    )
  ).resolves.toBeUndefined();
});
it.each(['size', 'mimeType'] as const)(
  'refuses immutable ref metadata changed after preparation: %s',
  async (field) => {
    const stores = fixture();
    stores.refs.get.mockResolvedValue({ ...ref, [field]: field === 'size' ? 4 : 'image/jpeg' });
    await expect(
      assertPreparedProjectAssetSources([{ entry, ref, reusePublished: true }], stores)
    ).rejects.toThrow('bytes changed');
  }
);
it('refuses prepared source evidence associated with a different byte object', async () => {
  await expect(
    assertPreparedProjectAssetSources(
      [{ entry: { ...entry, assetId: 'different' }, ref, reusePublished: true }],
      fixture()
    )
  ).rejects.toThrow('source changed');
});

it.each(['unrelated', 'related', 'future'] as const)(
  'admits source replacement only with disjoint supported camera-policy projects: %s',
  async (state) => {
    const source = { id: 'changed-image', source: { kind: 'screenshot' as const } };
    const project = createVideoProjectEntryWithMediaClip({
      version: 4,
      cameraFollowDefaults: createCameraFollowSettings(),
    });
    if (state === 'related')
      project.project.assets[0]!.source = {
        kind: 'library-asset',
        mediaId: source.id,
      };
    const row =
      state === 'future'
        ? {
            ...project,
            project: { ...project.project, version: 999 },
          }
        : project;
    const empty = { getAll: async () => [] };
    const replacement = assertMediaSourceReplaceable(source, {
      assets: empty,
      scenarioAssets: empty,
      videoWorkspaces: empty,
      projects: { getAll: async () => [row] },
    });
    if (state === 'unrelated') await expect(replacement).resolves.toBeUndefined();
    else await expect(replacement).rejects.toMatchObject({ reason: 'source-unavailable' });
    expect(project.project.version).toBe(4);
    expect(project.project.cameraFollowDefaults).toEqual(createCameraFollowSettings());
  }
);

function preparedLibraryFixture() {
  const media = createMediaLibraryEntry({
    id: 'library-source',
    source: { kind: 'stored-asset', assetId: ref.assetId },
    size: ref.size,
    mimeType: ref.mimeType,
  });
  return {
    media,
    stores: {
      media: { get: vi.fn(async (): Promise<unknown> => media) },
      assets: { get: vi.fn(async (): Promise<unknown> => undefined) },
      exports: { get: vi.fn(async (): Promise<unknown> => undefined) },
      refs: { get: vi.fn(async (): Promise<unknown> => ref) },
    },
  };
}

it('admits the exact prepared live Library source without file reads or publication', async () => {
  const data = preparedLibraryFixture();
  await expect(
    assertPreparedLibrarySource({ entry: data.media, ref }, data.stores)
  ).resolves.toBeUndefined();
  expect(data.stores.assets.get).not.toHaveBeenCalled();
  expect(data.stores.exports.get).not.toHaveBeenCalled();
});

it('admits portable source metadata after an independent save changes local visibility', async () => {
  const data = preparedLibraryFixture();
  data.stores.media.get.mockResolvedValue({
    ...data.media,
    savedIndependently: true,
    originalSaveId: crypto.randomUUID(),
  });
  await expect(
    assertPreparedLibrarySource({ entry: data.media, ref }, data.stores)
  ).resolves.toBeUndefined();
});

it.each(['missing', 'metadata', 'identity', 'size', 'ref'] as const)(
  'refuses a prepared Library source changed before consumer commit: %s',
  async (state) => {
    const data = preparedLibraryFixture();
    if (state === 'missing') data.stores.media.get.mockResolvedValue(undefined);
    if (state === 'metadata')
      data.stores.media.get.mockResolvedValue({ ...data.media, updatedAt: 100 });
    if (state === 'identity')
      data.stores.media.get.mockResolvedValue({
        ...data.media,
        source: { kind: 'stored-asset', assetId: 'replacement' },
      });
    if (state === 'size') data.stores.media.get.mockResolvedValue({ ...data.media, size: 100 });
    if (state === 'ref') data.stores.refs.get.mockResolvedValue({ ...ref, createdAt: 200 });
    await expect(
      assertPreparedLibrarySource({ entry: data.media, ref }, data.stores)
    ).rejects.toThrow('changed after preparation');
  }
);

it('checks the shared project child before admitting prepared Library bytes', async () => {
  const data = preparedLibraryFixture();
  data.media.source = { kind: 'project-asset', projectAssetId: entry.id };
  data.stores.assets.get.mockResolvedValue(entry);
  await expect(
    assertPreparedLibrarySource({ entry: data.media, ref }, data.stores)
  ).resolves.toBeUndefined();
  data.stores.assets.get.mockResolvedValue({ ...entry, assetId: 'replaced-child' });
  await expect(
    assertPreparedLibrarySource({ entry: data.media, ref }, data.stores)
  ).rejects.toThrow('changed after preparation');
});

it('checks export project membership even when physical bytes match', async () => {
  const data = preparedLibraryFixture();
  const exported = createProjectExportEntry({
    id: 'export-source',
    assetId: ref.assetId,
    size: ref.size,
    mimeType: ref.mimeType,
  });
  data.media.source = {
    kind: 'project-export',
    exportId: exported.id,
    projectId: exported.projectId,
  };
  data.stores.exports.get.mockResolvedValue(exported);
  await expect(
    assertPreparedLibrarySource({ entry: data.media, ref }, data.stores)
  ).resolves.toBeUndefined();
  data.stores.exports.get.mockResolvedValue({ ...exported, projectId: 'different-project' });
  await expect(
    assertPreparedLibrarySource({ entry: data.media, ref }, data.stores)
  ).rejects.toThrow('changed after preparation');
});

it.each(['trashed', 'inline', 'unsupported'] as const)(
  'refuses an unavailable prepared Library source: %s',
  async (state) => {
    const data = preparedLibraryFixture();
    if (state === 'trashed')
      data.media.lifecycle = { storageClass: 'library', updatedAt: 1, savedAt: 1, trashedAt: 2 };
    if (state === 'inline') data.media.blob = new Blob(['unverified']);
    if (state === 'unsupported') data.media.source = { kind: 'screenshot' };
    await expect(
      assertPreparedLibrarySource({ entry: data.media, ref }, data.stores)
    ).rejects.toThrow();
  }
);

it('admits exact retained Trash only for checked replica dependency', async () => {
  const data = preparedLibraryFixture();
  data.media.lifecycle = { storageClass: 'library', savedAt: 1, updatedAt: 1, trashedAt: 2 };
  const resource = { entry: structuredClone(data.media), ref };
  await expect(assertPreparedLibrarySource(resource, data.stores)).rejects.toThrow(
    'changed after preparation'
  );
  await expect(
    assertPreparedLibrarySource(resource, data.stores, { allowRetainedTrash: true })
  ).resolves.toBeUndefined();
  data.stores.media.get.mockResolvedValue({
    ...data.media,
    lifecycle: { ...data.media.lifecycle, trashedAt: 3 },
  });
  await expect(
    assertPreparedLibrarySource(resource, data.stores, { allowRetainedTrash: true })
  ).rejects.toThrow('changed after preparation');
  data.stores.media.get.mockResolvedValue(data.media);
  data.stores.refs.get.mockResolvedValue({ ...ref, createdAt: 3 });
  await expect(
    assertPreparedLibrarySource(resource, data.stores, { allowRetainedTrash: true })
  ).rejects.toThrow('changed after preparation');
});
